#!/usr/bin/env node
// Ecza Dolabı komut satırı aracı. Claude (ve sen) uygulamayı açmadan ilaç ekleyip sorgulayabilir.
// Uygulama açıkken de güvenle çalışır; değişiklikler birkaç saniye içinde arayüze yansır.
//
//   npm run cli -- yardim
import fs from 'node:fs'
import path from 'node:path'
import { Cabinet, CabinetError } from '../core/cabinet.mjs'
import { readConfig, configPath } from '../core/paths.mjs'
import { parseDataMatrix } from '../core/text.mjs'
import { indexDocuments } from '../core/pdftext.mjs'

const HELP = `Ecza Dolabı – komut satırı

Kullanım: npm run cli -- <komut> [argümanlar] [--secenekler]
Tüm çıktılar JSON'dur. Genel seçenek: --veri-klasoru <yol> (ayar dosyası yerine bu klasörü kullan)

Sorgulama
  ozet                                     Toplam sayılar, SKT durumu
  listele [--ara "parol"] [--durum hepsi|kullaniyorum|yaklasan|gecmis|acik|stoksuz|arsiv]
          [--konum <id|yol>] [--kategori <id|yol>] [--sirala ad|skt|guncel|yeni] [--kisa]
  goster <id>                              İlacın tüm ayrıntıları: kutular, geçmiş, belgeler
  skt [--gun 90] [--hepsi]                 SKT'si yaklaşan ve geçmiş kutular
  ara "<metin>" [--tur KT|KUB]             Prospektüslerde tam metin arama
  karekod "<metin>"                        Kutudaki GS1 karekodu çöz (barkod, SKT, lot, seri no)
  kategoriler | konumlar | yol

Ekleme / değiştirme
  ekle --json <dosya|->  ya da  --veri '<json>'   [--dene]
      Tek kayıt ya da kayıt dizisi. --dene: yazmadan raporla. Aynı barkodlu (yoksa aynı adlı) ilaç
      varsa yenisi açılmaz, kutular ona eklenir.
  guncelle <id> --veri '<json>'            İlaç alanlarını değiştir (category / location yol olarak verilebilir)
  kutu-ekle <ilaç id> [--skt 2027-08] [--lot X] [--seri Y] [--karekod "..."] [--adet N]
            [--acilis 2026-11-01] [--kalan N] [--acilinca-gun N]
  kutu <kutu id> --veri '<json>'           Kutuyu düzelt (expiry, lot, serial, opened_at, remaining, days_after_opening)
  kutu-ac <kutu id> [--kalan N] [--acilinca-gun N] [--tarih 2026-11-26]
  kullan <kutu id> [miktar]                Açık kutudan düş (varsayılan 1); sıfırlanınca kutu "bitti" olur
  bitti <kutu id> | atildi <kutu id> [--not "..."] | geri-al <kutu id> | kutu-sil <kutu id> --onay
  kullaniyorum <ilaç id> [--neden "..."] [--tarih 2025-03]  /  birak <ilaç id>
  arsivle <ilaç id> | arsivden-cikar <ilaç id> | sil <ilaç id> --onay
  ek-ekle <ilaç id> <dosya> [<dosya>...]   Fotoğraf ya da dosya ekle
  belge-ekle <ilaç id> <pdf> [--tur KT|KUB|diger]   Prospektüsü elle ekle (metni de çıkarılır)
  belge-metin [<belge id>...] [--hepsi]    PDF metnini (yeniden) çıkar; varsayılan: bekleyenler
  konum-ekle "<Banyo dolabı/Üst raf>"  |  kategori-ekle "<Ad>"

Ayarlar ve bakım
  ayarlar [--uyari 90] [--yakin 30]        SKT renk eşikleri (gün)
  yedek [hedef klasör]                     Veritabanı + ekler kopyası
`

const ALIASES = {
  help: 'yardim', summary: 'ozet', list: 'listele', show: 'goster', search: 'ara', add: 'ekle', import: 'ekle',
  update: 'guncelle', delete: 'sil', attach: 'ek-ekle', paths: 'yol', backup: 'yedek', settings: 'ayarlar',
  'kutu-aç': 'kutu-ac', 'arşivle': 'arsivle', 'atıldı': 'atildi', 'kullanıyorum': 'kullaniyorum', 'bırak': 'birak'
}
const STATUS = { hepsi: 'all', kullaniyorum: 'in_use', yaklasan: 'expiring', gecmis: 'expired', acik: 'open', stoksuz: 'empty', arsiv: 'archived' }
const SORT = { ad: 'name', skt: 'expiry', guncel: 'updated', yeni: 'created' }

function parseArgs(argv) {
  const pos = []
  const opt = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      if (eq > -1) opt[a.slice(2, eq)] = a.slice(eq + 1)
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) opt[a.slice(2)] = argv[++i]
      else opt[a.slice(2)] = true
    } else pos.push(a)
  }
  return { pos, opt }
}

const out = (v) => process.stdout.write(JSON.stringify(v, null, 2) + '\n')
const need = (v, msg) => { if (v === undefined || v === true || v === '') throw new CabinetError(msg); return v }
const str = (v) => (typeof v === 'string' ? v : undefined)

