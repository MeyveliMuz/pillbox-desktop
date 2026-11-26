import { useMemo, useState } from 'react'
import { ScanLine } from 'lucide-react'
import { cab, useQuery, type Box, type BoxInput, type MedicineFull, type MedicineInput } from '../api'
import { Field, Modal, useAction } from '../ui'
import { fmtDate, RX_TYPES, todayIso } from '../format'
import { parseDate, parseDataMatrix } from '../../../core/text.mjs'

const s = (v: string | number | null | undefined) => (v == null ? '' : String(v))
const orNull = (v: string) => (v.trim() === '' ? null : v.trim())
const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')))

/** SKT yazım alanı: "08/2027", "2027-08", "15.08.2027" kabul eder, altında anlaşılan tarihi gösterir. */
function ExpiryInput({ value, onChange, id, autoFocus }: { value: string; onChange: (v: string) => void; id?: string; autoFocus?: boolean }) {
  const parsed = value.trim() ? parseDate(value) : null
  return (
    <div className="stack-xs">
      <input id={id} className={`input mono${parsed === undefined ? ' invalid' : ''}`} value={value} onChange={(e) => onChange(e.target.value)} placeholder="08/2027" autoFocus={autoFocus} spellCheck={false} />
      <small className={parsed === undefined ? 'bad-text' : 'faint'}>
        {parsed === undefined ? 'Anlaşılamadı. Örnek: 08/2027, 2027-08, 15.08.2027' : parsed ? `Son gün: ${fmtDate(parsed, false)}` : 'Kutudaki ay/yıl yeterli; ayın son günü alınır'}
      </small>
    </div>
  )
}

// ------------------------------------------------------------------ ilaç formu

