import { useEffect, useState } from 'react'
import { FolderOpen, HardDriveDownload, ArrowRightLeft, FolderInput, Moon, Sun, Monitor, Copy, Pencil, Trash2, Plus, Check, X } from 'lucide-react'
import { appApi, cab, useQuery, type Settings, type TreeNode } from '../api'
import { Disclaimer, Field, Segmented, useAction, useFeedback } from '../ui'

/** Konum ve kategori listesi: yeniden adlandır, sil, ekle. */
function NodeList({ kind }: { kind: 'locations' | 'categories' }) {
  const q = useQuery(() => (kind === 'locations' ? cab.getLocations() : cab.getCategories()), [kind])
  const act = useAction()
  const fb = useFeedback()
  const [edit, setEdit] = useState<{ id: number; name: string } | null>(null)
  const [adding, setAdding] = useState('')
  const api = kind === 'locations'
    ? { create: cab.createLocation, update: cab.updateLocation, remove: cab.deleteLocation }
    : { create: cab.createCategory, update: cab.updateCategory, remove: cab.deleteCategory }
  const remove = async (n: TreeNode) => {
    const ok = await fb.confirm({ title: 'Sil', text: `"${n.path}" silinecek.${n.item_count ? ` Buradaki ${n.item_count} ilaç ${n.parent_id ? 'bir üst seviyeye' : 'konumsuz/kategorisiz'} kalır.` : ''}`, confirm: 'Sil', danger: true })
    if (ok) act(() => api.remove(n.id), 'Silindi')
  }
  const save = async () => {
    if (!edit) return
    const r = await act(() => api.update(edit.id, { name: edit.name }), 'Kaydedildi')
    if (r) setEdit(null)
  }
  const add = async () => {
    if (!adding.trim()) return
    const r = await act(() => api.create({ name: adding.trim() }), 'Eklendi')
    if (r) setAdding('')
  }
  return (
    <div className="nodelist">
      {(q.data || []).map((n) => (
        <div key={n.id} className="noderow" style={{ paddingLeft: 10 + n.depth * 18 }}>
          {edit?.id === n.id ? (
            <>
              <input className="input sm" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEdit(null) }} autoFocus />
              <button className="iconbtn" onClick={save} title="Kaydet"><Check size={15} /></button>
              <button className="iconbtn" onClick={() => setEdit(null)} title="Vazgeç"><X size={15} /></button>
            </>
          ) : (
            <>
              <span className="nm">{n.name}</span>
              <span className="cnt mono">{n.total_count || ''}</span>
              <button className="iconbtn" onClick={() => setEdit({ id: n.id, name: n.name })} title="Yeniden adlandır"><Pencil size={14} /></button>
              <button className="iconbtn danger" onClick={() => remove(n)} title="Sil"><Trash2 size={14} /></button>
            </>
          )}
        </div>
      ))}
      {q.data && !q.data.length ? <p className="faint small">{kind === 'locations' ? 'Henüz konum yok. İlaç eklerken "Banyo dolabı / Üst raf" gibi yazınca kendiliğinden oluşur.' : 'Kategori yok.'}</p> : null}
      <div className="noderow add">
        <input className="input sm" value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} placeholder={kind === 'locations' ? 'Yeni konum (ör. Mutfak dolabı)' : 'Yeni kategori'} />
        <button className="btn secondary sm" onClick={add} disabled={!adding.trim()}><Plus size={14} /> Ekle</button>
      </div>
    </div>
  )
}

function Thresholds() {
  const q = useQuery(() => cab.getSettings(), [])
  const act = useAction()
  const [uyari, setUyari] = useState('')
  const [yakin, setYakin] = useState('')
  useEffect(() => { if (q.data) { setUyari(String(q.data.skt_uyari_gun)); setYakin(String(q.data.skt_yakin_gun)) } }, [q.data])
  const dirty = q.data && (String(q.data.skt_uyari_gun) !== uyari || String(q.data.skt_yakin_gun) !== yakin)
  return (
    <>
      <div className="threshold-scale">
        <span className="t-bad">Geçmiş</span>
        <span className="t-soon">≤ {yakin || '?'} gün</span>
        <span className="t-warn">≤ {uyari || '?'} gün</span>
        <span className="t-ok">daha uzun</span>
      </div>
      <div className="grid3">
        <Field label="Turuncu (çok yakın)" hint="gün"><input className="input mono" type="number" min={1} value={yakin} onChange={(e) => setYakin(e.target.value)} /></Field>
        <Field label="Sarı (yaklaşıyor)" hint="gün"><input className="input mono" type="number" min={2} value={uyari} onChange={(e) => setUyari(e.target.value)} /></Field>
        <div className="field-end">
          <button className="btn primary" disabled={!dirty} onClick={() => act(() => cab.setSettings({ skt_uyari_gun: Number(uyari), skt_yakin_gun: Number(yakin) }), 'Eşikler kaydedildi')}>Kaydet</button>
        </div>
      </div>
    </>
  )
}

