// Uçtan uca testler. Her test geçici bir veri klasörü kullanır; kullanıcının gerçek verisine dokunulmaz.
// Çalıştırma: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

process.env.ECZA_BUGUN = '2026-11-26'
const { Cabinet, ftsQuery } = await import('../src/core/cabinet.mjs')
const { parseDate, parseDataMatrix, fold } = await import('../src/core/text.mjs')

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLI = path.join(ROOT, 'src', 'cli', 'ecza.mjs')

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ecza-test-'))
}
function fresh() {
  const dir = tmpDir()
  return { dir, cab: new Cabinet({ dataDir: dir }) }
}
function dummyFile(dir, name, content = 'test') {
  const p = path.join(dir, name)
  fs.writeFileSync(p, content)
  return p
}

// ------------------------------------------------------------------ saf fonksiyonlar

test('tarih çözümleme: ay/yıl ayın son günü olur', () => {
  assert.equal(parseDate('2027-08'), '2027-08-31')
  assert.equal(parseDate('08/2027'), '2027-08-31')
  assert.equal(parseDate('2.2028'), '2028-02-29')
  assert.equal(parseDate('15.08.2027'), '2027-08-15')
  assert.equal(parseDate('2027-08-15'), '2027-08-15')
  assert.equal(parseDate('270800'), '2027-08-31') // GS1: gün 00 = ay sonu
  assert.equal(parseDate('2025-03', { endOfMonth: false }), '2025-03-01')
  assert.equal(parseDate('31.02.2027'), undefined)
  assert.equal(parseDate('yarın'), undefined)
})

test('karekod: okunabilir ve ayraçlı biçim', () => {
  const a = parseDataMatrix('(01)08699543010028(17)270831(10)PRL2411(21)ABC123XYZ')
  assert.deepEqual(a, { gtin: '08699543010028', barcode: '8699543010028', expiry: '2027-08-31', lot: 'PRL2411', serial: 'ABC123XYZ' })
  const b = parseDataMatrix('0108699543010028 21ABC123XYZ 17270831 10PRL2411')
  assert.deepEqual(b, a)
  const c = parseDataMatrix('010869954301002821ABC123XYZ\u001d1727083110PRL2411')
  assert.deepEqual(c, a)
})

test('fold Türkçe harfleri sadeleştirir ve uzunluğu korur', () => {
  assert.equal(fold('İLAÇ Kullanılır Şurup'), 'ilac kullanilir surup')
  assert.equal(fold('Iğdır').length, 'Iğdır'.length)
})

test('FTS sorgusu: ön ek ve tam ifade', () => {
  assert.equal(ftsQuery('uyuşukluk yapar'), '"uyusukluk"* "yapar"*')
  assert.equal(ftsQuery('"araç kullanmayınız" baş'), '"arac kullanmayiniz" "bas"*')
  assert.equal(ftsQuery('  '), '')
})

// ------------------------------------------------------------------ ilaçlar, kutular, SKT

test('şema: varsayılan kategoriler ve eşikler', () => {
  const { cab } = fresh()
  assert.ok(cab.getCategories().some((c) => c.name === 'Ağrı kesici ve ateş düşürücü'))
  assert.deepEqual(cab.getSettings(), { skt_uyari_gun: 90, skt_yakin_gun: 30 })
  assert.throws(() => cab.setSettings({ skt_uyari_gun: 20, skt_yakin_gun: 30 }), /Eşikler/)
  assert.equal(cab.setSettings({ skt_uyari_gun: 60 }).skt_uyari_gun, 60)
  cab.close()
})

test('SKT renkleri ve açıldıktan sonraki süre', () => {
  const { cab } = fresh()
  const m = cab.createMedicine({ name: 'Parol 500 mg tablet', pack_size: 20, unit: 'tablet', location: 'Banyo dolabı/Üst raf' })
  assert.equal(m.location_path, 'Banyo dolabı › Üst raf')
  cab.addBoxes(m.id, { expiry: '2027-08' })            // 278 gün: ok
  cab.addBoxes(m.id, { expiry: '2027-01', count: 2 })  // 66 gün: warn
  let full = cab.getMedicine(m.id)
  assert.equal(full.closed_boxes, 3)
  assert.equal(full.nearest_expiry, '2027-01-31')
  assert.equal(full.nearest_tone, 'warn')

  const krem = cab.createMedicine({ name: 'Fucidin krem', unit: 'g', pack_size: 15 })
  cab.addBoxes(krem.id, { expiry: '2028-05', opened_at: '2026-10-20', days_after_opening: 28, remaining: 9 })
  full = cab.getMedicine(krem.id)
  assert.equal(full.boxes[0].state, 'acik')
  assert.equal(full.boxes[0].effective_expiry, '2026-11-17')
  assert.equal(full.boxes[0].expiry_reason, 'acilis')
  assert.equal(full.nearest_tone, 'bad')
  assert.equal(full.expired_boxes, 1)

  const maj = cab.createMedicine({ name: 'Majezik 100 mg' })
  cab.addBoxes(maj.id, { expiry: '2026-12-15' })
  assert.equal(cab.getMedicine(maj.id).nearest_tone, 'soon')
  assert.equal(cab.getMedicine(maj.id).nearest_days, 19)

  const sum = cab.summary()
  assert.equal(sum.medicines, 3)
  assert.equal(sum.expired, 1)
  assert.equal(sum.expiring, 2)
  assert.deepEqual(cab.listMedicines({ status: 'expired' }).items.map((x) => x.name), ['Fucidin krem'])
  assert.deepEqual(cab.listMedicines({ sort: 'expiry' }).items.map((x) => x.name), ['Fucidin krem', 'Majezik 100 mg', 'Parol 500 mg tablet'])
  const cal = cab.expiryList()
  assert.equal(cal.items.length, 4) // 2026-11-17, 2026-12-15, 2× 2027-01-31 (90 gün içinde)
  cab.close()
})

