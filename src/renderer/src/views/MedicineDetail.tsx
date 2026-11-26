import { useState, type DragEvent } from 'react'
import {
  X, Pencil, Plus, PackageOpen, Minus, CircleCheck, Trash2, Undo2, Archive, ArchiveRestore, MoreHorizontal,
  FileText, FolderOpen, ExternalLink, Image as ImageIcon, Star, Check, Upload
} from 'lucide-react'
import { appApi, cab, useQuery, type Box, type Doc, type DocKind, type MedicineFull } from '../api'
import { Badge, Disclaimer, Empty, SafeImg, Thumb, useAction, useFeedback } from '../ui'
import { DOC_LABEL, DOC_LONG, MOVEMENT_LABEL, STATE_LABEL, fmtDate, fmtExpiry, fmtNum, fmtSize, medSubtitle, stockText, toneClass, toneLabel } from '../format'
import { BoxForm, InUseForm, MedicineForm, OpenBoxForm, UseForm } from './dialogs'

type Tab = 'info' | 'boxes' | 'docs' | 'history'

function BoxRow({ med, b, onEdit, onOpen, onUse }: { med: MedicineFull; b: Box; onEdit: () => void; onOpen: () => void; onUse: () => void }) {
  const act = useAction()
  const fb = useFeedback()
  const active = b.state === 'kapali' || b.state === 'acik'
  const pct = b.state === 'acik' && b.remaining != null && med.pack_size ? Math.min(100, Math.round((100 * b.remaining) / med.pack_size)) : null
  const discard = async () => {
    const ok = await fb.confirm({ title: 'Kutuyu attım', text: `${med.name}${b.lot_no ? ` · Lot ${b.lot_no}` : ''} kutusu dolaptan çıkarılacak. Kayıt silinmez, geçmişte "atıldı" olarak kalır.`, confirm: 'Attım' })
    if (ok) act(() => cab.discardBox(b.id), 'Kutu atıldı olarak işaretlendi')
  }
  const remove = async () => {
    const ok = await fb.confirm({ title: 'Kutu kaydını sil', text: 'Bu kutu kaydı kalıcı olarak silinecek. Yanlış girilmiş bir kutu değilse "Attım" ya da "Bitti" kullan.', confirm: 'Sil', danger: true })
    if (ok) act(() => cab.deleteBox(b.id), 'Kutu kaydı silindi')
  }
  return (
    <div className={`boxrow s-${b.state}`}>
      <div className="bx-main">
        <div className="bx-title">
          <span className="mono">SKT {fmtExpiry(b.expiry_date)}</span>
          {b.lot_no ? <span className="faint mono">Lot {b.lot_no}</span> : null}
          <span className={`state ${b.state}`}>{STATE_LABEL[b.state]}</span>
        </div>
        <div className="bx-meta">
          {b.state === 'acik' ? <span>{b.opened_at ? `Açılış ${fmtDate(b.opened_at, false)}` : 'Açılış tarihi bilinmiyor'}{b.remaining != null ? ` · kalan ${fmtNum(b.remaining)}${med.pack_size ? ` / ${fmtNum(med.pack_size)}` : ''} ${med.unit}` : ''}</span> : null}
          {b.days_after_opening ? <span>Açıldıktan sonra {b.days_after_opening} gün{b.expiry_reason === 'acilis' ? ` → ${fmtDate(b.effective_expiry, false)}` : ''}</span> : null}
          {b.serial_no ? <span className="mono">SN {b.serial_no}</span> : null}
          {!active ? <span>{STATE_LABEL[b.state]}: {fmtDate(b.closed_at)}</span> : null}
          {b.note ? <span>{b.note}</span> : null}
        </div>
        {pct != null ? <div className="bar"><i style={{ width: `${pct}%` }} /></div> : null}
      </div>
      <div className="bx-actions">
        {active ? (
          <Badge tone={toneClass(b.tone)}>
            {b.tone === 'ok' && b.days_left != null ? `${b.days_left} gün var` : toneLabel(b.tone, b.effective_expiry, b.days_left, b.expiry_reason)}
          </Badge>
        ) : null}
        <span className="spacer" />
        {b.state === 'kapali' ? <button className="btn secondary sm" onClick={onOpen} title="Kutuyu aç"><PackageOpen size={14} /> Aç</button> : null}
        {b.state === 'acik' && b.remaining != null ? <button className="btn secondary sm" onClick={onUse} title="Açık kutudan düş"><Minus size={14} /> Düş</button> : null}
        {active ? <button className="iconbtn" onClick={() => act(() => cab.finishBox(b.id), 'Kutu bitti olarak işaretlendi')} title="Bitti"><CircleCheck size={16} /></button> : null}
        {active ? <button className={`iconbtn${b.tone === 'bad' ? ' warnbtn' : ''}`} onClick={discard} title="Attım"><Trash2 size={16} /></button> : null}
        {active ? <button className="iconbtn" onClick={onEdit} title="Düzenle"><Pencil size={15} /></button> : null}
        {!active ? <button className="btn ghost sm" onClick={() => act(() => cab.restoreBox(b.id), 'Kutu dolaba geri alındı')}><Undo2 size={14} /> Geri al</button> : null}
        {!active ? <button className="iconbtn danger" onClick={remove} title="Kaydı sil"><X size={15} /></button> : null}
      </div>
    </div>
  )
}

