// Ecza dolabının tüm iş kuralları burada. Hem Electron ana süreci hem de komut satırı aracı (src/cli) bunu kullanır.
//
// Model:
//   medicines  = ürün (ad, etkin madde, güç, form, kutu boyutu, konum, "kullanıyorum")
//   boxes      = fiziksel kutular; her birinin kendi SKT'si, lotu, seri no'su, açılış tarihi ve kalanı var
//   movements  = geçmiş (kutu eklendi / açıldı / kullanıldı / bitti / atıldı …)
//   documents  = prospektüsler (KT / KÜB), metinleri document_pages + document_fts'de
//
// Uygulama doz önerisi ya da etkileşim analizi yapmaz; sadece kayıt tutar ve prospektüsü gösterir.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MIGRATIONS, DEFAULT_CATEGORIES, DEFAULT_SETTINGS, FORMS, UNITS } from './schema.mjs'
import { dataPaths } from './paths.mjs'
import { fold, parseDate, parseDataMatrix, normalizeBarcode, today } from './text.mjs'
import { decorateBox, nearestBox, ACTIVE_STATES } from './expiry.mjs'

export class CabinetError extends Error {}

const MED_FIELDS = [
  'name', 'active_ingredient', 'strength', 'form', 'pack_size', 'unit', 'barcode', 'manufacturer', 'atc_code',
  'category_id', 'location_id', 'in_use', 'in_use_since', 'in_use_reason',
  'rx_doctor', 'rx_number', 'rx_date', 'rx_type', 'notes'
]
const PHOTO_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif'])
const DOC_KINDS = ['KT', 'KUB', 'diger']
export const STATUS_FILTERS = ['all', 'in_use', 'expiring', 'expired', 'open', 'empty', 'archived']

const nul = (v) => (v === undefined || v === '' ? null : v)
const num = (v, fallback = null) => {
  if (v === undefined || v === null || v === '') return fallback
  const n = Number(String(v).replace(',', '.'))
  if (!Number.isFinite(n)) throw new CabinetError(`Sayı bekleniyordu: ${v}`)
  return n
}
const splitPath = (p) => String(p).split(/\s*(?:\/|›|>|\\)\s*/).map((s) => s.trim()).filter(Boolean)
const bool = (v) => v === true || v === 1 || ['1', 'true', 'evet', 'yes'].includes(String(v).toLowerCase())

function dateField(v, label, opts) {
  if (v == null || v === '') return null
  const d = parseDate(v, opts)
  if (!d) throw new CabinetError(`${label} anlaşılamadı: "${v}" (örnek: 2027-08 ya da 15.08.2027)`)
  return d
}

/** Kullanıcının yazdığı arama metnini FTS5 sorgusuna çevirir. "…" içindekiler tam ifade, diğerleri ön ek araması. */
export function ftsQuery(q) {
  const parts = []
  const s = fold(q)
  for (const m of s.matchAll(/"([^"]+)"|([\p{L}\p{N}]+)/gu)) {
    if (m[1]) {
      const words = m[1].match(/[\p{L}\p{N}]+/gu)
      if (words) parts.push(`"${words.join(' ')}"`)
    } else parts.push(`"${m[2]}"*`)
  }
  return parts.join(' ')
}

export class Cabinet {
  /** @param {{ dataDir?: string }} [opts] */
  constructor(opts = {}) {
    this.paths = dataPaths(opts.dataDir)
    fs.mkdirSync(this.paths.dataDir, { recursive: true })
    fs.mkdirSync(this.paths.attachmentsDir, { recursive: true })
    this.db = new DatabaseSync(this.paths.dbPath)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;')
    this.db.function('fold', { deterministic: true }, (s) => fold(s))
    this._inTx = false
    this._migrate()
  }

  close() { this.db.close() }

  // ---------------------------------------------------------------- altyapı

  _migrate() {
    const current = this.db.prepare('PRAGMA user_version').get().user_version
    for (let v = current; v < MIGRATIONS.length; v++) {
      this.tx(() => {
        this.db.exec(MIGRATIONS[v])
        this.db.exec(`PRAGMA user_version = ${v + 1}`)
        if (v === 0) {
          const ins = this.db.prepare('INSERT INTO categories (parent_id, name, sort) VALUES (NULL, ?, ?)')
          DEFAULT_CATEGORIES.forEach((name, i) => ins.run(name, i))
        }
      })
    }
  }

