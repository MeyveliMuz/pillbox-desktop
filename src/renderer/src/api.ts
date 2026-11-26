import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'

export type Tone = 'ok' | 'warn' | 'soon' | 'bad' | 'none'
export type BoxState = 'kapali' | 'acik' | 'bitti' | 'atildi'
export type DocKind = 'KT' | 'KUB' | 'diger'
export type StatusFilter = 'all' | 'in_use' | 'expiring' | 'expired' | 'open' | 'empty' | 'archived'

export interface Medicine {
  id: number
  name: string
  active_ingredient: string | null
  strength: string | null
  form: string | null
  pack_size: number | null
  unit: string
  barcode: string | null
  manufacturer: string | null
  atc_code: string | null
  category_id: number | null
  location_id: number | null
  in_use: boolean
  in_use_since: string | null
  in_use_reason: string | null
  rx_doctor: string | null
  rx_number: string | null
  rx_date: string | null
  rx_type: string | null
  notes: string | null
  archived_at: string | null
  cover_attachment_id: number | null
  created_at: string
  updated_at: string
  category_path: string | null
  location_path: string | null
  closed_boxes: number
  open_boxes: number
  open_remaining: number | null
  expired_boxes: number
  nearest_expiry: string | null
  nearest_reason: 'skt' | 'acilis' | null
  nearest_tone: Tone | 'empty'
  nearest_days: number | null
  doc_count: number
  has_kt: boolean
  cover_file: string | null
}

export interface Box {
  id: number
  medicine_id: number
  lot_no: string | null
  serial_no: string | null
  expiry_date: string | null
  state: BoxState
  opened_at: string | null
  remaining: number | null
  days_after_opening: number | null
  note: string | null
  created_at: string
  closed_at: string | null
  effective_expiry: string | null
  expiry_reason: 'skt' | 'acilis' | null
  tone: Tone
  days_left: number | null
}

export interface ExpiryBox extends Box {
  medicine_name: string
  strength: string | null
  form: string | null
  unit: string
  pack_size: number | null
  location_path: string | null
  in_use: boolean
}

export interface Movement {
  id: number
  medicine_id: number
  box_id: number | null
  type: string
  quantity: number | null
  note: string | null
  created_at: string
}

export interface Attachment {
  id: number
  medicine_id: number
  kind: 'photo' | 'file'
  file_name: string
  original_name: string
  size: number | null
  created_at: string
}

export interface Doc {
  id: number
  medicine_id: number
  kind: DocKind
  file_name: string
  original_name: string
  size: number | null
  source: 'elle' | 'titck'
  source_url: string | null
  source_title: string | null
  approved_date: string | null
  page_count: number | null
  text_status: 'bekliyor' | 'tamam' | 'metin_yok' | 'hata'
  indexed_pages?: number
  created_at: string
}

export interface MedicineFull extends Medicine {
  boxes: Box[]
  movements: Movement[]
  attachments: Attachment[]
  documents: Doc[]
}

export interface TreeNode {
  id: number
  parent_id: number | null
  name: string
  depth: number
  path: string
  item_count: number
  total_count: number
  child_count: number
}

export interface Thresholds { skt_uyari_gun: number; skt_yakin_gun: number }

export interface Summary {
  medicines: number
  boxes: number
  in_use: number
  expiring: number
  expiring_soon: number
  expired: number
  open: number
  empty: number
  archived: number
  documents: number
  indexed_documents: number
  without_leaflet: number
  thresholds: Thresholds
  today: string
  data_dir: string
}

export interface SearchHit {
  page_id: number
  page: number
  document_id: number
  kind: DocKind
  file_name: string
  original_name: string
  medicine_id: number
  medicine_name: string
  active_ingredient: string | null
  snippet: string
  rank: number
}

export interface MedicineFilter {
  search?: string
  status?: StatusFilter
  locationId?: number
  categoryId?: number
  sort?: 'name' | 'expiry' | 'updated' | 'created'
}

export type MedicineInput = Partial<Pick<Medicine,
  'name' | 'active_ingredient' | 'strength' | 'form' | 'pack_size' | 'unit' | 'barcode' | 'manufacturer' | 'atc_code' |
  'in_use' | 'in_use_since' | 'in_use_reason' | 'rx_doctor' | 'rx_number' | 'rx_date' | 'rx_type' | 'notes'>> & {
  category?: string | null
  location?: string | null
}

export interface BoxInput {
  count?: number
  expiry?: string | null
  lot?: string | null
  serial?: string | null
  datamatrix?: string | null
  opened_at?: string | null
  remaining?: number | null
  days_after_opening?: number | null
  note?: string | null
}

export interface Settings {
  dataDir: string
  theme: 'dark' | 'light' | 'system'
  paths: { dataDir: string; dbPath: string; attachmentsDir: string; backupsDir: string }
  version: string
  cliCommand: string
}

interface Bridge {
  call: (method: string, ...args: unknown[]) => Promise<{ ok: boolean; data?: unknown; error?: string }>
  app: (name: string, ...args: unknown[]) => Promise<unknown>
  onChanged: (cb: () => void) => () => void
  pathForFile: (file: File) => string
}

declare global {
  interface Window { api: Bridge }
}

// ------------------------------------------------------------------ değişiklik sayacı
// Her yazma işleminden sonra (ya da komut satırı aracı veritabanını değiştirince) artar;
// açık olan tüm sorgular kendini yeniler.
let version = 0
const listeners = new Set<() => void>()
export function bump() {
  version++
  listeners.forEach((l) => l())
}
window.api.onChanged(bump)
export function useVersion() {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb) } },
    () => version
  )
}

