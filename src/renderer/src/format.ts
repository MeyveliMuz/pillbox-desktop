import type { Box, Medicine, Tone, Thresholds } from './api'

export const MOVEMENT_LABEL: Record<string, string> = {
  ilac_eklendi: 'İlaç kaydedildi',
  kutu_eklendi: 'Kutu eklendi',
  kutu_acildi: 'Kutu açıldı',
  kullanildi: 'Kullanıldı',
  kutu_bitti: 'Kutu bitti',
  kutu_atildi: 'Kutu atıldı',
  kutu_geri_alindi: 'Kutu dolaba geri alındı',
  kutu_duzeltildi: 'Kutu bilgisi düzeltildi',
  kutu_silindi: 'Kutu kaydı silindi',
  kullanmaya_basladi: 'Kullanmaya başlandı',
  kullanmayi_birakti: 'Kullanım bırakıldı',
  arsivlendi: 'Arşive taşındı',
  arsivden_cikti: 'Arşivden çıkarıldı',
  belge_eklendi: 'Belge eklendi',
  belge_silindi: 'Belge silindi'
}

export const STATE_LABEL: Record<Box['state'], string> = { kapali: 'Kapalı', acik: 'Açık', bitti: 'Bitti', atildi: 'Atıldı' }
export const DOC_LABEL = { KT: 'KT', KUB: 'KÜB', diger: 'Belge' } as const
export const DOC_LONG = { KT: 'Kullanma talimatı', KUB: 'Kısa ürün bilgisi', diger: 'Diğer belge' } as const
export const RX_TYPES = ['Beyaz', 'Kırmızı', 'Yeşil', 'Mor', 'Turuncu']

export const fmtNum = (n: number | null | undefined) =>
  n == null ? '—' : n.toLocaleString('tr-TR', { maximumFractionDigits: 2 })

const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']

/** SQLite yerel saatini ("2026-11-25 14:03:00") "25 Kas 2026, 14:03" biçimine çevirir. */
export function fmtDate(s: string | null | undefined, withTime = true) {
  if (!s) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(s)
  if (!m) return s
  const d = `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`
  return withTime && m[4] ? `${d}, ${m[4]}:${m[5]}` : d
}

/** SKT kutudaki gibi: 08/2027. Ayın son günü değilse tam tarih. */
export function fmtExpiry(iso: string | null | undefined) {
  if (!iso) return '—'
  const y = +iso.slice(0, 4), m = +iso.slice(5, 7), d = +iso.slice(8, 10)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return d === last ? `${iso.slice(5, 7)}/${y}` : `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${y}`
}

export function fmtSize(bytes: number | null | undefined) {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`
}

export function daysText(days: number) {
  if (days === 0) return 'bugün bitiyor'
  if (days === 1) return 'yarın bitiyor'
  return `${days} gün kaldı`
}

/** SKT rozetinin yazısı. */
export function toneLabel(tone: Tone | 'empty', date: string | null, days: number | null, reason: 'skt' | 'acilis' | null) {
  switch (tone) {
    case 'empty': return 'Stok yok'
    case 'none': return 'SKT girilmedi'
    case 'bad': return reason === 'acilis' ? 'Açık kullanım süresi doldu' : 'Süresi geçti'
    case 'ok': return `SKT ${fmtExpiry(date)}`
    default: return daysText(days ?? 0)
  }
}

export function toneClass(tone: Tone | 'empty') {
  return tone === 'empty' || tone === 'none' ? 'muted' : tone
}

/** "2 kutu + 7 tablet açık" */
export function stockText(m: Pick<Medicine, 'closed_boxes' | 'open_boxes' | 'open_remaining' | 'unit'>) {
  const parts: string[] = []
  if (m.closed_boxes) parts.push(`${m.closed_boxes} kutu`)
  if (m.open_boxes) parts.push(m.open_remaining != null ? `${fmtNum(m.open_remaining)} ${m.unit} açık` : `${m.open_boxes} açık kutu`)
  return parts.join(' + ') || 'Stok yok'
}

export function medSubtitle(m: Pick<Medicine, 'active_ingredient' | 'strength' | 'form' | 'name'>) {
  const lower = m.name.toLocaleLowerCase('tr')
  const strength = m.strength && !lower.includes(m.strength.toLocaleLowerCase('tr')) ? m.strength : null
  return [m.active_ingredient, strength, m.form].filter(Boolean).join(' · ')
}

export function lastSegment(path: string | null) {
  if (!path) return ''
  const parts = path.split(' › ')
  return parts.length > 2 ? `… › ${parts.slice(-2).join(' › ')}` : path
}

export function thresholdText(th: Thresholds | undefined) {
  return th ? `${th.skt_uyari_gun} gün` : '90 gün'
}

/** Snippet içindeki \u0002…\u0003 işaretlerini parçalara böler (vurgulu kısım true). */
export function splitSnippet(s: string): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = []
  const re = /\u0002([^\u0003]*)\u0003/g
  let last = 0
  for (const m of s.matchAll(re)) {
    if (m.index! > last) out.push({ text: s.slice(last, m.index), hit: false })
    out.push({ text: m[1], hit: true })
    last = m.index! + m[0].length
  }
  if (last < s.length) out.push({ text: s.slice(last), hit: false })
  return out
}

export function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
