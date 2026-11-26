import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, Plus, MapPin, Pill, Keyboard, Sparkles, Terminal, MousePointerClick, Archive, FileText } from 'lucide-react'
import { cab, useQuery, type Medicine, type MedicineFilter, type StatusFilter } from '../api'
import { Badge, Disclaimer, Empty, Thumb } from '../ui'
import { fmtNum, lastSegment, medSubtitle, stockText, toneClass, toneLabel } from '../format'
import { MedicineDetail } from './MedicineDetail'
import { MedicineForm } from './dialogs'

function MedRow({ m, selected, onClick }: { m: Medicine; selected: boolean; onClick: () => void }) {
  const sub = medSubtitle(m)
  const empty = m.closed_boxes + m.open_boxes === 0
  return (
    <button type="button" className={`itemrow${selected ? ' sel' : ''}${empty ? ' dim' : ''}`} onClick={onClick} data-id={m.id}>
      <Thumb med={m} />
      <span className="body">
        <span className="name">
          {m.name}
          {m.in_use ? <Badge tone="accent" plain>Kullanıyorum</Badge> : null}
        </span>
        <span className="meta">
          {sub ? <span>{sub}</span> : null}
          {m.location_path ? <span title={m.location_path}><MapPin size={12} />{lastSegment(m.location_path)}</span> : null}
          {m.doc_count ? <span title={`${m.doc_count} belge`}><FileText size={12} />{m.has_kt ? 'KT' : m.doc_count}</span> : null}
        </span>
      </span>
      <span className="qty">
        <b>{m.closed_boxes + m.open_boxes ? fmtNum(m.closed_boxes + m.open_boxes) : '—'}</b>
        <small>{empty ? 'stok yok' : stockText(m)}</small>
      </span>
      <span className="badges">
        <Badge tone={toneClass(m.nearest_tone)}>{toneLabel(m.nearest_tone, m.nearest_expiry, m.nearest_days, m.nearest_reason)}</Badge>
        {m.expired_boxes && m.nearest_tone !== 'bad' ? <Badge tone="bad">{m.expired_boxes} kutunun süresi geçti</Badge> : null}
      </span>
    </button>
  )
}

function Overview({ onFilter }: { onFilter: (s: StatusFilter) => void }) {
  const s = useQuery(() => cab.summary(), [])
  const d = s.data
  if (!d) return <aside className="detail" />
  return (
    <aside className="detail">
      <div className="overview">
        <h2>Dolabın durumu</h2>
        <div className="stats">
          <button className="stat" onClick={() => onFilter('all')}><b>{fmtNum(d.medicines)}</b><span>ilaç · {fmtNum(d.boxes)} kutu</span></button>
          <button className={`stat${d.in_use ? ' accent' : ''}`} onClick={() => onFilter('in_use')}><b>{fmtNum(d.in_use)}</b><span>kullanıyorum</span></button>
          <button className={`stat${d.expiring ? ' warn' : ''}`} onClick={() => onFilter('expiring')}><b>{fmtNum(d.expiring)}</b><span>{d.thresholds.skt_uyari_gun} gün içinde bitiyor</span></button>
          <button className={`stat${d.expired ? ' bad' : ''}`} onClick={() => onFilter('expired')}><b>{fmtNum(d.expired)}</b><span>süresi geçmiş kutusu olan</span></button>
          <button className="stat" onClick={() => onFilter('open')}><b>{fmtNum(d.open)}</b><span>açık kutusu olan</span></button>
          <button className="stat" onClick={() => onFilter('all')}><b>{fmtNum(d.without_leaflet)}</b><span>kullanma talimatı eksik</span></button>
        </div>
        <p className="section-title">İpuçları</p>
        <div className="tips">
          <div><MousePointerClick size={15} /><span>Bir ilaca tıkla: kutu ekle, kutuyu aç, tablet düş, prospektüs ekle.</span></div>
          <div><Keyboard size={15} /><span><b className="mono">Ctrl K</b> arama, <b className="mono">Ctrl N</b> yeni ilaç, <b className="mono">↑ ↓</b> listede gezin.</span></div>
          <div><Sparkles size={15} /><span>Claude'a kutu fotoğrafı, karekod ya da eczane fişi gönder; ilaçları ve SKT'leri o ekler.</span></div>
          <div><Terminal size={15} /><span>Komut satırından da erişilir: <span className="mono">npm run cli -- yardim</span></span></div>
        </div>
        <Disclaimer />
      </div>
    </aside>
  )
}