async function call<T>(method: string, ...args: unknown[]): Promise<T> {
  const r = await window.api.call(method, ...args)
  if (!r.ok) throw new Error(r.error || 'Bilinmeyen hata')
  if (!/^(get|list|summary|search|expiry|vocab)/.test(method)) bump()
  return r.data as T
}

async function appCall<T>(name: string, ...args: unknown[]): Promise<T> {
  try {
    return (await window.api.app(name, ...args)) as T
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  }
}

export const cab = {
  summary: () => call<Summary>('summary'),
  getSettings: () => call<Thresholds>('getSettings'),
  setSettings: (p: Partial<Thresholds>) => call<Thresholds>('setSettings', p),
  vocab: () => call<{ forms: string[]; units: string[] }>('vocab'),

  listMedicines: (f: MedicineFilter) => call<{ total: number; items: Medicine[] }>('listMedicines', f),
  getMedicine: (id: number) => call<MedicineFull>('getMedicine', id),
  createMedicine: (d: MedicineInput) => call<MedicineFull>('createMedicine', d),
  updateMedicine: (id: number, d: MedicineInput) => call<MedicineFull>('updateMedicine', id, d),
  setInUse: (id: number, inUse: boolean, o?: { since?: string | null; reason?: string | null }) => call<MedicineFull>('setInUse', id, inUse, o || {}),
  archiveMedicine: (id: number) => call<MedicineFull>('archiveMedicine', id),
  unarchiveMedicine: (id: number) => call<MedicineFull>('unarchiveMedicine', id),
  deleteMedicine: (id: number) => call<boolean>('deleteMedicine', id),

  addBoxes: (medicineId: number, spec: BoxInput) => call<{ added: number[]; skipped: { serial: string; reason: string }[] }>('addBoxes', medicineId, spec),
  updateBox: (id: number, patch: BoxInput) => call<MedicineFull>('updateBox', id, patch),
  openBox: (id: number, o?: { opened_at?: string; remaining?: number | null; days_after_opening?: number | null }) => call<MedicineFull>('openBox', id, o || {}),
  useFromBox: (id: number, amount: number) => call<MedicineFull>('useFromBox', id, amount),
  finishBox: (id: number) => call<MedicineFull>('finishBox', id),
  discardBox: (id: number, note?: string) => call<MedicineFull>('discardBox', id, { note }),
  restoreBox: (id: number) => call<MedicineFull>('restoreBox', id),
  deleteBox: (id: number) => call<MedicineFull>('deleteBox', id),
  expiryList: (o: { days?: number; includeOk?: boolean }) => call<{ days: number; thresholds: Thresholds; today: string; items: ExpiryBox[] }>('expiryList', o),

  getCategories: () => call<TreeNode[]>('getCategories'),
  createCategory: (d: { name: string; parent_id?: number | null }) => call<TreeNode>('createCategory', d),
  updateCategory: (id: number, d: { name?: string; parent_id?: number | null }) => call<TreeNode>('updateCategory', id, d),
  deleteCategory: (id: number) => call<boolean>('deleteCategory', id),
  getLocations: () => call<TreeNode[]>('getLocations'),
  createLocation: (d: { name: string; parent_id?: number | null }) => call<TreeNode>('createLocation', d),
  updateLocation: (id: number, d: { name?: string; parent_id?: number | null }) => call<TreeNode>('updateLocation', id, d),
  deleteLocation: (id: number) => call<boolean>('deleteLocation', id),

  addAttachment: (medicineId: number, filePath: string) => call<Attachment>('addAttachment', medicineId, filePath),
  removeAttachment: (id: number) => call<boolean>('removeAttachment', id),
  setCover: (medicineId: number, attId: number) => call<MedicineFull>('setCover', medicineId, attId),

  addDocument: (medicineId: number, filePath: string, meta?: { kind?: DocKind }) => call<Doc>('addDocument', medicineId, filePath, meta || {}),
  updateDocument: (id: number, d: { kind: DocKind }) => call<Doc>('updateDocument', id, d),
  removeDocument: (id: number) => call<boolean>('removeDocument', id),
  searchDocuments: (q: string, o?: { kind?: DocKind; limit?: number }) => call<{ total: number; medicines: number; results: SearchHit[] }>('searchDocuments', q, o || {})
}

export const appApi = {
  getSettings: () => appCall<Settings>('getSettings'),
  setTheme: (t: Settings['theme']) => appCall<'dark' | 'light'>('setTheme', t),
  pickFiles: (kind: 'pdf' | 'photo' | 'any') => appCall<string[]>('pickFiles', kind),
  openFile: (f: string) => appCall<string>('openFile', f),
  showFile: (f: string) => appCall<void>('showFile', f),
  openExternal: (url: string) => appCall<void>('openExternal', url),
  openDataDir: () => appCall<string>('openDataDir'),
  backup: (chooseFolder: boolean) => appCall<string | null>('backup', chooseFolder),
  changeDataDir: (copy: boolean) => appCall<Settings['paths'] | null>('changeDataDir', copy),
  pathForFile: (f: File) => window.api.pathForFile(f)
}

export const fileUrl = (fileName: string) => `ek://dosya/${fileName.split('/').map(encodeURIComponent).join('/')}`

/** Veriyi çeker; veritabanı her değiştiğinde otomatik yeniler. Yenilenirken eski veriyi göstermeye devam eder. */
export function useQuery<T>(fn: () => Promise<T>, deps: unknown[]) {
  const v = useVersion()
  const [data, setData] = useState<T | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const reqId = useRef(0)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const run = useCallback(() => {
    const id = ++reqId.current
    setLoading(true)
    fnRef.current().then(
      (d) => { if (id === reqId.current) { setData(d); setError(null); setLoading(false) } },
      (e: Error) => { if (id === reqId.current) { setError(e.message); setLoading(false) } }
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => { run() }, [run, v])
  return { data, error, loading, reload: run }
}