export function MedicineForm({ med, onClose, onSaved }: { med?: MedicineFull; onClose: () => void; onSaved?: (m: MedicineFull) => void }) {
  const act = useAction()
  const vocab = useQuery(() => cab.vocab(), [])
  const locs = useQuery(() => cab.getLocations(), [])
  const cats = useQuery(() => cab.getCategories(), [])
  const [f, setF] = useState({
    name: s(med?.name), active_ingredient: s(med?.active_ingredient), strength: s(med?.strength), form: s(med?.form),
    pack_size: s(med?.pack_size), unit: med?.unit || 'tablet', barcode: s(med?.barcode), manufacturer: s(med?.manufacturer),
    atc_code: s(med?.atc_code), category: s(med?.category_path), location: s(med?.location_path),
    in_use: !!med?.in_use, in_use_since: s(med?.in_use_since), in_use_reason: s(med?.in_use_reason),
    rx_doctor: s(med?.rx_doctor), rx_number: s(med?.rx_number), rx_date: s(med?.rx_date), rx_type: s(med?.rx_type),
    notes: s(med?.notes)
  })
  const [box, setBox] = useState({ count: '1', expiry: '', lot: '' })
  const [showRx, setShowRx] = useState(!!(med?.rx_doctor || med?.rx_number || med?.rx_date))
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const boxExpiryBad = box.expiry.trim() !== '' && parseDate(box.expiry) === undefined

  const save = async () => {
    const data: MedicineInput = {
      name: f.name.trim(), active_ingredient: orNull(f.active_ingredient), strength: orNull(f.strength), form: orNull(f.form),
      pack_size: numOrNull(f.pack_size), unit: f.unit, barcode: orNull(f.barcode), manufacturer: orNull(f.manufacturer),
      atc_code: orNull(f.atc_code), category: orNull(f.category), location: orNull(f.location),
      in_use: f.in_use, in_use_since: f.in_use ? orNull(f.in_use_since) : undefined, in_use_reason: f.in_use ? orNull(f.in_use_reason) : undefined,
      rx_doctor: orNull(f.rx_doctor), rx_number: orNull(f.rx_number), rx_date: orNull(f.rx_date), rx_type: orNull(f.rx_type),
      notes: orNull(f.notes)
    }
    if (!data.name) return
    const r = await act(async () => {
      if (med) return cab.updateMedicine(med.id, data)
      const created = await cab.createMedicine(data)
      const count = Number(box.count) || 0
      if (count > 0) {
        try {
          await cab.addBoxes(created.id, { count, expiry: orNull(box.expiry), lot: orNull(box.lot) })
        } catch (err) {
          throw new Error(`İlaç kaydedildi ama kutu eklenemedi: ${err instanceof Error ? err.message : err}`)
        }
      }
      return cab.getMedicine(created.id)
    }, med ? 'Kaydedildi' : 'İlaç eklendi')
    if (r) { onSaved?.(r); onClose() }
  }

  return (
    <Modal title={med ? 'İlacı düzenle' : 'İlaç ekle'} size="lg" onClose={onClose} onSubmit={save}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Vazgeç</button>
        <button type="submit" className="btn primary" disabled={!f.name.trim() || boxExpiryBad}>{med ? 'Kaydet' : 'Ekle'}</button>
      </>}>
      <div className="grid3">
        <Field label="İlaç adı" hint="kutudaki gibi"><input className="input" value={f.name} onChange={set('name')} placeholder="Parol 500 mg tablet" autoFocus required /></Field>
        <Field label="Güç"><input className="input" value={f.strength} onChange={set('strength')} placeholder="500 mg" /></Field>
        <Field label="Form">
          <input className="input" value={f.form} onChange={set('form')} list="dl-forms" placeholder="Tablet" />
          <datalist id="dl-forms">{vocab.data?.forms.map((x) => <option key={x} value={x} />)}</datalist>
        </Field>
      </div>
      <div className="grid3">
        <Field label="Etkin madde"><input className="input" value={f.active_ingredient} onChange={set('active_ingredient')} placeholder="parasetamol" /></Field>
        <Field label="Kutu içeriği"><input className="input mono" inputMode="decimal" value={f.pack_size} onChange={set('pack_size')} placeholder="20" /></Field>
        <Field label="Birim">
          <select className="input" value={f.unit} onChange={set('unit')}>{(vocab.data?.units || ['tablet']).map((u) => <option key={u} value={u}>{u}</option>)}</select>
        </Field>
      </div>
      <div className="grid2">
        <Field label="Konum" hint="yoksa oluşturulur; alt konum için › ya da /">
          <input className="input" value={f.location} onChange={set('location')} list="dl-locs" placeholder="Banyo dolabı / Üst raf" />
          <datalist id="dl-locs">{locs.data?.map((l) => <option key={l.id} value={l.path} />)}</datalist>
        </Field>
        <Field label="Kategori">
          <input className="input" value={f.category} onChange={set('category')} list="dl-cats" placeholder="Ağrı kesici ve ateş düşürücü" />
          <datalist id="dl-cats">{cats.data?.map((c) => <option key={c.id} value={c.path} />)}</datalist>
        </Field>
      </div>
      <div className="grid3">
        <Field label="Barkod" hint="karekoddan da dolar"><input className="input mono" value={f.barcode} onChange={set('barcode')} placeholder="869…" /></Field>
        <Field label="Ruhsat sahibi"><input className="input" value={f.manufacturer} onChange={set('manufacturer')} /></Field>
        <Field label="ATC kodu"><input className="input mono" value={f.atc_code} onChange={set('atc_code')} placeholder="N02BE01" /></Field>
      </div>

      <div className="form-section">
        <label className="check">
          <input type="checkbox" checked={f.in_use} onChange={(e) => setF({ ...f, in_use: e.target.checked })} />
          <span><b>Kullanıyorum</b> <em>bu ilacı şu an kullanıyorsan işaretle</em></span>
        </label>
        {f.in_use ? (
          <div className="grid2">
            <Field label="Ne zamandan beri"><input className="input" type="date" value={f.in_use_since} onChange={set('in_use_since')} /></Field>
            <Field label="Ne için"><input className="input" value={f.in_use_reason} onChange={set('in_use_reason')} placeholder="Tiroid, doktor önerisi…" /></Field>
          </div>
        ) : null}
      </div>

      {!med ? (
        <div className="form-section">
          <p className="section-title">Dolaptaki kutu</p>
          <div className="grid3">
            <Field label="SKT"><ExpiryInput value={box.expiry} onChange={(v) => setBox({ ...box, expiry: v })} /></Field>
            <Field label="Lot / parti no"><input className="input mono" value={box.lot} onChange={(e) => setBox({ ...box, lot: e.target.value })} /></Field>
            <Field label="Kutu adedi" hint="0 = sadece kayıt"><input className="input mono" type="number" min={0} max={200} value={box.count} onChange={(e) => setBox({ ...box, count: e.target.value })} /></Field>
          </div>
        </div>
      ) : null}

      <div className="form-section">
        {showRx ? (
          <>
            <p className="section-title">Reçete</p>
            <div className="grid2">
              <Field label="Doktor"><input className="input" value={f.rx_doctor} onChange={set('rx_doctor')} /></Field>
              <Field label="Reçete no"><input className="input mono" value={f.rx_number} onChange={set('rx_number')} /></Field>
              <Field label="Tarih"><input className="input" type="date" value={f.rx_date} onChange={set('rx_date')} /></Field>
              <Field label="Reçete türü">
                <select className="input" value={f.rx_type} onChange={set('rx_type')}>
                  <option value="">—</option>
                  {RX_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
            </div>
          </>
        ) : (
          <button type="button" className="btn ghost sm" onClick={() => setShowRx(true)}>+ Reçete bilgisi ekle</button>
        )}
      </div>

      <Field label="Notlar"><textarea className="input" value={f.notes} onChange={set('notes')} placeholder="Emin olunmayan bilgiler, eczacının söyledikleri…" /></Field>
    </Modal>
  )
}

