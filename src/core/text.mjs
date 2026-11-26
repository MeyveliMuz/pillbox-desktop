// Metin, tarih ve karekod yardımcıları. Saf fonksiyonlar; veritabanına dokunmaz.

/**
 * Arama için metni sadeleştirir: Türkçe harfler ve büyük/küçük harf farkı kalkar.
 * Uzunluğu korur (her harf tek harfe dönüşür); prospektüs aramasında vurgulama konumları bu sayede kaymaz.
 */
export function fold(value) {
  if (value == null) return ''
  return String(value)
    .replace(/[İI]/g, 'i')
    .toLowerCase()
    .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g')
    .replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .replace(/[âà]/g, 'a').replace(/[îì]/g, 'i').replace(/[ûù]/g, 'u')
    .replace(/[µμ]/g, 'u')
}

const pad = (n) => String(n).padStart(2, '0')
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate()

/** Bugünün yerel tarihi, YYYY-MM-DD. ECZA_BUGUN ortam değişkeni testlerde tarihi sabitler. */
export function today() {
  if (typeof process !== 'undefined' && process.env?.ECZA_BUGUN) return process.env.ECZA_BUGUN
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Kullanıcının ya da Claude'un yazdığı tarihi YYYY-MM-DD yapar.
 * Sadece ay/yıl verilirse (kutulardaki SKT böyledir) ayın son günü alınır.
 * Kabul edilenler: 2027-08, 2027-08-15, 08/2027, 8.2027, 15.08.2027, 15/08/2027, 270815 (GS1 YYMMDD).
 * @param {unknown} value
 * @param {{ endOfMonth?: boolean }} [o] ay/yıl verilince ayın son günü mü (varsayılan) ilk günü mü
 */
export function parseDate(value, { endOfMonth = true } = {}) {
  if (value == null || value === '') return null
  const s = String(value).trim()
  let y, m, d
  let r
  if ((r = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(s))) { y = +r[1]; m = +r[2]; d = r[3] ? +r[3] : null }
  else if ((r = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s))) { d = +r[1]; m = +r[2]; y = +r[3] }
  else if ((r = /^(\d{1,2})[./-](\d{4})$/.exec(s))) { m = +r[1]; y = +r[2]; d = null }
  else if ((r = /^(\d{2})(\d{2})(\d{2})$/.exec(s))) { y = 2000 + +r[1]; m = +r[2]; d = +r[3] || null }
  else return undefined
  if (!(m >= 1 && m <= 12) || y < 1990 || y > 2100) return undefined
  if (d == null) d = endOfMonth ? lastDay(y, m) : 1
  if (!(d >= 1 && d <= lastDay(y, m))) return undefined
  return `${y}-${pad(m)}-${pad(d)}`
}

/** a - b, gün olarak (YYYY-MM-DD). */
export function daysBetween(a, b) {
  const t = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))
  return Math.round((t(a) - t(b)) / 86400000)
}

export function addDays(iso, n) {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n))
  return d.toISOString().slice(0, 10)
}

// ------------------------------------------------------------------ GS1 karekod (DataMatrix)

const GS = '\u001d'
// Değişken uzunluklu alanlarda bitiş işareti olarak kabul edilenler: GS karakteri, "<GS>", "|", boşluk
const SEP_RE = /\u001d|<GS>|\|| /gi
const FIXED = { '01': 14, '17': 6, '11': 6, '15': 6 }
const VARIABLE = { '10': 20, '21': 20 }

/**
 * İlaç kutusundaki GS1 DataMatrix içeriğini çözer.
 * Kabul edilen biçimler:
 *   "(01)08699543010028(17)270831(10)PRL2411(21)ABC123"   (okunabilir biçim)
 *   "0108699543010028 21ABC123 17270831 10PRL2411"          (ayraç: GS, <GS>, | ya da boşluk)
 * @returns {{ gtin: string|null, barcode: string|null, expiry: string|null, lot: string|null, serial: string|null }}
 */
export function parseDataMatrix(input) {
  const out = { gtin: null, barcode: null, expiry: null, lot: null, serial: null }
  if (!input) return out
  let s = String(input).trim().replace(/^\]d2/, '')
  const fields = {}
  if (s.includes('(')) {
    for (const m of s.matchAll(/\((\d{2})\)([^(]*)/g)) fields[m[1]] = m[2].replace(SEP_RE, '').trim()
  } else {
    s = s.replace(SEP_RE, GS)
    let i = 0
    while (i < s.length) {
      if (s[i] === GS) { i++; continue }
      const ai = s.slice(i, i + 2)
      i += 2
      if (FIXED[ai]) { fields[ai] = s.slice(i, i + FIXED[ai]); i += FIXED[ai] }
      else if (VARIABLE[ai]) {
        let end = s.indexOf(GS, i)
        if (end === -1) end = s.length
        fields[ai] = s.slice(i, Math.min(end, i + VARIABLE[ai]))
        i = Math.min(end, i + VARIABLE[ai])
      } else break // tanınmayan alan: geri kalanını yorumlamak güvenli değil
    }
  }
  if (fields['01'] && /^\d{14}$/.test(fields['01'])) {
    out.gtin = fields['01']
    out.barcode = fields['01'].startsWith('0') ? fields['01'].slice(1) : fields['01']
  }
  if (fields['17']) out.expiry = parseDate(fields['17']) || null
  if (fields['10']) out.lot = fields['10']
  if (fields['21']) out.serial = fields['21']
  return out
}

/** GTIN-14 ya da 13 haneli barkodu 13 haneye indirir (baştaki 0 atılır). */
export function normalizeBarcode(v) {
  if (v == null || v === '') return null
  const s = String(v).replace(/\s+/g, '')
  if (/^0\d{13}$/.test(s)) return s.slice(1)
  return s
}