test('kutu aç, kullan, bitti, at, geri al', () => {
  const { cab } = fresh()
  const m = cab.createMedicine({ name: 'Arveles 25 mg', pack_size: 3, unit: 'tablet' })
  const { added } = cab.addBoxes(m.id, { expiry: '2027-02', count: 2 })
  let full = cab.openBox(added[0])
  assert.equal(full.boxes.find((b) => b.id === added[0]).remaining, 3)
  full = cab.useFromBox(added[0], 2)
  assert.equal(full.open_remaining, 1)
  assert.throws(() => cab.useFromBox(added[0], 5), /kaldı/)
  full = cab.useFromBox(added[0], 1)
  assert.equal(full.boxes.find((b) => b.id === added[0]).state, 'bitti')
  assert.equal(full.closed_boxes, 1)
  full = cab.discardBox(added[1], { note: 'nem aldı' })
  assert.equal(full.closed_boxes + full.open_boxes, 0)
  assert.equal(cab.listMedicines({ status: 'empty' }).total, 1)
  full = cab.restoreBox(added[1])
  assert.equal(full.closed_boxes, 1)
  const types = full.movements.map((x) => x.type)
  for (const t of ['ilac_eklendi', 'kutu_eklendi', 'kutu_acildi', 'kullanildi', 'kutu_bitti', 'kutu_atildi', 'kutu_geri_alindi']) assert.ok(types.includes(t), t)
  cab.close()
})

test('kullanıyorum, arşiv ve arama', () => {
  const { cab } = fresh()
  const m = cab.createMedicine({ name: 'Coraspin 100 mg', active_ingredient: 'asetilsalisilik asit' })
  let full = cab.setInUse(m.id, true, { since: '03/2025', reason: 'Kardiyolog önerisi' })
  assert.equal(full.in_use, true)
  assert.equal(full.in_use_since, '2025-03-01')
  assert.equal(cab.listMedicines({ status: 'in_use' }).total, 1)
  assert.equal(cab.listMedicines({ search: 'ASETİL' }).total, 1)
  assert.equal(cab.listMedicines({ search: 'kardiyolog' }).total, 1)
  full = cab.archiveMedicine(m.id)
  assert.ok(full.archived_at)
  assert.equal(full.in_use, false)
  assert.equal(cab.listMedicines().total, 0)
  assert.equal(cab.listMedicines({ status: 'archived' }).total, 1)
  // Arşivdeki ilaca yeni kutu eklenince dolaba geri döner
  cab.addBoxes(m.id, { expiry: '2028-01' })
  assert.equal(cab.listMedicines().total, 1)
  cab.close()
})

// ------------------------------------------------------------------ içe aktarma

const RECORDS = [
  {
    name: 'Parol 500 mg tablet', active_ingredient: 'parasetamol', strength: '500 mg', form: 'Tablet', pack_size: 20, unit: 'tablet',
    manufacturer: 'Atabay', category: 'Ağrı kesici ve ateş düşürücü', location: 'Banyo dolabı/Üst raf',
    boxes: [
      { datamatrix: '(01)08699543010028(17)270831(10)PRL2411(21)SN0001' },
      { expiry: '03/2027', lot: 'PRL2307', opened_at: '2026-10-02', remaining: 7 }
    ]
  },
  { name: 'Euthyrox 50 mcg', active_ingredient: 'levotiroksin sodyum', in_use: true, in_use_since: '2024-06', in_use_reason: 'Tiroid',
    prescription: { doctor: 'Dr. Örnek', date: '2026-06-04', type: 'beyaz' }, boxes: [{ expiry: '2027-01' }] },
  { name: 'Hatalı kayıt', boxes: [{ expiry: 'geçen ay' }] }
]

