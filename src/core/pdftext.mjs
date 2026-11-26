// Prospektüs PDF'lerinden sayfa sayfa metin çıkarır (pdfjs-dist) ve arama dizinine yazar.
// Hem Electron ana süreci hem komut satırı aracı kullanır. Taranmış (görüntü) PDF'lerde metin çıkmaz: durum "metin_yok" olur.
import fs from 'node:fs'

let pdfjsPromise = null
function pdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs')
  return pdfjsPromise
}

/** @returns {Promise<string[]>} her eleman bir sayfanın metni */
export async function extractPdfText(absPath) {
  const lib = await pdfjs()
  const data = new Uint8Array(fs.readFileSync(absPath))
  const doc = await lib.getDocument({ data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise
  try {
    const pages = []
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i)
      const content = await page.getTextContent()
      let text = ''
      for (const item of content.items) {
        if (!('str' in item)) continue
        text += item.str
        text += item.hasEOL ? '\n' : ''
      }
      // Satır sonunda tireyle bölünmüş kelimeleri birleştir ("kullan-\nmayınız" → "kullanmayınız")
      pages.push(text.replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2'))
      page.cleanup()
    }
    return pages
  } finally {
    await doc.destroy()
  }
}

/**
 * Metni henüz çıkarılmamış belgeleri (ya da verilen id'leri) işler.
 * @param {import('./cabinet.mjs').Cabinet} cab
 * @param {{ ids?: number[], all?: boolean, onProgress?: (r: object) => void }} [o]
 */
export async function indexDocuments(cab, { ids, all = false, onProgress } = {}) {
  const rows = ids?.length
    ? cab._all(`SELECT id, file_name, original_name FROM documents WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids)
    : cab._all(`SELECT id, file_name, original_name FROM documents ${all ? '' : "WHERE text_status = 'bekliyor'"} ORDER BY id`)
  const report = []
  for (const d of rows) {
    let r
    try {
      const pages = await extractPdfText(cab.attachmentAbsPath(d.file_name))
      const doc = cab.setDocumentText(d.id, pages)
      r = { id: d.id, file: d.original_name, pages: pages.length, status: doc.text_status }
    } catch (err) {
      try { cab.setDocumentText(d.id, [], { status: 'hata' }) } catch { /* belge bu arada silinmiş olabilir */ }
      r = { id: d.id, file: d.original_name, status: 'hata', error: err instanceof Error ? err.message : String(err) }
    }
    report.push(r)
    onProgress?.(r)
  }
  return report
}