function DocRow({ d }: { d: Doc }) {
  const act = useAction()
  const fb = useFeedback()
  const remove = async () => {
    const ok = await fb.confirm({ title: 'Belgeyi sil', text: `${d.original_name} silinecek ve aramadan çıkarılacak.`, confirm: 'Sil', danger: true })
    if (ok) act(() => cab.removeDocument(d.id), 'Belge silindi')
  }
  const textInfo = d.text_status === 'tamam' ? `${d.indexed_pages ?? d.page_count} sayfa aranabilir`
    : d.text_status === 'metin_yok' ? 'Metin yok (taranmış PDF olabilir)'
    : d.text_status === 'hata' ? 'Metin çıkarılamadı'
    : 'Metin henüz çıkarılmadı'
  return (
    <div className="docrow">
      <span className={`docic k-${d.kind}`}>{DOC_LABEL[d.kind]}</span>
      <div className="doc-main">
        <button className="link" onClick={() => appApi.openFile(d.file_name)} title="PDF'i aç">{DOC_LONG[d.kind]}</button>
        <small>
          {d.source === 'titck' ? 'TİTCK' : 'Elle eklendi'}
          {d.approved_date ? ` · onay ${fmtDate(d.approved_date, false)}` : ''} · {fmtDate(d.created_at, false)} · {fmtSize(d.size)}
        </small>
        <small className={d.text_status === 'tamam' ? 'ok-text' : 'faint'}>{textInfo}</small>
      </div>
      <div className="doc-ops">
        <select className="input select-xs" value={d.kind} onChange={(e) => act(() => cab.updateDocument(d.id, { kind: e.target.value as DocKind }))} aria-label="Belge türü">
          <option value="KT">KT</option><option value="KUB">KÜB</option><option value="diger">Diğer</option>
        </select>
        {d.source_url ? <button className="iconbtn" onClick={() => appApi.openExternal(d.source_url!)} title="Kaynağı aç"><ExternalLink size={15} /></button> : null}
        <button className="iconbtn" onClick={() => appApi.showFile(d.file_name)} title="Klasörde göster"><FolderOpen size={15} /></button>
        <button className="iconbtn danger" onClick={remove} title="Sil"><Trash2 size={15} /></button>
      </div>
    </div>
  )
}