test('içe aktarma: deneme hiçbir şey yazmaz, gerçek çalıştırma yazar, tekrarında birleştirir', () => {
  const { cab } = fresh()
  const dry = cab.importMedicines(RECORDS, { dryRun: true })
  assert.equal(dry.created.length, 2)
  assert.equal(dry.boxes_added, 3)
  assert.equal(dry.errors.length, 1)
  assert.match(dry.errors[0].error, /SKT anlaşılamadı/)
  assert.equal(cab.listMedicines().total, 0)
  assert.equal(cab.getLocations().length, 0)

  const real = cab.importMedicines(RECORDS)
  assert.equal(real.created.length, 2)
  assert.equal(real.errors.length, 1)
  const parol = cab.getMedicine(real.created[0].id)
  assert.equal(parol.barcode, '8699543010028')
  assert.equal(parol.closed_boxes, 1)
  assert.equal(parol.open_boxes, 1)
  assert.equal(parol.open_remaining, 7)
  assert.equal(parol.boxes.find((b) => b.serial_no === 'SN0001').expiry_date, '2027-08-31')
  const eu = cab.getMedicine(real.created[1].id)
  assert.equal(eu.in_use, true)
  assert.equal(eu.rx_doctor, 'Dr. Örnek')

  // Aynı karekodlu kutu tekrar gelirse atlanır; yeni seri no eklenir; ilaç birleşir
  const again = cab.importMedicines([{ name: 'PAROL 500 MG TABLET', boxes: [
    { datamatrix: '(01)08699543010028(17)270831(10)PRL2411(21)SN0001' },
    { datamatrix: '(01)08699543010028(17)280131(10)PRL2502(21)SN0002' }
  ] }])
  assert.equal(again.created.length, 0)
  assert.equal(again.merged.length, 1)
  assert.equal(again.boxes_added, 1)
  assert.equal(again.skipped_boxes.length, 1)
  assert.equal(cab.getMedicine(parol.id).closed_boxes, 2)
  cab.close()
})

// ------------------------------------------------------------------ prospektüs arama

test('prospektüs: metin dizini, Türkçe harfsiz arama, vurgulu alıntı, silme', () => {
  const { cab, dir } = fresh()
  const m = cab.createMedicine({ name: 'Parol 500 mg tablet', active_ingredient: 'parasetamol' })
  const pdf = dummyFile(dir, 'TITCK Onaylı KT PAROL.pdf', '%PDF-1.4 sahte')
  const doc = cab.addDocument(m.id, pdf, { source: 'titck', source_url: 'https://titck.gov.tr/x.pdf', approved_date: '11/02/2020' })
  assert.equal(doc.kind, 'KT')
  assert.equal(doc.approved_date, '2020-02-11')
  cab.setDocumentText(doc.id, [
    'PAROL 500 mg tablet. Etkin madde: Parasetamol. Bu ilacı kullanmaya başlamadan önce bu KULLANMA TALİMATINI dikkatlice okuyunuz.',
    'Nadiren uyuşukluk hali görülebilir; böyle bir durumda araç ve makine kullanmayınız. Işığa duyarlılık bildirilmiştir.'
  ])
  const m2 = cab.createMedicine({ name: 'Majezik 100 mg' })
  const d2 = cab.addDocument(m2.id, dummyFile(dir, 'majezik-kub.pdf'), {})
  assert.equal(d2.kind, 'KUB')
  cab.setDocumentText(d2.id, ['Flurbiprofen. Baş dönmesi ve uyuşukluk görülebilir.'])

  let r = cab.searchDocuments('uyusukluk')
  assert.equal(r.total, 2)
  assert.equal(r.medicines, 2)
  const hit = r.results.find((x) => x.medicine_id === m.id)
  assert.equal(hit.page, 2)
  assert.match(hit.snippet, /\u0002uyuşukluk\u0003/)

  r = cab.searchDocuments('IŞIĞA')
  assert.equal(r.total, 1)
  assert.match(r.results[0].snippet, /\u0002Işığa\u0003/)
  assert.equal(cab.searchDocuments('parase').total, 1)
  assert.equal(cab.searchDocuments('"araç ve makine"').total, 1)
  assert.equal(cab.searchDocuments('uyuşukluk', { kind: 'KUB' }).total, 1)
  // Kelimeler aynı sayfada geçmeli: "başlamadan" 1. sayfada, "kullanmayınız" 2. sayfada
  assert.equal(cab.searchDocuments('kullanmayınız başlamadan').total, 0)
  cab.removeDocument(doc.id)
  assert.equal(cab.searchDocuments('uyusukluk').total, 1)
  cab.deleteMedicine(m2.id)
  assert.equal(cab.searchDocuments('uyusukluk').total, 0)
  // FTS dizini tutarlı mı?
  cab.db.exec(`INSERT INTO document_fts(document_fts, rank) VALUES ('integrity-check', 1)`)
  cab.close()
})