  /** Fonksiyonu tek bir işlem (transaction) içinde çalıştırır. İç içe çağrılar dıştakine katılır. */
  tx(fn) {
    if (this._inTx) return fn()
    this.db.exec('BEGIN IMMEDIATE')
    this._inTx = true
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    } finally {
      this._inTx = false
    }
  }

  /** Başka bir süreç (ör. komut satırı aracı) veritabanını değiştirince artar. */
  dataVersion() { return this.db.prepare('PRAGMA data_version').get().data_version }

  _get(sql, ...p) { return this.db.prepare(sql).get(...p) }
  _all(sql, ...p) { return this.db.prepare(sql).all(...p) }
  _run(sql, ...p) { return this.db.prepare(sql).run(...p) }

  _move(medicineId, type, { boxId = null, quantity = null, note = null } = {}) {
    this._run('INSERT INTO movements (medicine_id, box_id, type, quantity, note) VALUES (?, ?, ?, ?, ?)', medicineId, boxId, type, quantity, nul(note))
  }

  _touch(medicineId) {
    this._run(`UPDATE medicines SET updated_at = datetime('now','localtime') WHERE id = ?`, medicineId)
  }

  // ---------------------------------------------------------------- ayarlar

  getSettings() {
    const out = { ...DEFAULT_SETTINGS }
    for (const r of this._all('SELECT key, value FROM settings')) {
      try { out[r.key] = JSON.parse(r.value) } catch { /* bozuk değer: varsayılan kalır */ }
    }
    return out
  }

  setSettings(patch) {
    const next = { ...this.getSettings(), ...patch }
    const uyari = num(next.skt_uyari_gun), yakin = num(next.skt_yakin_gun)
    if (!(yakin >= 1) || !(uyari > yakin) || uyari > 730) throw new CabinetError('Eşikler: 1 ≤ yakın < uyarı ≤ 730 gün olmalı')
    return this.tx(() => {
      for (const [k, v] of Object.entries({ skt_uyari_gun: Math.round(uyari), skt_yakin_gun: Math.round(yakin) })) {
        this._run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, JSON.stringify(v))
      }
      return this.getSettings()
    })
  }

  vocab() { return { forms: FORMS, units: UNITS } }

  // ---------------------------------------------------------------- ağaçlar (kategori + konum)

  _tree(table) {
    const rows = this._all(`SELECT * FROM ${table}`)
    const col = table === 'categories' ? 'category_id' : 'location_id'
    const counts = new Map(this._all(`SELECT ${col} AS id, COUNT(*) AS c FROM medicines WHERE archived_at IS NULL GROUP BY 1`).map((r) => [r.id, r.c]))
    const byParent = new Map()
    for (const r of rows) {
      const k = r.parent_id ?? 0
      if (!byParent.has(k)) byParent.set(k, [])
      byParent.get(k).push(r)
    }
    const out = []
    const walk = (parentId, depth, prefix) => {
      const kids = (byParent.get(parentId) || []).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, 'tr'))
      let total = 0
      for (const r of kids) {
        const node = { ...r, depth, path: prefix ? `${prefix} › ${r.name}` : r.name, item_count: counts.get(r.id) || 0 }
        out.push(node)
        node.total_count = node.item_count + walk(r.id, depth + 1, node.path)
        node.child_count = (byParent.get(r.id) || []).length
        total += node.total_count
      }
      return total
    }
    walk(0, 0, '')
    return out
  }

  getCategories() { return this._tree('categories') }
  getLocations() { return this._tree('locations') }

  _descendants(table, id) {
    return this._all(`WITH RECURSIVE t(id) AS (SELECT ? UNION ALL SELECT c.id FROM ${table} c JOIN t ON c.parent_id = t.id) SELECT id FROM t`, id).map((r) => r.id)
  }

  /** "Banyo dolabı / Üst raf" gibi bir yolu bulur, eksik halkaları oluşturur. */
  _ensurePath(table, pathStr) {
    const parts = splitPath(pathStr)
    if (!parts.length) return null
    let parentId = null
    for (const name of parts) {
      const found = this._get(`SELECT id FROM ${table} WHERE parent_id IS ? AND fold(name) = fold(?)`, parentId, name)
      parentId = found ? found.id : Number(this._run(`INSERT INTO ${table} (parent_id, name) VALUES (?, ?)`, parentId, name).lastInsertRowid)
    }
    return parentId
  }

  _resolveNode(table, ref) {
    if (ref == null || ref === '') return null
    if (typeof ref === 'number' || /^\d+$/.test(String(ref))) {
      const id = Number(ref)
      if (!this._get(`SELECT 1 FROM ${table} WHERE id = ?`, id)) throw new CabinetError(`${table === 'categories' ? 'Kategori' : 'Konum'} bulunamadı: ${id}`)
      return id
    }
    return this._ensurePath(table, ref)
  }

  _checkNodeName(table, parentId, name, exceptId = null) {
    if (!name || !String(name).trim()) throw new CabinetError('Ad boş olamaz')
    const dup = this._get(`SELECT id FROM ${table} WHERE parent_id IS ? AND fold(name) = fold(?) AND id IS NOT ?`, parentId ?? null, name, exceptId)
    if (dup) throw new CabinetError(`Aynı yerde "${name}" adında bir kayıt zaten var`)
  }

  _createNode(table, { name, parent_id = null }) {
    return this.tx(() => {
      this._checkNodeName(table, parent_id, name)
      const id = Number(this._run(`INSERT INTO ${table} (parent_id, name) VALUES (?, ?)`, nul(parent_id), name.trim()).lastInsertRowid)
      return this._get(`SELECT * FROM ${table} WHERE id = ?`, id)
    })
  }

  _updateNode(table, id, { name, parent_id }) {
    return this.tx(() => {
      const cur = this._get(`SELECT * FROM ${table} WHERE id = ?`, id)
      if (!cur) throw new CabinetError('Kayıt bulunamadı')
      const next = { name: name ?? cur.name, parent_id: parent_id === undefined ? cur.parent_id : nul(parent_id) }
      if (next.parent_id != null && this._descendants(table, id).includes(Number(next.parent_id))) throw new CabinetError('Bir kayıt kendi altına taşınamaz')
      this._checkNodeName(table, next.parent_id, next.name, id)
      this._run(`UPDATE ${table} SET name = ?, parent_id = ? WHERE id = ?`, next.name.trim(), next.parent_id, id)
      return this._get(`SELECT * FROM ${table} WHERE id = ?`, id)
    })
  }

  _deleteNode(table, id) {
    return this.tx(() => {
      const cur = this._get(`SELECT * FROM ${table} WHERE id = ?`, id)
      if (!cur) throw new CabinetError('Kayıt bulunamadı')
      if (this._get(`SELECT 1 FROM ${table} WHERE parent_id = ?`, id)) throw new CabinetError('Önce alttaki kayıtları silin ya da taşıyın')
      const col = table === 'categories' ? 'category_id' : 'location_id'
      this._run(`UPDATE medicines SET ${col} = ? WHERE ${col} = ?`, cur.parent_id, id)
      this._run(`DELETE FROM ${table} WHERE id = ?`, id)
      return true
    })
  }

  createCategory(d) { return this._createNode('categories', d) }
  updateCategory(id, d) { return this._updateNode('categories', id, d) }
  deleteCategory(id) { return this._deleteNode('categories', id) }
  createLocation(d) { return this._createNode('locations', d) }
  updateLocation(id, d) { return this._updateNode('locations', id, d) }
  deleteLocation(id) { return this._deleteNode('locations', id) }

  // ---------------------------------------------------------------- ilaçlar

  _decorate(rows) {
    if (!rows.length) return rows
    const th = this.getSettings()
    const now = today()
    const ids = rows.map((r) => r.id)
    const ph = ids.map(() => '?').join(',')
    const boxes = this._all(`SELECT * FROM boxes WHERE medicine_id IN (${ph}) AND state IN ('kapali','acik')`, ...ids)
    const docs = new Map(this._all(`SELECT medicine_id, COUNT(*) AS c, SUM(kind = 'KT') AS kt FROM documents WHERE medicine_id IN (${ph}) GROUP BY medicine_id`, ...ids).map((r) => [r.medicine_id, r]))
    const photos = this._all(`SELECT id, medicine_id, file_name FROM attachments WHERE kind = 'photo' AND medicine_id IN (${ph}) ORDER BY id`, ...ids)
    const cats = new Map(this.getCategories().map((c) => [c.id, c.path]))
    const locs = new Map(this.getLocations().map((l) => [l.id, l.path]))
    return rows.map((r) => {
      const mine = boxes.filter((b) => b.medicine_id === r.id).map((b) => decorateBox(b, th, now))
      const near = nearestBox(mine)
      const open = mine.filter((b) => b.state === 'acik')
      const myPhotos = photos.filter((p) => p.medicine_id === r.id)
      const cover = myPhotos.find((p) => p.id === r.cover_attachment_id) || myPhotos[0] || null
      const d = docs.get(r.id)
      return {
        ...r,
        in_use: !!r.in_use,
        category_path: r.category_id ? cats.get(r.category_id) ?? null : null,
        location_path: r.location_id ? locs.get(r.location_id) ?? null : null,
        closed_boxes: mine.filter((b) => b.state === 'kapali').length,
        open_boxes: open.length,
        open_remaining: open.some((b) => b.remaining != null) ? open.reduce((s, b) => s + (b.remaining ?? 0), 0) : null,
        expired_boxes: mine.filter((b) => b.tone === 'bad').length,
        nearest_expiry: near ? near.effective_expiry : null,
        nearest_reason: near ? near.expiry_reason : null,
        nearest_tone: near ? near.tone : 'empty',
        nearest_days: near ? near.days_left : null,
        doc_count: d ? d.c : 0,
        has_kt: !!(d && d.kt),
        cover_file: cover ? cover.file_name : null
      }
    })
  }

  _statusMatch(m, status) {
    switch (status) {
      case 'in_use': return m.in_use
      case 'expiring': return m.nearest_tone === 'soon' || m.nearest_tone === 'warn'
      case 'expired': return m.expired_boxes > 0
      case 'open': return m.open_boxes > 0
      case 'empty': return m.closed_boxes + m.open_boxes === 0
      default: return true
    }
  }

  /**
   * @param {{ search?: string, status?: string, locationId?: number, categoryId?: number,
   *           sort?: 'name'|'expiry'|'updated'|'created' }} [f]
   */
  listMedicines(f = {}) {
    const status = f.status || 'all'
    if (!STATUS_FILTERS.includes(status)) throw new CabinetError(`Bilinmeyen filtre: ${status}`)
    const where = [status === 'archived' ? 'm.archived_at IS NOT NULL' : 'm.archived_at IS NULL']
    const params = []
    if (f.locationId) {
      const ids = this._descendants('locations', Number(f.locationId))
      where.push(`m.location_id IN (${ids.map(() => '?').join(',')})`); params.push(...ids)
    }
    if (f.categoryId) {
      const ids = this._descendants('categories', Number(f.categoryId))
      where.push(`m.category_id IN (${ids.map(() => '?').join(',')})`); params.push(...ids)
    }
    if (f.search && f.search.trim()) {
      const hay = `fold(m.name || ' ' || coalesce(m.active_ingredient,'') || ' ' || coalesce(m.strength,'') || ' ' ||
        coalesce(m.form,'') || ' ' || coalesce(m.manufacturer,'') || ' ' || coalesce(m.barcode,'') || ' ' ||
        coalesce(m.atc_code,'') || ' ' || coalesce(m.notes,'') || ' ' || coalesce(m.in_use_reason,'') || ' ' ||
        coalesce((SELECT name FROM categories WHERE id = m.category_id),'') || ' ' ||
        coalesce((SELECT group_concat(coalesce(lot_no,'') || ' ' || coalesce(serial_no,''), ' ') FROM boxes WHERE medicine_id = m.id),''))`
      for (const token of fold(f.search).split(/\s+/).filter(Boolean)) {
        where.push(`${hay} LIKE ? ESCAPE '\\'`)
        params.push(`%${token.replace(/[\\%_]/g, (c) => '\\' + c)}%`)
      }
    }
    const rows = this._all(`SELECT m.* FROM medicines m WHERE ${where.join(' AND ')} ORDER BY fold(m.name), m.id`, ...params)
    let items = this._decorate(rows)
    if (status !== 'archived') items = items.filter((m) => this._statusMatch(m, status))
    const sort = f.sort || 'name'
    if (sort === 'expiry') {
      items.sort((a, b) => (a.nearest_expiry ?? '9999') < (b.nearest_expiry ?? '9999') ? -1 : (a.nearest_expiry ?? '9999') > (b.nearest_expiry ?? '9999') ? 1 : 0)
    } else if (sort === 'updated') items.sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))
    else if (sort === 'created') items.sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    return { total: items.length, items }
  }

  getMedicine(id) {
    const row = this._get('SELECT * FROM medicines WHERE id = ?', Number(id))
    if (!row) throw new CabinetError(`İlaç bulunamadı: ${id}`)
    const [m] = this._decorate([row])
    const th = this.getSettings()
    const now = today()
    m.boxes = this._all(
      `SELECT * FROM boxes WHERE medicine_id = ?
        ORDER BY CASE state WHEN 'acik' THEN 0 WHEN 'kapali' THEN 1 ELSE 2 END, coalesce(expiry_date,'9999'), id`, m.id
    ).map((b) => decorateBox(b, th, now))
    m.movements = this._all('SELECT * FROM movements WHERE medicine_id = ? ORDER BY id DESC LIMIT 300', m.id)
    m.attachments = this._all('SELECT * FROM attachments WHERE medicine_id = ? ORDER BY kind, id', m.id)
    m.documents = this._all(
      `SELECT d.*, (SELECT COUNT(*) FROM document_pages p WHERE p.document_id = d.id) AS indexed_pages
         FROM documents d WHERE d.medicine_id = ? ORDER BY CASE d.kind WHEN 'KT' THEN 0 WHEN 'KUB' THEN 1 ELSE 2 END, d.id`, m.id
    )
    return m
  }

  _cleanMedicine(data, { partial }) {
    const out = {}
    for (const k of MED_FIELDS) {
      if (!(k in data)) continue
      let v = data[k]
      if (k === 'pack_size') v = num(v)
      else if (k === 'category_id' || k === 'location_id') v = v == null || v === '' ? null : Number(v)
      else if (k === 'in_use') v = bool(v) ? 1 : 0
      else if (k === 'barcode') v = normalizeBarcode(v)
      else if (k === 'rx_date') v = dateField(v, 'Reçete tarihi', { endOfMonth: false })
      else if (k === 'in_use_since') v = dateField(v, 'Başlangıç tarihi', { endOfMonth: false })
      else if (typeof v === 'string') v = v.trim()
      out[k] = nul(v)
    }
    if (out.pack_size != null && !(out.pack_size > 0)) throw new CabinetError('Kutu içeriği sıfırdan büyük olmalı')
    if (!partial) {
      if (!out.name) throw new CabinetError('İlaç adı zorunlu')
      out.unit = out.unit || 'tablet'
      out.in_use = out.in_use ?? 0
    } else {
      if ('name' in out && !out.name) throw new CabinetError('İlaç adı boş olamaz')
      if ('unit' in out && !out.unit) out.unit = 'tablet'
      if ('in_use' in out && out.in_use == null) out.in_use = 0
    }
    if (out.in_use === 0 && !partial) { out.in_use_since = null; out.in_use_reason = null }
    return out
  }

  createMedicine(data, { note } = {}) {
    return this.tx(() => {
      const clean = this._cleanMedicine(data, { partial: false })
      if (data.category && clean.category_id == null) clean.category_id = this._resolveNode('categories', data.category)
      if (data.location && clean.location_id == null) clean.location_id = this._resolveNode('locations', data.location)
      if (clean.in_use && !clean.in_use_since && data.in_use_since === undefined) clean.in_use_since = today()
      const cols = Object.keys(clean)
      const id = Number(this._run(`INSERT INTO medicines (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => clean[c])).lastInsertRowid)
      this._move(id, 'ilac_eklendi', { note })
      if (clean.in_use) this._move(id, 'kullanmaya_basladi', { note: clean.in_use_reason })
      return this.getMedicine(id)
    })
  }

  updateMedicine(id, patch) {
    return this.tx(() => {
      const cur = this._get('SELECT * FROM medicines WHERE id = ?', Number(id))
      if (!cur) throw new CabinetError(`İlaç bulunamadı: ${id}`)
      const clean = this._cleanMedicine(patch, { partial: true })
      if (patch.category !== undefined && !('category_id' in clean)) clean.category_id = this._resolveNode('categories', patch.category)
      if (patch.location !== undefined && !('location_id' in clean)) clean.location_id = this._resolveNode('locations', patch.location)
      if ('in_use' in clean && clean.in_use !== cur.in_use) {
        if (clean.in_use) {
          if (!('in_use_since' in clean) || !clean.in_use_since) clean.in_use_since = cur.in_use_since || today()
          this._move(cur.id, 'kullanmaya_basladi', { note: clean.in_use_reason ?? cur.in_use_reason })
        } else {
          this._move(cur.id, 'kullanmayi_birakti')
        }
      }
      const cols = Object.keys(clean)
      if (cols.length) {
        this._run(`UPDATE medicines SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now','localtime') WHERE id = ?`, ...cols.map((c) => clean[c]), cur.id)
      }
      return this.getMedicine(cur.id)
    })
  }

  /** "Kullanıyorum" işaretini açar/kapatır. */
  setInUse(id, inUse, { since, reason } = {}) {
    const patch = { in_use: !!inUse }
    if (inUse) {
      if (since !== undefined) patch.in_use_since = since
      if (reason !== undefined) patch.in_use_reason = reason
    }
    return this.updateMedicine(id, patch)
  }

  archiveMedicine(id, { note } = {}) {
    return this.tx(() => {
      const cur = this._get('SELECT * FROM medicines WHERE id = ?', Number(id))
      if (!cur) throw new CabinetError(`İlaç bulunamadı: ${id}`)
      if (cur.archived_at) return this.getMedicine(cur.id)
      this._run(`UPDATE medicines SET archived_at = datetime('now','localtime'), in_use = 0, updated_at = datetime('now','localtime') WHERE id = ?`, cur.id)
      if (cur.in_use) this._move(cur.id, 'kullanmayi_birakti')
      this._move(cur.id, 'arsivlendi', { note })
      return this.getMedicine(cur.id)
    })
  }

  unarchiveMedicine(id) {
    return this.tx(() => {
      const cur = this._get('SELECT * FROM medicines WHERE id = ?', Number(id))
      if (!cur) throw new CabinetError(`İlaç bulunamadı: ${id}`)
      if (!cur.archived_at) return this.getMedicine(cur.id)
      this._run(`UPDATE medicines SET archived_at = NULL, updated_at = datetime('now','localtime') WHERE id = ?`, cur.id)
      this._move(cur.id, 'arsivden_cikti')
      return this.getMedicine(cur.id)
    })
  }

  deleteMedicine(id) {
    return this.tx(() => {
      const cur = this._get('SELECT * FROM medicines WHERE id = ?', Number(id))
      if (!cur) throw new CabinetError(`İlaç bulunamadı: ${id}`)
      const pageIds = this._all('SELECT p.id, p.text FROM document_pages p JOIN documents d ON d.id = p.document_id WHERE d.medicine_id = ?', cur.id)
      for (const p of pageIds) this._unindexPage(p)
      this._run('DELETE FROM medicines WHERE id = ?', cur.id)
      fs.rmSync(path.join(this.paths.attachmentsDir, String(cur.id)), { recursive: true, force: true })
      return true
    })
  }

  // ---------------------------------------------------------------- kutular

  _box(boxId) {
    const b = this._get('SELECT * FROM boxes WHERE id = ?', Number(boxId))
    if (!b) throw new CabinetError(`Kutu bulunamadı: ${boxId}`)
    return b
  }

  /**
   * Bir ilaca kutu ekler.
   * @param {number} medicineId
   * @param {{ count?: number, expiry?: string, lot?: string, serial?: string, datamatrix?: string,
   *           opened_at?: string, remaining?: number, days_after_opening?: number, note?: string }} spec
   * @returns {{ added: number[], skipped: { serial: string, reason: string }[] }}
   */
  addBoxes(medicineId, spec = {}, { note } = {}) {
    return this.tx(() => {
      const med = this._get('SELECT * FROM medicines WHERE id = ?', Number(medicineId))
      if (!med) throw new CabinetError(`İlaç bulunamadı: ${medicineId}`)
      const dm = spec.datamatrix ? parseDataMatrix(spec.datamatrix) : null
      if (spec.datamatrix && !dm.gtin && !dm.expiry && !dm.serial) throw new CabinetError(`Karekod çözülemedi: ${spec.datamatrix}`)
      if (dm?.barcode && med.barcode && dm.barcode !== med.barcode) {
        throw new CabinetError(`Karekoddaki barkod (${dm.barcode}) bu ilacın barkoduyla (${med.barcode}) uyuşmuyor`)
      }
      if (dm?.barcode && !med.barcode) this._run('UPDATE medicines SET barcode = ? WHERE id = ?', dm.barcode, med.id)
      const expiry = dateField(spec.expiry ?? spec.skt, 'SKT') ?? dm?.expiry ?? null
      const lot = nul(spec.lot ?? spec.lot_no) ?? dm?.lot ?? null
      const serial = nul(spec.serial ?? spec.serial_no) ?? dm?.serial ?? null
      const count = Math.round(num(spec.count ?? spec.adet, 1))
      if (!(count >= 1 && count <= 200)) throw new CabinetError('Kutu adedi 1 ile 200 arasında olmalı')
      if (serial && count > 1) throw new CabinetError('Seri numarası verilen kutu tek tek eklenmeli (adet 1)')
      const openedAt = dateField(spec.opened_at, 'Açılış tarihi', { endOfMonth: false })
      const remaining = num(spec.remaining)
      const dao = num(spec.days_after_opening)
      if (dao != null && !(dao >= 1)) throw new CabinetError('Açıldıktan sonraki kullanım süresi en az 1 gün olmalı')
      if (remaining != null && remaining < 0) throw new CabinetError('Kalan miktar negatif olamaz')
      const out = { added: [], skipped: [] }
      if (serial && this._get('SELECT id FROM boxes WHERE medicine_id = ? AND serial_no = ?', med.id, serial)) {
        out.skipped.push({ serial, reason: 'Bu seri numaralı kutu zaten kayıtlı' })
        return out
      }
      for (let i = 0; i < count; i++) {
        const state = openedAt || remaining != null ? 'acik' : 'kapali'
        const rem = state === 'acik' ? remaining ?? med.pack_size ?? null : null
        const id = Number(this._run(
          `INSERT INTO boxes (medicine_id, lot_no, serial_no, expiry_date, state, opened_at, remaining, days_after_opening, note)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          // Açılış tarihi bilinmiyorsa (ör. "kutuda 7 tablet kaldı") boş kalır; uydurulmaz
          med.id, lot, serial, expiry, state, state === 'acik' ? openedAt : null, rem, dao, nul(spec.note)
        ).lastInsertRowid)
        out.added.push(id)
      }
      this._move(med.id, 'kutu_eklendi', { boxId: out.added.length === 1 ? out.added[0] : null, quantity: out.added.length, note: note ?? spec.note })
      if (med.archived_at) {
        this._run('UPDATE medicines SET archived_at = NULL WHERE id = ?', med.id)
        this._move(med.id, 'arsivden_cikti', { note: 'Yeni kutu eklendi' })
      }
      this._touch(med.id)
      return out
    })
  }

  /** Kutunun SKT, lot, seri no, kalan, açılış bilgilerini düzeltir. */
  updateBox(boxId, patch) {
    return this.tx(() => {
      const b = this._box(boxId)
      const set = {}
      if ('expiry' in patch || 'expiry_date' in patch) set.expiry_date = dateField(patch.expiry ?? patch.expiry_date, 'SKT')
      if ('lot' in patch || 'lot_no' in patch) set.lot_no = nul(patch.lot ?? patch.lot_no)
      if ('serial' in patch || 'serial_no' in patch) set.serial_no = nul(patch.serial ?? patch.serial_no)
      if ('opened_at' in patch) set.opened_at = dateField(patch.opened_at, 'Açılış tarihi', { endOfMonth: false })
      if ('remaining' in patch) { set.remaining = num(patch.remaining); if (set.remaining != null && set.remaining < 0) throw new CabinetError('Kalan miktar negatif olamaz') }
      if ('days_after_opening' in patch) { set.days_after_opening = num(patch.days_after_opening); if (set.days_after_opening != null && !(set.days_after_opening >= 1)) throw new CabinetError('Açıldıktan sonraki süre en az 1 gün olmalı') }
      if ('note' in patch) set.note = nul(patch.note)
      // Açılış tarihi girilirse kapalı kutu açık sayılır; silinirse açık kutu kapalıya döner
      if ('opened_at' in set || 'remaining' in set) {
        const opened = 'opened_at' in set ? set.opened_at : b.opened_at
        const rem = 'remaining' in set ? set.remaining : b.remaining
        const isOpen = !!opened || rem != null
        if (isOpen && b.state === 'kapali') set.state = 'acik'
        if (!isOpen && b.state === 'acik') set.state = 'kapali'
      }
      if (set.serial_no && this._get('SELECT id FROM boxes WHERE medicine_id = ? AND serial_no = ? AND id != ?', b.medicine_id, set.serial_no, b.id)) {
        throw new CabinetError('Bu seri numaralı başka bir kutu zaten kayıtlı')
      }
      const cols = Object.keys(set)
      if (cols.length) {
        this._run(`UPDATE boxes SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...cols.map((c) => set[c]), b.id)
        this._move(b.medicine_id, 'kutu_duzeltildi', { boxId: b.id })
        this._touch(b.medicine_id)
      }
      return this.getMedicine(b.medicine_id)
    })
  }

  /** Kutuyu açar. Kalan verilmezse ilacın kutu içeriği (ör. 20 tablet) alınır. */
  openBox(boxId, { opened_at, remaining, days_after_opening } = {}) {
    return this.tx(() => {
      const b = this._box(boxId)
      if (b.state !== 'kapali') throw new CabinetError('Sadece kapalı bir kutu açılabilir')
      const med = this._get('SELECT pack_size FROM medicines WHERE id = ?', b.medicine_id)
      const at = dateField(opened_at, 'Açılış tarihi', { endOfMonth: false }) || today()
      const rem = num(remaining, med.pack_size ?? null)
      const dao = num(days_after_opening, b.days_after_opening)
      if (dao != null && !(dao >= 1)) throw new CabinetError('Açıldıktan sonraki süre en az 1 gün olmalı')
      this._run(`UPDATE boxes SET state = 'acik', opened_at = ?, remaining = ?, days_after_opening = ? WHERE id = ?`, at, rem, dao, b.id)
      this._move(b.medicine_id, 'kutu_acildi', { boxId: b.id })
      this._touch(b.medicine_id)
      return this.getMedicine(b.medicine_id)
    })
  }

  /** Açık kutudan miktar düşer (ör. 1 tablet). Kalan sıfıra inerse kutu "bitti" olur. */
  useFromBox(boxId, amount = 1, { note } = {}) {
    return this.tx(() => {
      let b = this._box(boxId)
      if (b.state === 'kapali') { this.openBox(b.id); b = this._box(boxId) }
      if (b.state !== 'acik') throw new CabinetError('Bu kutu artık dolapta değil')
      const a = num(amount, 1)
      if (!(a > 0)) throw new CabinetError('Miktar sıfırdan büyük olmalı')
      if (b.remaining == null) throw new CabinetError('Bu kutunun kalan miktarı bilinmiyor; önce kalanı girin')
      if (a > b.remaining) throw new CabinetError(`Kutuda ${b.remaining} kaldı, ${a} düşülemez`)
      const left = Math.round((b.remaining - a) * 1000) / 1000
      this._run('UPDATE boxes SET remaining = ? WHERE id = ?', left, b.id)
      this._move(b.medicine_id, 'kullanildi', { boxId: b.id, quantity: a, note })
      if (left === 0) {
        this._run(`UPDATE boxes SET state = 'bitti', closed_at = datetime('now','localtime') WHERE id = ?`, b.id)
        this._move(b.medicine_id, 'kutu_bitti', { boxId: b.id })
      }
      this._touch(b.medicine_id)
      return this.getMedicine(b.medicine_id)
    })
  }

  /** Kutu kullanılıp bitti. */
  finishBox(boxId, { note } = {}) { return this._closeBox(boxId, 'bitti', 'kutu_bitti', note) }

  /** Kutu atıldı (SKT geçti, bozuldu…). Kayıt silinmez, geçmişte kalır. */
  discardBox(boxId, { note } = {}) { return this._closeBox(boxId, 'atildi', 'kutu_atildi', note) }

  _closeBox(boxId, state, type, note) {
    return this.tx(() => {
      const b = this._box(boxId)
      if (!ACTIVE_STATES.includes(b.state)) throw new CabinetError('Bu kutu zaten dolapta değil')
      this._run(`UPDATE boxes SET state = ?, closed_at = datetime('now','localtime') WHERE id = ?`, state, b.id)
      this._move(b.medicine_id, type, { boxId: b.id, note })
      this._touch(b.medicine_id)
      return this.getMedicine(b.medicine_id)
    })
  }

  /** Bitti / atıldı işaretini geri alır (yanlışlıkla basıldıysa). */
  restoreBox(boxId) {
    return this.tx(() => {
      const b = this._box(boxId)
      if (ACTIVE_STATES.includes(b.state)) return this.getMedicine(b.medicine_id)
      const state = b.opened_at || b.remaining != null ? 'acik' : 'kapali'
      const rem = state === 'acik' && b.remaining === 0 ? null : b.remaining
      this._run('UPDATE boxes SET state = ?, closed_at = NULL, remaining = ? WHERE id = ?', state, rem, b.id)
      this._move(b.medicine_id, 'kutu_geri_alindi', { boxId: b.id })
      this._touch(b.medicine_id)
      return this.getMedicine(b.medicine_id)
    })
  }

  deleteBox(boxId) {
    return this.tx(() => {
      const b = this._box(boxId)
      this._run('DELETE FROM boxes WHERE id = ?', b.id)
      this._move(b.medicine_id, 'kutu_silindi', { note: [b.lot_no && `Lot ${b.lot_no}`, b.expiry_date && `SKT ${b.expiry_date}`].filter(Boolean).join(' · ') || null })
      this._touch(b.medicine_id)
      return this.getMedicine(b.medicine_id)
    })
  }

  /**
   * SKT takvimi: dolaptaki kutular, fiili SKT'ye göre sıralı.
   * @param {{ days?: number, includeOk?: boolean }} [o] days: bugünden itibaren kaç gün (varsayılan: uyarı eşiği)
   */
  expiryList({ days, includeOk = false } = {}) {
    const th = this.getSettings()
    const now = today()
    const limit = num(days, th.skt_uyari_gun)
    const rows = this._all(
      `SELECT b.*, m.name AS medicine_name, m.strength, m.form, m.unit, m.pack_size, m.location_id, m.in_use
         FROM boxes b JOIN medicines m ON m.id = b.medicine_id
        WHERE b.state IN ('kapali','acik') AND m.archived_at IS NULL`
    )
    const locs = new Map(this.getLocations().map((l) => [l.id, l.path]))
    const items = rows
      .map((b) => ({ ...decorateBox(b, th, now), location_path: b.location_id ? locs.get(b.location_id) ?? null : null, in_use: !!b.in_use }))
      .filter((b) => includeOk || (b.days_left != null && b.days_left <= limit))
      .sort((a, b) => (a.effective_expiry ?? '9999') < (b.effective_expiry ?? '9999') ? -1 : (a.effective_expiry ?? '9999') > (b.effective_expiry ?? '9999') ? 1 : a.id - b.id)
    return { days: limit, thresholds: th, today: now, items }
  }

  // ---------------------------------------------------------------- ekler (fotoğraf, dosya)

  attachmentAbsPath(fileName) {
    const root = path.resolve(this.paths.attachmentsDir)
    const abs = path.resolve(root, fileName)
    if (!abs.startsWith(root + path.sep)) throw new CabinetError('Geçersiz dosya yolu')
    return abs
  }

  _storeFile(medicineId, sourcePath) {
    if (!fs.existsSync(sourcePath)) throw new CabinetError(`Dosya bulunamadı: ${sourcePath}`)
    const original = path.basename(sourcePath)
    const safe = original.normalize('NFKD').replace(/[^\w.\-]+/g, '_').slice(-80)
    const rel = path.posix.join(String(medicineId), `${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${safe}`)
    const dest = this.attachmentAbsPath(rel)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(sourcePath, dest)
    return { rel, original, size: fs.statSync(dest).size }
  }

  addAttachment(medicineId, sourcePath, { kind } = {}) {
    const med = this._get('SELECT id, cover_attachment_id FROM medicines WHERE id = ?', Number(medicineId))
    if (!med) throw new CabinetError(`İlaç bulunamadı: ${medicineId}`)
    const k = kind || (PHOTO_EXT.has(path.extname(sourcePath).toLowerCase()) ? 'photo' : 'file')
    const f = this._storeFile(med.id, sourcePath)
    return this.tx(() => {
      const id = Number(this._run('INSERT INTO attachments (medicine_id, kind, file_name, original_name, size) VALUES (?, ?, ?, ?, ?)', med.id, k, f.rel, f.original, f.size).lastInsertRowid)
      if (k === 'photo' && !med.cover_attachment_id) this._run('UPDATE medicines SET cover_attachment_id = ? WHERE id = ?', id, med.id)
      this._touch(med.id)
      return this._get('SELECT * FROM attachments WHERE id = ?', id)
    })
  }

  removeAttachment(attId) {
    return this.tx(() => {
      const att = this._get('SELECT * FROM attachments WHERE id = ?', Number(attId))
      if (!att) throw new CabinetError('Ek bulunamadı')
      this._run('DELETE FROM attachments WHERE id = ?', att.id)
      const med = this._get('SELECT cover_attachment_id FROM medicines WHERE id = ?', att.medicine_id)
      if (med && med.cover_attachment_id === att.id) {
        const next = this._get(`SELECT id FROM attachments WHERE medicine_id = ? AND kind = 'photo' ORDER BY id LIMIT 1`, att.medicine_id)
        this._run('UPDATE medicines SET cover_attachment_id = ? WHERE id = ?', next ? next.id : null, att.medicine_id)
      }
      fs.rmSync(this.attachmentAbsPath(att.file_name), { force: true })
      return true
    })
  }

  setCover(medicineId, attId) {
    this._run('UPDATE medicines SET cover_attachment_id = ? WHERE id = ?', Number(attId), Number(medicineId))
    return this.getMedicine(medicineId)
  }

  // ---------------------------------------------------------------- prospektüsler

  /**
   * Prospektüs PDF'ini ilaca ekler. Metin çıkarma ayrı adımdır (setDocumentText).
   * @param {{ kind?: 'KT'|'KUB'|'diger', source?: 'elle'|'titck', source_url?: string, source_title?: string, approved_date?: string }} [meta]
   */
  addDocument(medicineId, sourcePath, meta = {}) {
    const med = this._get('SELECT id FROM medicines WHERE id = ?', Number(medicineId))
    if (!med) throw new CabinetError(`İlaç bulunamadı: ${medicineId}`)
    const kind = this._docKind(meta.kind, sourcePath)
    const f = this._storeFile(med.id, sourcePath)
    return this.tx(() => {
      const id = Number(this._run(
        `INSERT INTO documents (medicine_id, kind, file_name, original_name, size, source, source_url, source_title, approved_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        med.id, kind, f.rel, f.original, f.size, meta.source === 'titck' ? 'titck' : 'elle', nul(meta.source_url), nul(meta.source_title),
        dateField(meta.approved_date, 'Onay tarihi', { endOfMonth: false })
      ).lastInsertRowid)
      this._move(med.id, 'belge_eklendi', { note: `${kind === 'KUB' ? 'KÜB' : kind === 'KT' ? 'KT' : 'Belge'} · ${f.original}` })
      this._touch(med.id)
      return this._get('SELECT * FROM documents WHERE id = ?', id)
    })
  }

  _docKind(kind, fileName = '') {
    if (kind) {
      const k = fold(kind).toUpperCase().replace('KÜB', 'KUB')
      if (DOC_KINDS.includes(k)) return k
      if (k === 'DIGER') return 'diger'
      throw new CabinetError(`Belge türü KT, KUB ya da diger olmalı: ${kind}`)
    }
    const n = fold(path.basename(fileName))
    if (/(^|[^a-z])kub([^a-z]|$)|kisa urun/.test(n)) return 'KUB'
    if (/(^|[^a-z])kt([^a-z]|$)|kullanma talimat/.test(n)) return 'KT'
    return 'diger'
  }

  updateDocument(docId, { kind }) {
    return this.tx(() => {
      const d = this._get('SELECT * FROM documents WHERE id = ?', Number(docId))
      if (!d) throw new CabinetError('Belge bulunamadı')
      if (kind) this._run('UPDATE documents SET kind = ? WHERE id = ?', this._docKind(kind), d.id)
      return this._get('SELECT * FROM documents WHERE id = ?', d.id)
    })
  }

  removeDocument(docId) {
    return this.tx(() => {
      const d = this._get('SELECT * FROM documents WHERE id = ?', Number(docId))
      if (!d) throw new CabinetError('Belge bulunamadı')
      for (const p of this._all('SELECT id, text FROM document_pages WHERE document_id = ?', d.id)) this._unindexPage(p)
      this._run('DELETE FROM documents WHERE id = ?', d.id)
      this._move(d.medicine_id, 'belge_silindi', { note: d.original_name })
      fs.rmSync(this.attachmentAbsPath(d.file_name), { force: true })
      return true
    })
  }

  _unindexPage(p) {
    this._run(`INSERT INTO document_fts (document_fts, rowid, text) VALUES ('delete', ?, ?)`, p.id, fold(p.text))
    this._run('DELETE FROM document_pages WHERE id = ?', p.id)
  }

  /**
   * Belgenin metnini sayfa sayfa arama dizinine yazar (öncekini siler).
   * @param {string[]} pages her eleman bir sayfanın metni
   */
  setDocumentText(docId, pages, { status } = {}) {
    return this.tx(() => {
      const d = this._get('SELECT * FROM documents WHERE id = ?', Number(docId))
      if (!d) throw new CabinetError('Belge bulunamadı')
      for (const p of this._all('SELECT id, text FROM document_pages WHERE document_id = ?', d.id)) this._unindexPage(p)
      const list = Array.isArray(pages) ? pages : []
      let chars = 0
      list.forEach((t, i) => {
        const text = String(t ?? '').replace(/\s+/g, ' ').trim()
        if (!text) return
        chars += text.length
        const id = Number(this._run('INSERT INTO document_pages (document_id, page, text) VALUES (?, ?, ?)', d.id, i + 1, text).lastInsertRowid)
        this._run('INSERT INTO document_fts (rowid, text) VALUES (?, ?)', id, fold(text))
      })
      const st = status || (chars > 40 ? 'tamam' : 'metin_yok')
      this._run('UPDATE documents SET page_count = ?, text_status = ? WHERE id = ?', list.length || null, st, d.id)
      return this._get('SELECT * FROM documents WHERE id = ?', d.id)
    })
  }

  /**
   * Tüm prospektüslerde tam metin arama. Türkçe harf ve büyük/küçük harf farkı gözetmez.
   * Sonuçta vurgulu alıntı (\u0002…\u0003 işaretli), ilaç adı, belge türü ve sayfa numarası döner.
   */
  searchDocuments(q, { limit = 60, medicineId, kind } = {}) {
    const match = ftsQuery(q || '')
    if (!match) return { query: q, match, total: 0, medicines: 0, results: [] }
    const where = ['document_fts MATCH ?', 'm.archived_at IS NULL']
    const params = [match]
    if (medicineId) { where.push('m.id = ?'); params.push(Number(medicineId)) }
    if (kind) { where.push('d.kind = ?'); params.push(this._docKind(kind)) }
    let rows
    try {
      rows = this._all(
        `SELECT p.id AS page_id, p.page, d.id AS document_id, d.kind, d.file_name, d.original_name,
                m.id AS medicine_id, m.name AS medicine_name, m.active_ingredient,
                snippet(document_fts, 0, char(2), char(3), '…', 18) AS snippet, bm25(document_fts) AS rank
           FROM document_fts
           JOIN document_pages p ON p.id = document_fts.rowid
           JOIN documents d ON d.id = p.document_id
           JOIN medicines m ON m.id = d.medicine_id
          WHERE ${where.join(' AND ')}
          ORDER BY rank LIMIT ?`, ...params, Math.min(Number(limit) || 60, 500)
      )
    } catch (err) {
      throw new CabinetError(`Arama ifadesi anlaşılamadı: ${err.message}`)
    }
    return { query: q, match, total: rows.length, medicines: new Set(rows.map((r) => r.medicine_id)).size, results: rows }
  }

  // ---------------------------------------------------------------- özet, içe aktarma, yedek

  summary() {
    const all = this._decorate(this._all('SELECT * FROM medicines WHERE archived_at IS NULL'))
    const th = this.getSettings()
    return {
      medicines: all.length,
      boxes: all.reduce((s, m) => s + m.closed_boxes + m.open_boxes, 0),
      in_use: all.filter((m) => m.in_use).length,
      expiring: all.filter((m) => this._statusMatch(m, 'expiring')).length,
      expiring_soon: all.filter((m) => m.nearest_tone === 'soon').length,
      expired: all.filter((m) => m.expired_boxes > 0).length,
      open: all.filter((m) => m.open_boxes > 0).length,
      empty: all.filter((m) => m.closed_boxes + m.open_boxes === 0).length,
      archived: this._get('SELECT COUNT(*) AS c FROM medicines WHERE archived_at IS NOT NULL').c,
      documents: this._get('SELECT COUNT(*) AS c FROM documents').c,
      indexed_documents: this._get(`SELECT COUNT(*) AS c FROM documents WHERE text_status = 'tamam'`).c,
      without_leaflet: all.filter((m) => !m.has_kt).length,
      thresholds: th,
      today: today(),
      data_dir: this.paths.dataDir
    }
  }

  _findMergeTarget(rec) {
    const barcode = normalizeBarcode(rec.barcode)
    if (barcode) {
      const hit = this._get('SELECT * FROM medicines WHERE barcode = ? ORDER BY archived_at IS NOT NULL, id LIMIT 1', barcode)
      if (hit) return hit
    }
    return this._get(
      `SELECT * FROM medicines WHERE fold(name) = fold(?) AND (barcode IS NULL OR ? IS NULL OR barcode = ?)
        ORDER BY archived_at IS NOT NULL, id LIMIT 1`, rec.name, barcode, barcode
    )
  }

  /**
   * Toplu ekleme (Claude'un kullandığı yol). Her kayıt:
   *   { name, active_ingredient?, strength?, form?, pack_size?, unit?, barcode?, manufacturer?, atc_code?,
   *     category?: "Ağrı kesici ve ateş düşürücü", location?: "Banyo dolabı/Üst raf",
   *     in_use?, in_use_since?, in_use_reason?, prescription?: { doctor, number, date, type }, notes?,
   *     boxes?: [{ datamatrix?, expiry?, lot?, serial?, count?, opened_at?, remaining?, days_after_opening?, note? }],
   *     attachments?: [dosya yolu], documents?: [{ path, kind }] }
   * Aynı barkodlu (yoksa aynı adlı) ilaç varsa yenisi açılmaz; kutular ona eklenir, boş alanları doldurulur.
   * dryRun: hiçbir şey yazmadan ne olacağını raporlar.
   */
  importMedicines(records, { dryRun = false, note = 'İçe aktarma' } = {}) {
    if (!Array.isArray(records)) records = [records]
    const report = { created: [], merged: [], boxes_added: 0, skipped_boxes: [], errors: [], dry_run: dryRun }
    const run = () => {
      records.forEach((raw, index) => {
        try {
          if (dryRun) this._importOne(raw, index, { dryRun, note, report })
          else this.tx(() => this._importOne(raw, index, { dryRun, note, report }))
        } catch (err) {
          report.errors.push({ index, name: raw && raw.name, error: err.message })
        }
      })
    }
    if (dryRun) {
      this.db.exec('BEGIN IMMEDIATE')
      this._inTx = true
      try { run() } finally { this.db.exec('ROLLBACK'); this._inTx = false }
    } else run()
    return report
  }

  _importOne(raw, index, { dryRun, note, report }) {
    if (!raw || typeof raw !== 'object') throw new CabinetError('Kayıt bir nesne olmalı')
    const rec = { ...raw }
    const done = []
    const boxes = Array.isArray(rec.boxes) ? rec.boxes : rec.boxes ? [rec.boxes] : []
    // Karekoddaki barkod, kayıtta barkod yoksa ilacın barkodu olur
    if (!rec.barcode) {
      const fromDm = boxes.map((b) => b && b.datamatrix && parseDataMatrix(b.datamatrix).barcode).find(Boolean)
      if (fromDm) rec.barcode = fromDm
    }
    if (rec.prescription && typeof rec.prescription === 'object') {
      rec.rx_doctor = rec.prescription.doctor; rec.rx_number = rec.prescription.number
      rec.rx_date = rec.prescription.date; rec.rx_type = rec.prescription.type
    }
    if (!rec.name) throw new CabinetError('name (ilaç adı) zorunlu')
    const target = this._findMergeTarget(rec)
    let medId
    if (target) {
      const fill = {}
      for (const k of ['active_ingredient', 'strength', 'form', 'pack_size', 'barcode', 'manufacturer', 'atc_code', 'rx_doctor', 'rx_number', 'rx_date', 'rx_type']) {
        if (target[k] == null && rec[k] != null && rec[k] !== '') fill[k] = rec[k]
      }
      if (target.category_id == null && rec.category) fill.category = rec.category
      if (target.location_id == null && rec.location) fill.location = rec.location
      if (rec.in_use !== undefined && bool(rec.in_use) && !target.in_use) {
        fill.in_use = true
        if (rec.in_use_since) fill.in_use_since = rec.in_use_since
        if (rec.in_use_reason) fill.in_use_reason = rec.in_use_reason
      }
      if (rec.notes && !(target.notes || '').includes(rec.notes)) fill.notes = target.notes ? `${target.notes}\n${rec.notes}` : rec.notes
      if (Object.keys(fill).length) this.updateMedicine(target.id, fill)
      medId = target.id
      done.push(() => report.merged.push({ index, id: medId, name: target.name, filled: Object.keys(fill) }))
    } else {
      medId = this.createMedicine(rec, { note }).id
      done.push(() => report.created.push({ index, id: medId, name: rec.name }))
    }
    let added = 0
    const skipped = []
    for (const b of boxes) {
      const r = this.addBoxes(medId, b || {}, { note })
      added += r.added.length
      skipped.push(...r.skipped.map((s) => ({ index, name: rec.name, ...s })))
    }
    if (!dryRun) {
      for (const f of Array.isArray(rec.attachments) ? rec.attachments : []) this.addAttachment(medId, f)
      for (const d of Array.isArray(rec.documents) ? rec.documents : []) {
        const p = typeof d === 'string' ? d : d.path
        this.addDocument(medId, p, typeof d === 'string' ? {} : d)
      }
    } else {
      for (const f of [...(rec.attachments || []), ...(rec.documents || []).map((d) => (typeof d === 'string' ? d : d.path))]) {
        if (!fs.existsSync(f)) throw new CabinetError(`Dosya bulunamadı: ${f}`)
      }
    }
    done.push(() => { report.boxes_added += added; report.skipped_boxes.push(...skipped) })
    done.forEach((push) => push())
  }

  /** Veritabanının tutarlı bir kopyasını (ve ekleri) hedef klasöre alır. */
  backup(destDir, { includeAttachments = true } = {}) {
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
    const dir = path.join(destDir || this.paths.backupsDir, `yedek-${stamp}`)
    fs.mkdirSync(dir, { recursive: true })
    const dbOut = path.join(dir, 'ecza.db')
    this.db.exec(`VACUUM INTO '${dbOut.replace(/'/g, "''")}'`)
    if (includeAttachments && fs.existsSync(this.paths.attachmentsDir)) {
      fs.cpSync(this.paths.attachmentsDir, path.join(dir, 'ekler'), { recursive: true })
    }
    return dir
  }
}
