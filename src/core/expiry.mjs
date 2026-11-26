// SKT (son kullanma tarihi) kuralları. Hem core hem arayüz aynı mantığı kullanır.
import { addDays, daysBetween, today } from './text.mjs'

/**
 * Bir kutunun fiilen geçerli olduğu son gün:
 * kutudaki SKT ile "açıldıktan sonra N gün" süresinden hangisi önce gelirse.
 * @param {{ expiry_date?: string|null, opened_at?: string|null, days_after_opening?: number|null, state?: string }} box
 * @returns {{ date: string|null, reason: 'skt'|'acilis'|null }}
 */
export function effectiveExpiry(box) {
  let date = box.expiry_date || null
  let reason = date ? 'skt' : null
  if (box.opened_at && box.days_after_opening) {
    const openEnd = addDays(box.opened_at.slice(0, 10), Number(box.days_after_opening))
    if (!date || openEnd < date) { date = openEnd; reason = 'acilis' }
  }
  return { date, reason }
}

/**
 * Renk tonu: ok (yeşil) | warn (sarı) | soon (turuncu) | bad (kırmızı, geçmiş) | none (SKT girilmemiş)
 * @param {string|null} date
 * @param {{ skt_uyari_gun: number, skt_yakin_gun: number }} th
 */
export function expiryTone(date, th, now = today()) {
  if (!date) return { tone: 'none', days: null }
  const days = daysBetween(date, now)
  const tone = days < 0 ? 'bad' : days <= th.skt_yakin_gun ? 'soon' : days <= th.skt_uyari_gun ? 'warn' : 'ok'
  return { tone, days }
}

export const ACTIVE_STATES = ['kapali', 'acik']

/** Kutuya SKT bilgisi ekler: effective_expiry, expiry_reason, tone, days_left. */
export function decorateBox(box, th, now = today()) {
  const eff = effectiveExpiry(box)
  const t = expiryTone(eff.date, th, now)
  return { ...box, effective_expiry: eff.date, expiry_reason: eff.reason, tone: t.tone, days_left: t.days }
}

const TONE_RANK = { bad: 0, soon: 1, warn: 2, ok: 3, none: 4 }

/** Aktif kutular arasında SKT'si en yakın olanı döndürür (yoksa null). */
export function nearestBox(decoratedBoxes) {
  const active = decoratedBoxes.filter((b) => ACTIVE_STATES.includes(b.state))
  if (!active.length) return null
  return active.slice().sort((a, b) => {
    if (a.effective_expiry && b.effective_expiry) return a.effective_expiry < b.effective_expiry ? -1 : a.effective_expiry > b.effective_expiry ? 1 : 0
    return TONE_RANK[a.tone] - TONE_RANK[b.tone]
  })[0]
}