// ------------------------------------------------------------------ PDF metni

/** İçinde düz metin olan en küçük geçerli PDF (pdfjs bozuk xref'i kendisi onarır). */
function tinyPdf(lines) {
  const stream = 'BT /F1 12 Tf 50 750 Td ' + lines.map((l, i) => `${i ? '0 -16 Td ' : ''}(${l}) Tj`).join(' ') + ' ET'
  return `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${stream.length} >> stream
${stream}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
%%EOF`
}

test('PDF metni çıkarılır ve aranabilir olur; açılış tarihi bilinmeyen açık kutu', async () => {
  const { indexDocuments } = await import('../src/core/pdftext.mjs')
  const { cab, dir } = fresh()
  const m = cab.createMedicine({ name: 'Etotio 400 mg/8 mg film tablet' })
  const pdf = dummyFile(dir, 'etotio-KT.pdf', tinyPdf(['Etodolak ve tiyokolsikozid iceren film tablet.', 'Bas donmesi ve uyuklama gorulebilir.']))
  const doc = cab.addDocument(m.id, pdf, { kind: 'KT', source: 'titck', source_url: 'https://titck.gov.tr/x.pdf', approved_date: '24/06/2021' })
  assert.equal(doc.text_status, 'bekliyor')
  const r = await indexDocuments(cab)
  assert.equal(r.length, 1)
  assert.equal(r[0].status, 'tamam')
  assert.equal(cab.searchDocuments('uyuklama').total, 1)
  assert.equal((await indexDocuments(cab)).length, 0) // bekleyen kalmadı

  const bad = cab.addDocument(m.id, dummyFile(dir, 'bozuk.pdf', 'pdf değil'), {})
  const r2 = await indexDocuments(cab)
  assert.equal(r2[0].id, bad.id)
  assert.equal(r2[0].status, 'hata')

  // "kutuda 5 tablet kaldı": açık kutu, açılış tarihi boş kalır
  cab.addBoxes(m.id, { expiry: '02/2027', remaining: 5 })
  const full = cab.getMedicine(m.id)
  assert.equal(full.boxes[0].state, 'acik')
  assert.equal(full.boxes[0].opened_at, null)
  assert.equal(full.open_remaining, 5)
  const after = cab.discardBox(full.boxes[0].id)
  assert.equal(cab.restoreBox(after.boxes[0].id).boxes[0].state, 'acik')
  cab.close()
})

// ------------------------------------------------------------------ komut satırı

function cli(dir, ...args) {
  const r = spawnSync(process.execPath, ['--no-warnings', CLI, ...args, '--veri-klasoru', dir], { encoding: 'utf8', env: { ...process.env, ECZA_BUGUN: '2026-11-26' } })
  return { code: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, err: r.stderr }
}

test('komut satırı: ekle --dene, ekle, listele, skt, kullan, karekod, yedek', () => {
  const dir = tmpDir()
  const json = dummyFile(dir, 'kayitlar.json', JSON.stringify(RECORDS.slice(0, 2)))
  let r = cli(dir, 'ekle', '--json', json, '--dene')
  assert.equal(r.code, 0)
  assert.equal(r.out.dry_run, true)
  assert.equal(cli(dir, 'listele', '--kisa').out.toplam, 0)
  r = cli(dir, 'ekle', '--json', json)
  assert.equal(r.out.created.length, 2)
  r = cli(dir, 'listele', '--kisa', '--sirala', 'skt')
  assert.equal(r.out.toplam, 2)
  assert.equal(r.out.ilaclar[0].ad, 'Euthyrox 50 mcg')
  assert.equal(r.out.ilaclar[0].skt_durumu, 'yaklaşıyor')
  r = cli(dir, 'skt')
  assert.equal(r.out.kutular.length, 1)
  const parolId = cli(dir, 'listele', '--ara', 'parol', '--kisa').out.ilaclar[0].id
  const openBox = cli(dir, 'goster', String(parolId)).out.boxes.find((b) => b.state === 'acik')
  r = cli(dir, 'kullan', String(openBox.id), '2')
  assert.equal(r.out.acik_kalan, 5)
  r = cli(dir, 'kullan', String(openBox.id), '9')
  assert.equal(r.code, 1)
  assert.match(JSON.parse(r.err).hata, /kaldı/)
  r = cli(dir, 'karekod', '(01)08699543010028(17)270831(10)PRL2411(21)SN0001')
  assert.equal(r.out.barcode, '8699543010028')
  r = cli(dir, 'yedek')
  assert.ok(fs.existsSync(path.join(r.out.yedek, 'ecza.db')))
  r = cli(dir, 'sil', String(parolId))
  assert.equal(r.code, 1)
})