// ------------------------------------------------------------------ kutu ekle / düzenle

export function BoxForm({ med, box, onClose }: { med: MedicineFull; box?: Box; onClose: () => void }) {
  const act = useAction()
  const [f, setF] = useState({
    count: '1', expiry: box?.expiry_date ? box.expiry_date : '', lot: s(box?.lot_no), serial: s(box?.serial_no),
    opened: box ? box.state === 'acik' : false, opened_at: box ? s(box.opened_at) : todayIso(), remaining: s(box?.remaining),
    days_after_opening: s(box?.days_after_opening), note: s(box?.note), datamatrix: ''
  })
  const [dmInfo, setDmInfo] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const expiryBad = f.expiry.trim() !== '' && parseDate(f.expiry) === undefined

  const readDm = (text: string) => {
    setF((x) => ({ ...x, datamatrix: text }))
    if (!text.trim()) { setDmInfo(null); return }
    const d = parseDataMatrix(text)
    if (!d.gtin && !d.expiry && !d.serial) { setDmInfo('Karekod çözülemedi. Örnek: (01)0869…(17)270831(10)LOT(21)SERİ'); return }
    setF((x) => ({ ...x, datamatrix: text, expiry: d.expiry || x.expiry, lot: d.lot || x.lot, serial: d.serial || x.serial, count: '1' }))
    const mismatch = d.barcode && med.barcode && d.barcode !== med.barcode
    setDmInfo(mismatch ? `Dikkat: karekoddaki barkod (${d.barcode}) bu ilacınkiyle (${med.barcode}) uyuşmuyor` : `Barkod ${d.barcode || '—'} · SKT, lot ve seri no dolduruldu`)
  }

  const save = async () => {
    const spec: BoxInput = {
      expiry: orNull(f.expiry), lot: orNull(f.lot), serial: orNull(f.serial), note: orNull(f.note),
      days_after_opening: numOrNull(f.days_after_opening)
    }
    if (f.opened) { spec.opened_at = orNull(f.opened_at); spec.remaining = numOrNull(f.remaining) }
    else if (box) { spec.opened_at = null; spec.remaining = null }
    const r = await act(async () => {
      if (box) return cab.updateBox(box.id, spec)
      const res = await cab.addBoxes(med.id, { ...spec, datamatrix: orNull(f.datamatrix), count: Number(f.count) || 1 })
      if (res.skipped.length) throw new Error(res.skipped[0].reason)
      return res
    }, box ? 'Kutu güncellendi' : (Number(f.count) > 1 ? `${f.count} kutu eklendi` : 'Kutu eklendi'))
    if (r) onClose()
  }

  return (
    <Modal title={box ? 'Kutuyu düzenle' : `Kutu ekle · ${med.name}`} onClose={onClose} onSubmit={save}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Vazgeç</button>
        <button type="submit" className="btn primary" disabled={expiryBad}>{box ? 'Kaydet' : 'Ekle'}</button>
      </>}>
      {!box ? (
        <Field label="Karekod metni" hint="isteğe bağlı; yapıştırınca alanlar dolar">
          <div className="input-icon"><ScanLine size={16} /><input className="input mono" value={f.datamatrix} onChange={(e) => readDm(e.target.value)} placeholder="(01)08699…(17)270831(10)…(21)…" spellCheck={false} /></div>
          {dmInfo ? <small className={dmInfo.startsWith('Dikkat') || dmInfo.startsWith('Karekod') ? 'bad-text' : 'faint'}>{dmInfo}</small> : null}
        </Field>
      ) : null}
      <div className="grid3">
        <Field label="SKT"><ExpiryInput value={f.expiry} onChange={(v) => setF({ ...f, expiry: v })} autoFocus /></Field>
        <Field label="Lot / parti no"><input className="input mono" value={f.lot} onChange={set('lot')} /></Field>
        {box ? (
          <Field label="Seri no"><input className="input mono" value={f.serial} onChange={set('serial')} /></Field>
        ) : (
          <Field label="Adet"><input className="input mono" type="number" min={1} max={200} value={f.count} onChange={set('count')} disabled={!!f.serial} /></Field>
        )}
      </div>
      {!box && f.serial ? <small className="faint">Seri no: <span className="mono">{f.serial}</span> (seri numaralı kutu tek tek eklenir)</small> : null}
      <div className="form-section">
        <label className="check">
          <input type="checkbox" checked={f.opened} onChange={(e) => setF({ ...f, opened: e.target.checked })} />
          <span><b>Açılmış kutu</b> <em>şişe, tüp ya da başlanmış blister</em></span>
        </label>
        {f.opened ? (
          <div className="grid2">
            <Field label="Açılış tarihi"><input className="input" type="date" value={f.opened_at} onChange={set('opened_at')} /></Field>
            <Field label="Kalan" hint={med.unit}><input className="input mono" inputMode="decimal" value={f.remaining} onChange={set('remaining')} placeholder={med.pack_size ? String(med.pack_size) : ''} /></Field>
          </div>
        ) : null}
        <Field label="Açıldıktan sonra kaç gün kullanılabilir" hint="prospektüste yazıyorsa; boş bırakılabilir">
          <input className="input mono" type="number" min={1} value={f.days_after_opening} onChange={set('days_after_opening')} placeholder="ör. 28" />
        </Field>
      </div>
      <Field label="Not"><input className="input" value={f.note} onChange={set('note')} /></Field>
    </Modal>
  )
}