function readJsonInput(opt) {
  let text
  if (opt.veri !== undefined) text = String(opt.veri)
  else if (opt.json === '-' || opt.json === true) text = fs.readFileSync(0, 'utf8')
  else if (opt.json) text = fs.readFileSync(path.resolve(String(opt.json)), 'utf8')
  else throw new CabinetError('--json <dosya|-> ya da --veri \'<json>\' gerekli')
  try {
    return JSON.parse(text.replace(/^﻿/, ''))
  } catch (e) {
    throw new CabinetError(`JSON okunamadı: ${e.message}`)
  }
}

const TONE_TR = { ok: 'iyi', warn: 'yaklaşıyor', soon: 'çok yakın', bad: 'geçmiş', none: 'SKT yok', empty: 'stok yok' }

const short = (m) => ({
  id: m.id, ad: m.name, etkin_madde: m.active_ingredient, form: m.form,
  kutu: m.closed_boxes, acik: m.open_boxes, acik_kalan: m.open_remaining, birim: m.unit,
  en_yakin_skt: m.nearest_expiry, skt_durumu: TONE_TR[m.nearest_tone], kalan_gun: m.nearest_days,
  kullaniyorum: m.in_use || undefined, konum: m.location_path, belge: m.doc_count
})

function resolveTreeRef(cab, getter, ref) {
  if (/^\d+$/.test(String(ref))) return Number(ref)
  const target = String(ref).split(/\s*(?:\/|›|>)\s*/).filter(Boolean).join(' › ').toLocaleLowerCase('tr')
  const nodes = cab[getter]()
  const hit = nodes.find((n) => n.path.toLocaleLowerCase('tr') === target) || nodes.find((n) => n.name.toLocaleLowerCase('tr') === target)
  if (!hit) throw new CabinetError(`Bulunamadı: ${ref}`)
  return hit.id
}