/** Liste + detay. Arşiv ekranı da bunu archived=true ile kullanır. */
export function CabinetBrowser({ archived = false, active = true, focus }: {
  archived?: boolean
  active?: boolean
  focus?: { id: number; n: number } | null
}) {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<StatusFilter>(archived ? 'archived' : 'all')
  const [sort, setSort] = useState<NonNullable<MedicineFilter['sort']>>(archived ? 'updated' : 'name')
  const [selected, setSelected] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => { const t = setTimeout(() => setSearch(query), 140); return () => clearTimeout(t) }, [query])
  useEffect(() => {
    if (!focus) return
    setSelected(focus.id)
    setQuery(''); setSearch('')
    if (!archived) setStatus('all')
    setTimeout(() => listRef.current?.querySelector(`[data-id="${focus.id}"]`)?.scrollIntoView({ block: 'nearest' }), 120)
  }, [focus?.n]) // eslint-disable-line react-hooks/exhaustive-deps

  const filter: MedicineFilter = { search, sort, status: archived ? 'archived' : status }
  const list = useQuery(() => cab.listMedicines(filter), [JSON.stringify(filter)])
  const summary = useQuery(() => (archived ? Promise.resolve(null) : cab.summary()), [archived])
  const items = useMemo(() => list.data?.items || [], [list.data])

  // Klavye: Ctrl+K arama, Ctrl+N yeni ilaç, ok tuşları seçim, Esc seçimi kaldır
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('.overlay')) return
      const typing = (e.target as HTMLElement)?.matches?.('input, textarea, select')
      if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select() }
      else if (e.ctrlKey && e.key.toLowerCase() === 'n' && !archived) { e.preventDefault(); setCreating(true) }
      else if (!typing && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
        e.preventDefault()
        const idx = items.findIndex((x) => x.id === selected)
        const next = e.key === 'ArrowDown' ? Math.min(items.length - 1, idx + 1) : Math.max(0, idx - 1)
        setSelected(items[next].id)
        listRef.current?.querySelector(`[data-id="${items[next].id}"]`)?.scrollIntoView({ block: 'nearest' })
      } else if (e.key === 'Escape' && !typing) setSelected(null)
      else if (e.key === 'Escape' && e.target === searchRef.current) { setQuery(''); searchRef.current?.blur() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, items, selected, archived])

  const c = summary.data
  const chips: { k: StatusFilter; label: string; n?: number; dot?: string }[] = [
    { k: 'all', label: 'Tümü', n: c?.medicines },
    { k: 'in_use', label: 'Kullanıyorum', n: c?.in_use, dot: 'accent' },
    { k: 'expiring', label: `${c?.thresholds.skt_uyari_gun ?? 90} gün içinde`, n: c?.expiring, dot: 'warn' },
    { k: 'expired', label: 'Süresi geçmiş', n: c?.expired, dot: 'bad' },
    { k: 'open', label: 'Açık kutu', n: c?.open },
    { k: 'empty', label: 'Stok yok', n: c?.empty }
  ]
  const filtered = !!(search || status !== 'all')

  return (
    <div className="browser">
      <div className="listpane">
        <div className="pane-head">
          <h1>{archived ? 'Arşiv' : 'Dolap'}</h1>
          <span className="sub">{archived ? 'Bitmiş ya da kullanılmayan ilaçlar; geçmişleri ve prospektüsleri saklanır' : list.data ? `${fmtNum(list.data.total)} ilaç` : ''}</span>
        </div>
        <div className="toolbar">
          <label className="search">
            <Search size={16} />
            <input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ara: ilaç adı, etkin madde, barkod, lot, not…" spellCheck={false} />
            {query ? <button className="iconbtn" style={{ width: 22, height: 22 }} onClick={() => setQuery('')} aria-label="Aramayı temizle">×</button> : <kbd>Ctrl K</kbd>}
          </label>
          <select className="input select-sm" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sıralama">
            <option value="name">Ada göre</option>
            <option value="expiry">SKT'ye göre</option>
            <option value="updated">Son değişen</option>
            <option value="created">Son eklenen</option>
          </select>
          {!archived ? <button className="btn primary" style={{ height: 40 }} onClick={() => setCreating(true)}><Plus size={16} /> İlaç ekle</button> : null}
        </div>
        {!archived ? (
          <div className="chips">
            {chips.map((ch) => (
              <button key={ch.k} className={`chip${status === ch.k ? ' on' : ''}${ch.dot ? ` ${ch.dot}-dot` : ''}`} onClick={() => setStatus(status === ch.k && ch.k !== 'all' ? 'all' : ch.k)}>
                {ch.label}{ch.n !== undefined ? <span className="n">{fmtNum(ch.n)}</span> : null}
              </button>
            ))}
          </div>
        ) : null}
        <div className="listwrap" ref={listRef}>
          {items.length ? (
            <div className="list">
              {items.map((m) => <MedRow key={m.id} m={m} selected={m.id === selected} onClick={() => setSelected(m.id === selected ? null : m.id)} />)}
            </div>
          ) : !list.loading ? (
            archived ? (
              <Empty icon={<Archive size={26} />} title={search ? 'Eşleşen ilaç yok' : 'Arşiv boş'}>
                <p>Kutuları biten ya da artık kullanmadığın ilaçları detay panelindeki "Arşive taşı" ile buraya alabilirsin.</p>
              </Empty>
            ) : filtered ? (
              <Empty icon={<Search size={26} />} title="Eşleşen ilaç yok">
                <p>Aramayı ya da filtreyi değiştir. Arama Türkçe harflere ve büyük/küçük harfe duyarlı değildir.</p>
              </Empty>
            ) : (
              <Empty icon={<Pill size={26} />} title="Dolap boş">
                <p>"İlaç ekle" ile elle ekle ya da Claude'a kutu fotoğrafı, karekod veya eczane fişi gönder; toplu ekler.</p>
                <button className="btn primary" onClick={() => setCreating(true)}><Plus size={15} /> İlaç ekle</button>
              </Empty>
            )
          ) : null}
          {items.length && filtered ? <div className="list-foot">{fmtNum(items.length)} ilaç</div> : null}
        </div>
      </div>
      {selected ? (
        <MedicineDetail key={selected} id={selected} onClose={() => setSelected(null)} />
      ) : archived ? (
        <aside className="detail"><Empty icon={<MousePointerClick size={24} />} title="Bir ilaç seç"><p>Geçmişi ve belgeleri burada görünür.</p></Empty></aside>
      ) : (
        <Overview onFilter={setStatus} />
      )}
      {creating ? <MedicineForm onClose={() => setCreating(false)} onSaved={(m) => setSelected(m.id)} /> : null}
    </div>
  )
}