// ------------------------------------------------------------------ kutuyu aç

export function OpenBoxForm({ med, box, onClose }: { med: MedicineFull; box: Box; onClose: () => void }) {
  const act = useAction()
  const [at, setAt] = useState(todayIso())
  const [rem, setRem] = useState(s(med.pack_size))
  const [days, setDays] = useState(s(box.days_after_opening))
  const save = async () => {
    const r = await act(() => cab.openBox(box.id, { opened_at: at, remaining: numOrNull(rem), days_after_opening: numOrNull(days) }), 'Kutu açıldı')
    if (r) onClose()
  }
  return (
    <Modal title="Kutuyu aç" size="sm" onClose={onClose} onSubmit={save}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Vazgeç</button><button type="submit" className="btn primary">Aç</button></>}>
      <div className="grid2">
        <Field label="Açılış tarihi"><input className="input" type="date" value={at} onChange={(e) => setAt(e.target.value)} /></Field>
        <Field label="İçindeki" hint={med.unit}><input className="input mono" inputMode="decimal" value={rem} onChange={(e) => setRem(e.target.value)} autoFocus /></Field>
      </div>
      <Field label="Açıldıktan sonra kaç gün kullanılabilir" hint="boş bırakılabilir">
        <input className="input mono" type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} placeholder="ör. 28" />
      </Field>
    </Modal>
  )
}

// ------------------------------------------------------------------ kullanıyorum

export function InUseForm({ med, onClose }: { med: MedicineFull; onClose: () => void }) {
  const act = useAction()
  const [since, setSince] = useState(med.in_use_since || todayIso())
  const [reason, setReason] = useState(s(med.in_use_reason))
  const save = async () => {
    const r = await act(() => cab.setInUse(med.id, true, { since, reason: orNull(reason) }), 'Kullanıyorum olarak işaretlendi')
    if (r) onClose()
  }
  return (
    <Modal title="Kullanıyorum" size="sm" onClose={onClose} onSubmit={save}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Vazgeç</button><button type="submit" className="btn primary">Kaydet</button></>}>
      <Field label="Ne zamandan beri"><input className="input" type="date" value={since} onChange={(e) => setSince(e.target.value)} /></Field>
      <Field label="Ne için" hint="isteğe bağlı"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Tiroid, doktor önerisi…" autoFocus /></Field>
    </Modal>
  )
}

// ------------------------------------------------------------------ açık kutudan düş

export function UseForm({ med, box, onClose }: { med: MedicineFull; box: Box; onClose: () => void }) {
  const act = useAction()
  const [amount, setAmount] = useState('1')
  const quick = useMemo(() => [1, 2, 5].filter((n) => box.remaining == null || n <= box.remaining), [box.remaining])
  const save = async (v?: number) => {
    const n = v ?? Number(amount.replace(',', '.'))
    const r = await act(() => cab.useFromBox(box.id, n), `${n} ${med.unit} düşüldü`)
    if (r) onClose()
  }
  return (
    <Modal title="Açık kutudan düş" size="sm" onClose={onClose} onSubmit={() => save()}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Vazgeç</button><button type="submit" className="btn primary">Düş</button></>}>
      <p>Kutuda {box.remaining ?? '?'} {med.unit} var.</p>
      <div className="actions">{quick.map((n) => <button key={n} type="button" className="btn secondary sm" onClick={() => save(n)}>−{n}</button>)}</div>
      <Field label="Miktar" hint={med.unit}><input className="input mono" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
    </Modal>
  )
}