export function MedicineDetail({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useQuery(() => cab.getMedicine(id), [id])
  const act = useAction()
  const fb = useFeedback()
  const [tab, setTab] = useState<Tab>('boxes')
  const [editing, setEditing] = useState(false)
  const [boxForm, setBoxForm] = useState<{ box?: Box } | null>(null)
  const [opening, setOpening] = useState<Box | null>(null)
  const [using, setUsing] = useState<Box | null>(null)
  const [inUseForm, setInUseForm] = useState(false)
  const [menu, setMenu] = useState(false)
  const [drop, setDrop] = useState(false)
  const [showGone, setShowGone] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const m = q.data

  if (q.error) return <aside className="detail"><Empty icon={<X size={24} />} title="İlaç bulunamadı"><p>{q.error}</p><button className="btn secondary" onClick={onClose}>Kapat</button></Empty></aside>
  if (!m) return <aside className="detail" />

  const activeBoxes = m.boxes.filter((b) => b.state === 'kapali' || b.state === 'acik')
  const goneBoxes = m.boxes.filter((b) => b.state === 'bitti' || b.state === 'atildi')
  const photos = m.attachments.filter((a) => a.kind === 'photo')
  const files = m.attachments.filter((a) => a.kind === 'file')

  const addFiles = async (paths: string[]) => {
    for (const p of paths) {
      if (/\.pdf$/i.test(p)) await act(() => cab.addDocument(m.id, p), 'Belge eklendi')
      else await act(() => cab.addAttachment(m.id, p), 'Dosya eklendi')
    }
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault(); setDrop(false)
    const paths = [...e.dataTransfer.files].map((f) => appApi.pathForFile(f)).filter(Boolean)
    if (paths.length) addFiles(paths)
  }
  const toggleInUse = () => {
    if (m.in_use) act(() => cab.setInUse(m.id, false), 'Kullanım bırakıldı')
    else setInUseForm(true)
  }
  const archive = async () => {
    setMenu(false)
    const text = activeBoxes.length ? `Dolapta hâlâ ${activeBoxes.length} kutusu var. Yine de arşive taşınsın mı? Kutular kayıtlı kalır.` : 'İlaç dolap listesinden kalkar; geçmişi ve belgeleri arşivde saklanır.'
    const ok = await fb.confirm({ title: 'Arşive taşı', text, confirm: 'Arşive taşı' })
    if (ok) act(() => cab.archiveMedicine(m.id), 'Arşive taşındı')
  }
  const remove = async () => {
    setMenu(false)
    const ok = await fb.confirm({ title: 'İlacı sil', text: `${m.name} ve tüm kutuları, geçmişi, fotoğrafları ve prospektüsleri kalıcı olarak silinecek. Saklamak istersen "Arşive taşı" kullan.`, confirm: 'Kalıcı sil', danger: true })
    if (ok) { const r = await act(() => cab.deleteMedicine(m.id), 'İlaç silindi'); if (r) onClose() }
  }
  const titckUrl = `https://www.titck.gov.tr/kubkt?search=${encodeURIComponent(m.name.split(/\s+/)[0])}`

  return (
    <aside className={`detail${drop ? ' drop' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDrop(true) } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDrop(false) }}
      onDrop={onDrop}>
      <div className="dhead">
        <div className="dhead-top">
          <Thumb med={m} size={52} />
          <div className="dhead-text">
            <h2>{m.name}</h2>
            <div className="sub">{medSubtitle(m) || 'Etkin madde girilmedi'}</div>
          </div>
          <button className="iconbtn" onClick={onClose} aria-label="Kapat" title="Kapat (Esc)"><X size={18} /></button>
        </div>
        <div className="dbadges">
          {m.archived_at ? <Badge tone="muted">Arşivde · {fmtDate(m.archived_at, false)}</Badge> : null}
          <Badge tone={toneClass(m.nearest_tone)}>{toneLabel(m.nearest_tone, m.nearest_expiry, m.nearest_days, m.nearest_reason)}</Badge>
          {m.in_use ? <Badge tone="accent" plain>Kullanıyorum{m.in_use_since ? ` · ${fmtDate(m.in_use_since, false)}` : ''}</Badge> : null}
          <span className="stock">{stockText(m)}</span>
        </div>
        <div className="actions">
          {m.archived_at ? (
            <button className="btn primary sm" onClick={() => act(() => cab.unarchiveMedicine(m.id), 'Dolaba geri alındı')}><ArchiveRestore size={14} /> Arşivden çıkar</button>
          ) : (
            <>
              <button className={`btn sm ${m.in_use ? 'accent-soft' : 'secondary'}`} onClick={toggleInUse}>{m.in_use ? <Check size={14} /> : null}{m.in_use ? 'Kullanıyorum' : 'Kullanıyorum olarak işaretle'}</button>
              <button className="btn secondary sm" onClick={() => setBoxForm({})}><Plus size={14} /> Kutu ekle</button>
            </>
          )}
          <button className="btn ghost sm" onClick={() => setEditing(true)}><Pencil size={14} /> Düzenle</button>
          <span className="menu-wrap">
            <button className="iconbtn" onClick={() => setMenu(!menu)} aria-label="Diğer işlemler"><MoreHorizontal size={18} /></button>
            {menu ? (
              <div className="menu" onMouseLeave={() => setMenu(false)}>
                {!m.archived_at ? <button onClick={archive}><Archive size={15} /> Arşive taşı</button> : null}
                <button className="danger" onClick={remove}><Trash2 size={15} /> Kalıcı sil</button>
              </div>
            ) : null}
          </span>
        </div>
      </div>

      <div className="dtabs" role="tablist">
        <button role="tab" className={tab === 'info' ? 'on' : ''} onClick={() => setTab('info')}>Bilgi</button>
        <button role="tab" className={tab === 'boxes' ? 'on' : ''} onClick={() => setTab('boxes')}>Kutular <span className="n">{activeBoxes.length}</span></button>
        <button role="tab" className={tab === 'docs' ? 'on' : ''} onClick={() => setTab('docs')}>Prospektüs <span className="n">{m.documents.length}</span></button>
        <button role="tab" className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>Geçmiş</button>
      </div>

      <div className="dbody">
        {tab === 'info' ? (
          <>
            <dl className="kv">
              <dt>Etkin madde</dt><dd>{m.active_ingredient || '—'}</dd>
              <dt>Güç · form</dt><dd>{[m.strength, m.form].filter(Boolean).join(' · ') || '—'}</dd>
              <dt>Kutu içeriği</dt><dd>{m.pack_size ? `${fmtNum(m.pack_size)} ${m.unit}` : `— (birim: ${m.unit})`}</dd>
              <dt>Konum</dt><dd>{m.location_path || '—'}</dd>
              <dt>Kategori</dt><dd>{m.category_path || '—'}</dd>
              <dt>Barkod</dt><dd className="mono">{m.barcode || '—'}</dd>
              <dt>Ruhsat sahibi</dt><dd>{m.manufacturer || '—'}</dd>
              <dt>ATC kodu</dt><dd className="mono">{m.atc_code || '—'}</dd>
              {m.in_use ? <><dt>Kullanım</dt><dd>{m.in_use_since ? `${fmtDate(m.in_use_since, false)}'den beri` : 'Kullanıyorum'}{m.in_use_reason ? ` · ${m.in_use_reason}` : ''}</dd></> : null}
              {m.rx_doctor || m.rx_number || m.rx_date ? <><dt>Reçete</dt><dd>{[m.rx_doctor, m.rx_type ? `${m.rx_type} reçete` : null, m.rx_number ? `No ${m.rx_number}` : null, m.rx_date ? fmtDate(m.rx_date, false) : null].filter(Boolean).join(' · ')}</dd></> : null}
              <dt>Kayıt</dt><dd>{fmtDate(m.created_at)}</dd>
            </dl>
            {m.notes ? <><p className="section-title">Notlar</p><div className="note-text">{m.notes}</div></> : null}
            <p className="section-title">Fotoğraflar ve dosyalar</p>
            {photos.length ? (
              <div className="photos">
                {photos.map((p) => (
                  <div key={p.id} className={`photo${p.id === m.cover_attachment_id ? ' cover' : ''}`} onClick={() => setLightbox(p.file_name)} role="button" tabIndex={0}>
                    <SafeImg file={p.file_name} fallback={<ImageIcon size={20} />} alt={p.original_name} />
                    <span className="ops">
                      <button className="iconbtn solid" onClick={(e) => { e.stopPropagation(); act(() => cab.setCover(m.id, p.id)) }} title="Kapak yap"><Star size={13} /></button>
                      <button className="iconbtn solid danger" onClick={(e) => { e.stopPropagation(); act(() => cab.removeAttachment(p.id), 'Fotoğraf silindi') }} title="Sil"><Trash2 size={13} /></button>
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
            {files.length ? (
              <div className="files">
                {files.map((f) => (
                  <div key={f.id} className="file">
                    <FileText size={15} />
                    <span className="n"><button className="link" onClick={() => appApi.openFile(f.file_name)}>{f.original_name}</button></span>
                    <span className="faint">{fmtSize(f.size)}</span>
                    <button className="iconbtn danger" onClick={() => act(() => cab.removeAttachment(f.id), 'Dosya silindi')} title="Sil"><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            ) : null}
            <button className="dropzone" onClick={async () => addFiles(await appApi.pickFiles('any'))}>
              <Upload size={15} /> Kutu fotoğrafı ya da reçete ekle · ya da buraya sürükle
            </button>
          </>
        ) : null}

        {tab === 'boxes' ? (
          <>
            {activeBoxes.length ? (
              <div className="boxes">
                {activeBoxes.map((b) => (
                  <BoxRow key={b.id} med={m} b={b} onEdit={() => setBoxForm({ box: b })} onOpen={() => setOpening(b)} onUse={() => setUsing(b)} />
                ))}
              </div>
            ) : (
              <Empty icon={<PackageOpen size={24} />} title="Dolapta kutusu yok">
                <p>Yeni bir kutu aldıysan ekle; SKT ve lot karekoddan da dolabilir.</p>
                {!m.archived_at ? <button className="btn primary" onClick={() => setBoxForm({})}><Plus size={15} /> Kutu ekle</button> : null}
              </Empty>
            )}
            {goneBoxes.length ? (
              <>
                <button className="btn ghost sm gone-toggle" onClick={() => setShowGone(!showGone)}>{showGone ? 'Gizle' : 'Göster'}: biten ve atılan kutular ({goneBoxes.length})</button>
                {showGone ? <div className="boxes">{goneBoxes.map((b) => <BoxRow key={b.id} med={m} b={b} onEdit={() => {}} onOpen={() => {}} onUse={() => {}} />)}</div> : null}
              </>
            ) : null}
          </>
        ) : null}

        {tab === 'docs' ? (
          <>
            {m.documents.length ? <div className="docs">{m.documents.map((d) => <DocRow key={d.id} d={d} />)}</div> : (
              <Empty icon={<FileText size={24} />} title="Prospektüs eklenmedi">
                <p>TİTCK'nin KÜB/KT portalından indirdiğin PDF'i buraya sürükle ya da seç. Türünü (KT / KÜB) dosya adından tahmin eder, sonra değiştirebilirsin.</p>
              </Empty>
            )}
            <div className="actions">
              <button className="btn secondary sm" onClick={async () => addFiles(await appApi.pickFiles('pdf'))}><Upload size={14} /> PDF ekle</button>
              <button className="btn ghost sm" onClick={() => appApi.openExternal(titckUrl)}><ExternalLink size={14} /> TİTCK portalında ara</button>
            </div>
          </>
        ) : null}

        {tab === 'history' ? (
          <div className="timeline">
            {m.movements.map((mv) => (
              <div key={mv.id} className="tl">
                <span className={`dot ${/eklendi|basladi|geri|cikti/.test(mv.type) ? 'plus' : /atildi|silindi/.test(mv.type) ? 'used' : /kullanildi|bitti|acildi/.test(mv.type) ? 'minus' : ''}`} />
                <span className="t">
                  <span>{MOVEMENT_LABEL[mv.type] || mv.type}{mv.note ? ` · ${mv.note}` : ''}</span>
                  <small>{fmtDate(mv.created_at)}</small>
                </span>
                <span className="q">{mv.quantity != null ? (mv.type === 'kullanildi' ? `−${fmtNum(mv.quantity)} ${m.unit}` : mv.type === 'kutu_eklendi' ? `+${fmtNum(mv.quantity)}` : fmtNum(mv.quantity)) : ''}</span>
              </div>
            ))}
          </div>
        ) : null}
        <Disclaimer compact />
      </div>

      {editing ? <MedicineForm med={m} onClose={() => setEditing(false)} /> : null}
      {boxForm ? <BoxForm med={m} box={boxForm.box} onClose={() => setBoxForm(null)} /> : null}
      {opening ? <OpenBoxForm med={m} box={opening} onClose={() => setOpening(null)} /> : null}
      {using ? <UseForm med={m} box={using} onClose={() => setUsing(null)} /> : null}
      {inUseForm ? <InUseForm med={m} onClose={() => setInUseForm(false)} /> : null}
      {lightbox ? (
        <div className="lightbox overlay" onMouseDown={() => setLightbox(null)}>
          <SafeImg file={lightbox} fallback={<ImageIcon size={40} />} alt="" />
        </div>
      ) : null}
    </aside>
  )
}