export function SettingsView({ theme, onTheme }: { theme: Settings['theme']; onTheme: (t: Settings['theme']) => void }) {
  const s = useQuery(() => appApi.getSettings(), [])
  const [lastBackup, setLastBackup] = useState<string | null>(null)
  const run = useAction()
  const fb = useFeedback()
  const paths = s.data?.paths

  const move = async (copy: boolean) => {
    const ok = await fb.confirm({
      title: copy ? 'Verileri taşı' : 'Başka klasördeki dolabı aç',
      text: copy
        ? 'Seçeceğin klasöre veritabanının ve eklerin bir kopyası yazılır, uygulama oradan çalışmaya devam eder. Eski klasör silinmez, yedek olarak kalır. OneDrive ya da Dropbox klasörü seçersen veriler kendiliğinden buluta yedeklenir.'
        : 'Seçeceğin klasörde ecza.db varsa o açılır, yoksa orada boş bir dolap başlar. Şu anki veriler yerinde kalır.',
      confirm: 'Klasör seç'
    })
    if (!ok) return
    const r = await run(() => appApi.changeDataDir(copy))
    if (r) { fb.ok(`Veri klasörü: ${r.dataDir}`); s.reload() }
  }
  const copyCmd = async (text: string) => {
    try { await navigator.clipboard.writeText(text); fb.ok('Kopyalandı') } catch { fb.error('Kopyalanamadı') }
  }

  return (
    <div className="page">
      <div className="page-inner">
        <h1>Ayarlar</h1>

        <section className="panel">
          <h2>Görünüm</h2>
          <div><Segmented value={theme} onChange={onTheme} options={[
            { value: 'light', label: <><Sun size={14} /> Açık</> },
            { value: 'dark', label: <><Moon size={14} /> Koyu</> },
            { value: 'system', label: <><Monitor size={14} /> Windows'a uy</> }
          ]} /></div>
        </section>

        <section className="panel">
          <h2>SKT uyarı eşikleri</h2>
          <p>Kutunun bitmesine kalan gün sayısına göre renk değişir. Açılmış kutularda "açıldıktan sonra N gün" süresi kutudaki SKT'den önce dolarsa o esas alınır.</p>
          <Thresholds />
        </section>

        <section className="panel">
          <h2>Konumlar</h2>
          <p>İlacın durduğu yer. Alt konum için ilaç formunda "Banyo dolabı / Üst raf" yazman yeterli.</p>
          <NodeList kind="locations" />
        </section>

        <section className="panel">
          <h2>Kategoriler</h2>
          <NodeList kind="categories" />
        </section>

        <section className="panel">
          <h2>Veri klasörü</h2>
          <p>Tüm kayıtlar tek bir dosyada (<span className="mono">ecza.db</span>), fotoğraf ve prospektüsler yanındaki <span className="mono">ekler</span> klasöründe durur. Elektronik Envanter'den ayrı bir klasördür. Bu klasörü kopyalamak tam yedek almak demektir.</p>
          <div className="pathbox">{paths?.dataDir || '…'}</div>
          <div className="actions">
            <button className="btn secondary" onClick={() => appApi.openDataDir()}><FolderOpen size={15} /> Klasörü aç</button>
            <button className="btn secondary" onClick={() => move(true)}><ArrowRightLeft size={15} /> Verileri başka klasöre taşı</button>
            <button className="btn ghost" onClick={() => move(false)}><FolderInput size={15} /> Başka klasördeki dolabı aç</button>
          </div>
        </section>

        <section className="panel">
          <h2>Yedekleme</h2>
          <p>Yedek, veritabanının tutarlı bir kopyasını ve tüm ekleri tarihli bir klasöre yazar. Uygulama açıkken de güvenle alınır.</p>
          <div className="actions">
            <button className="btn primary" onClick={async () => { const d = await run(() => appApi.backup(false), 'Yedek alındı'); if (d) setLastBackup(d) }}><HardDriveDownload size={15} /> Şimdi yedekle</button>
            <button className="btn secondary" onClick={async () => { const d = await run(() => appApi.backup(true)); if (d) { setLastBackup(d); fb.ok('Yedek alındı') } }}>Başka klasöre yedekle…</button>
          </div>
          {lastBackup ? <div className="pathbox">{lastBackup}</div> : paths ? <span className="faint small">Varsayılan yedek yeri: <span className="mono">{paths.backupsDir}</span></span> : null}
        </section>

        <section className="panel">
          <h2>Claude ile otomatik ekleme</h2>
          <p>Claude Code'a ilaç kutularının fotoğrafını, karekodun yakın çekimini, eczane fişini ya da "2 kutu Parol, SKT 08/2027" gibi bir yazı gönder. Önce sana bir liste gösterir, onaylarsan önce deneme, sonra gerçek ekleme yapar. Aynı barkodlu ilaç varsa yeni kayıt açmak yerine kutuyu ona ekler; aynı seri numaralı kutuyu iki kez eklemez. Uygulama açıkken eklenenler birkaç saniye içinde ekrana gelir.</p>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div className="pathbox" style={{ flex: 1 }}>npm run cli -- yardim</div>
            <button className="iconbtn" title="Kopyala" onClick={() => copyCmd('npm run cli -- yardim')}><Copy size={15} /></button>
          </div>
        </section>

        <section className="panel">
          <h2>Hakkında</h2>
          <p>Ecza Dolabı {s.data?.version || ''} · Ev ecza dolabı kaydı. Veriler sadece bu bilgisayarda, seçtiğin klasörde durur; hiçbir yere gönderilmez.</p>
          <Disclaimer />
        </section>
      </div>
    </div>
  )
}
