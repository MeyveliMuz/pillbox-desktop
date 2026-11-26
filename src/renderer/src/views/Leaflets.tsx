import { useEffect, useMemo, useRef, useState } from 'react'
import { Search, FileSearch, ExternalLink, ArrowRight } from 'lucide-react'
import { appApi, cab, useQuery, type DocKind, type SearchHit } from '../api'
import { Disclaimer, Empty, Segmented } from '../ui'
import { DOC_LABEL, fmtNum, splitSnippet } from '../format'

function Snippet({ text }: { text: string }) {
  return <p className="snippet">{splitSnippet(text).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>))}</p>
}

const EXAMPLES = ['parasetamol', 'uyuşukluk', '"araç ve makine"', 'hamilelik', 'buzdolabında']

export function LeafletSearch({ onOpen }: { onOpen: (medicineId: number) => void }) {
  const [query, setQuery] = useState('')
  const [q, setQ] = useState('')
  const [kind, setKind] = useState<'all' | DocKind>('all')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => { const t = setTimeout(() => setQ(query.trim()), 200); return () => clearTimeout(t) }, [query])
  useEffect(() => { inputRef.current?.focus() }, [])
  const summary = useQuery(() => cab.summary(), [])
  const res = useQuery(() => (q ? cab.searchDocuments(q, { kind: kind === 'all' ? undefined : kind, limit: 200 }) : Promise.resolve(null)), [q, kind])

  // Sonuçları ilaca göre grupla (en iyi eşleşen ilaç önce)
  const groups = useMemo(() => {
    const map = new Map<number, { id: number; name: string; ingredient: string | null; hits: SearchHit[] }>()
    for (const h of res.data?.results || []) {
      if (!map.has(h.medicine_id)) map.set(h.medicine_id, { id: h.medicine_id, name: h.medicine_name, ingredient: h.active_ingredient, hits: [] })
      map.get(h.medicine_id)!.hits.push(h)
    }
    return [...map.values()]
  }, [res.data])
  const s = summary.data

  return (
    <div className="page">
      <div className="page-inner wide">
        <div className="page-head">
          <div>
            <h1>Prospektüslerde ara</h1>
            <p className="muted">Dolaptaki ilaçların kullanma talimatı (KT) ve kısa ürün bilgisi (KÜB) metinlerinde arar. Türkçe harf ve büyük/küçük harf fark etmez; tam ifade için tırnak kullan.</p>
          </div>
        </div>
        <div className="toolbar flat">
          <label className="search big">
            <Search size={18} />
            <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder='Örnek: uyuşukluk · parasetamol · "araç ve makine"' spellCheck={false} />
            {query ? <button className="iconbtn" style={{ width: 22, height: 22 }} onClick={() => setQuery('')} aria-label="Temizle">×</button> : null}
          </label>
          <Segmented value={kind} onChange={setKind} options={[{ value: 'all', label: 'Tümü' }, { value: 'KT', label: 'KT' }, { value: 'KUB', label: 'KÜB' }]} />
        </div>
        {s ? <p className="faint small">{fmtNum(s.indexed_documents)} / {fmtNum(s.documents)} belge aranabilir durumda.</p> : null}

        {!q ? (
          s && s.indexed_documents === 0 ? (
            <Empty icon={<FileSearch size={26} />} title="Aranabilir prospektüs yok">
              <p>Bir ilacın Prospektüs sekmesinden PDF eklediğinde metni kendiliğinden çıkarılır ve burada aranabilir. Taranmış (fotoğraf) PDF'lerde metin olmadığı için arama yapılamaz.</p>
            </Empty>
          ) : (
            <div className="examples">
              <span className="faint">Örnek aramalar:</span>
              {EXAMPLES.map((e) => <button key={e} className="chip" onClick={() => setQuery(e)}>{e}</button>)}
            </div>
          )
        ) : res.error ? (
          <p className="bad-text">{res.error}</p>
        ) : res.data && !res.data.total ? (
          <Empty icon={<Search size={26} />} title="Eşleşme yok"><p>Başka bir kelime dene ya da kelimenin başını yaz (ör. "uyuş").</p></Empty>
        ) : res.data ? (
          <>
            <p className="muted">{fmtNum(res.data.medicines)} ilaçta {fmtNum(res.data.total)} sayfa{res.data.total >= 200 ? ' (ilk 200)' : ''}</p>
            <div className="hitgroups">
              {groups.map((g) => (
                <section key={g.id} className="hitgroup">
                  <header>
                    <button className="link-row" onClick={() => onOpen(g.id)}><b>{g.name}</b>{g.ingredient ? <span className="muted"> · {g.ingredient}</span> : null}<ArrowRight size={14} /></button>
                  </header>
                  {g.hits.map((h) => (
                    <div key={h.page_id} className="hit">
                      <span className={`docic sm k-${h.kind}`}>{DOC_LABEL[h.kind]}</span>
                      <div className="hit-main">
                        <Snippet text={h.snippet} />
                        <small className="faint">Sayfa {h.page} · {h.original_name}</small>
                      </div>
                      <button className="iconbtn" onClick={() => appApi.openFile(h.file_name)} title="PDF'i aç"><ExternalLink size={15} /></button>
                    </div>
                  ))}
                </section>
              ))}
            </div>
          </>
        ) : null}
        <Disclaimer />
      </div>
    </div>
  )
}