async function main() {
  // Negatif sayıları seçenek olarak algılamamak için önce işaretle.
  const raw = process.argv.slice(2)
  const { pos, opt } = parseArgs(raw.map((a) => (/^-\d/.test(a) ? `\u0000${a}` : a)))
  const args = pos.map((a) => a.replace(/^\u0000/, ''))
  const cmdRaw = (args.shift() || 'yardim').toLocaleLowerCase('tr')
  const cmd = ALIASES[cmdRaw] || cmdRaw

  if (cmd === 'yardim' || opt.help) { process.stdout.write(HELP); return }
  if (cmd === 'karekod') return out(parseDataMatrix(need(args[0], 'Karekod metni gerekli')))

  const cab = new Cabinet({ dataDir: str(opt['veri-klasoru']) })
  try {
    switch (cmd) {
      case 'yol':
        return out({ config: configPath(), ayarlar: readConfig(), ...cab.paths })
      case 'ozet':
        return out(cab.summary())
      case 'listele': {
        const r = cab.listMedicines({
          search: str(opt.ara),
          status: STATUS[opt.durum] || str(opt.durum),
          sort: SORT[opt.sirala] || str(opt.sirala),
          locationId: opt.konum !== undefined ? resolveTreeRef(cab, 'getLocations', opt.konum) : undefined,
          categoryId: opt.kategori !== undefined ? resolveTreeRef(cab, 'getCategories', opt.kategori) : undefined
        })
        return out(opt.kisa ? { toplam: r.total, ilaclar: r.items.map(short) } : r)
      }
      case 'goster':
        return out(cab.getMedicine(need(args[0], 'İlaç id gerekli')))
      case 'skt': {
        const r = cab.expiryList({ days: opt.gun !== undefined ? Number(opt.gun) : undefined, includeOk: !!opt.hepsi })
        return out({
          bugun: r.today, gun: r.days, esikler: r.thresholds,
          kutular: r.items.map((b) => ({
            kutu_id: b.id, ilac_id: b.medicine_id, ilac: b.medicine_name, lot: b.lot_no, skt: b.expiry_date,
            fiili_skt: b.effective_expiry, neden: b.expiry_reason === 'acilis' ? 'açıldıktan sonraki süre' : 'kutudaki SKT',
            kalan_gun: b.days_left, durum: TONE_TR[b.tone], kutu_durumu: b.state, konum: b.location_path
          }))
        })
      }
      case 'ara':
        return out(cab.searchDocuments(need(args[0], 'Aranacak metin gerekli'), { kind: str(opt.tur), limit: opt.limit }))
      case 'kategoriler':
        return out(cab.getCategories().map(({ id, parent_id, path: p, item_count, total_count }) => ({ id, parent_id, yol: p, ilac: item_count, toplam: total_count })))
      case 'konumlar':
        return out(cab.getLocations().map(({ id, parent_id, path: p, item_count, total_count }) => ({ id, parent_id, yol: p, ilac: item_count, toplam: total_count })))
      case 'ekle': {
        const report = cab.importMedicines(readJsonInput(opt), { dryRun: !!opt.dene, note: str(opt.not) || 'İçe aktarma' })
        // Eklenen prospektüslerin metnini hemen çıkar ki aramada bulunsun
        if (!opt.dene) {
          const idx = await indexDocuments(cab)
          if (idx.length) report.prospektus_metin = { islenen: idx.length, aranabilir: idx.filter((r) => r.status === 'tamam').length, sorunlu: idx.filter((r) => r.status !== 'tamam') }
        }
        out(report)
        if (report.errors.length) process.exitCode = 2
        return
      }
      case 'guncelle':
        return out(short(cab.updateMedicine(need(args[0], 'İlaç id gerekli'), readJsonInput(opt))))
      case 'kutu-ekle': {
        const id = need(args[0], 'İlaç id gerekli')
        const r = cab.addBoxes(id, {
          expiry: str(opt.skt), lot: str(opt.lot), serial: str(opt.seri), datamatrix: str(opt.karekod),
          count: opt.adet, opened_at: str(opt.acilis), remaining: opt.kalan, days_after_opening: opt['acilinca-gun'], note: str(opt.not)
        })
        return out({ ...r, ilac: short(cab.getMedicine(id)) })
      }
      case 'kutu':
        return out(short(cab.updateBox(need(args[0], 'Kutu id gerekli'), readJsonInput(opt))))
      case 'kutu-ac':
        return out(short(cab.openBox(need(args[0], 'Kutu id gerekli'), { opened_at: str(opt.tarih), remaining: opt.kalan, days_after_opening: opt['acilinca-gun'] })))
      case 'kullan':
        return out(short(cab.useFromBox(need(args[0], 'Kutu id gerekli'), args[1] ?? 1, { note: str(opt.not) })))
      case 'bitti':
        return out(short(cab.finishBox(need(args[0], 'Kutu id gerekli'), { note: str(opt.not) })))
      case 'atildi':
        return out(short(cab.discardBox(need(args[0], 'Kutu id gerekli'), { note: str(opt.not) })))
      case 'geri-al':
        return out(short(cab.restoreBox(need(args[0], 'Kutu id gerekli'))))
      case 'kutu-sil':
        if (!opt.onay) throw new CabinetError('Kutuyu kalıcı silmek için --onay ekleyin (atıldıysa "atildi" komutunu kullanın)')
        return out(short(cab.deleteBox(need(args[0], 'Kutu id gerekli'))))
      case 'kullaniyorum':
        return out(short(cab.setInUse(need(args[0], 'İlaç id gerekli'), true, { since: str(opt.tarih), reason: str(opt.neden) })))
      case 'birak':
        return out(short(cab.setInUse(need(args[0], 'İlaç id gerekli'), false)))
      case 'arsivle':
        return out(short(cab.archiveMedicine(need(args[0], 'İlaç id gerekli'), { note: str(opt.not) })))
      case 'arsivden-cikar':
        return out(short(cab.unarchiveMedicine(need(args[0], 'İlaç id gerekli'))))
      case 'sil':
        if (!opt.onay) throw new CabinetError('Silmek için --onay ekleyin')
        return out({ silindi: cab.deleteMedicine(need(args[0], 'İlaç id gerekli')) })
      case 'ek-ekle': {
        const id = need(args.shift(), 'İlaç id gerekli')
        if (!args.length) throw new CabinetError('En az bir dosya yolu gerekli')
        return out(args.map((f) => cab.addAttachment(id, path.resolve(f))))
      }
      case 'belge-ekle': {
        const id = need(args[0], 'İlaç id gerekli')
        const doc = cab.addDocument(id, path.resolve(need(args[1], 'PDF yolu gerekli')), { kind: str(opt.tur) })
        const [idx] = await indexDocuments(cab, { ids: [doc.id] })
        return out({ ...doc, metin: idx })
      }
      case 'belge-metin': {
        const ids = args.map(Number).filter(Boolean)
        return out(await indexDocuments(cab, { ids, all: !!opt.hepsi }))
      }
      case 'konum-ekle':
        return out({ id: cab.tx(() => cab._ensurePath('locations', need(args[0], 'Konum yolu gerekli'))) })
      case 'kategori-ekle':
        return out({ id: cab.tx(() => cab._ensurePath('categories', need(args[0], 'Kategori adı gerekli'))) })
      case 'ayarlar': {
        const patch = {}
        if (opt.uyari !== undefined) patch.skt_uyari_gun = Number(opt.uyari)
        if (opt.yakin !== undefined) patch.skt_yakin_gun = Number(opt.yakin)
        return out(Object.keys(patch).length ? cab.setSettings(patch) : cab.getSettings())
      }
      case 'yedek':
        return out({ yedek: cab.backup(args[0] ? path.resolve(args[0]) : undefined) })
      default:
        throw new CabinetError(`Bilinmeyen komut: ${cmdRaw}. "yardim" ile komutları görün.`)
    }
  } finally {
    cab.close()
  }
}

main().catch((err) => {
  const known = err instanceof CabinetError
  process.stderr.write(JSON.stringify({ hata: err.message, ...(known ? {} : { yigin: err.stack }) }, null, 2) + '\n')
  process.exitCode = 1
})
