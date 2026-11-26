import { useEffect, useState } from 'react'
import { Pill, CalendarClock, FileSearch, Archive, Settings as SettingsIcon } from 'lucide-react'
import { appApi, cab, useQuery, type Settings } from './api'
import { FeedbackProvider, LogoMark } from './ui'
import { CabinetBrowser } from './views/Cabinet'
import { ExpiryView } from './views/Expiry'
import { LeafletSearch } from './views/Leaflets'
import { SettingsView } from './views/Settings'

type View = 'cabinet' | 'expiry' | 'leaflets' | 'archive' | 'settings'

const NAV: { id: View; label: string; icon: typeof Pill }[] = [
  { id: 'cabinet', label: 'Dolap', icon: Pill },
  { id: 'expiry', label: 'SKT takvimi', icon: CalendarClock },
  { id: 'leaflets', label: 'Prospektüslerde ara', icon: FileSearch },
  { id: 'archive', label: 'Arşiv', icon: Archive }
]
const ALL: View[] = ['cabinet', 'expiry', 'leaflets', 'archive', 'settings']

function applyTheme(theme: Settings['theme']) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
}

export function App() {
  const [view, setView] = useState<View>('cabinet')
  const [theme, setTheme] = useState<Settings['theme']>('light')
  const [focus, setFocus] = useState<{ id: number; n: number } | null>(null)
  const summary = useQuery(() => cab.summary(), [])

  useEffect(() => {
    appApi.getSettings().then((s) => { setTheme(s.theme); applyTheme(s.theme) })
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setTheme((t) => { applyTheme(t); return t })
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  // Ctrl+1..5 ile ekranlar arası geçiş
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || document.querySelector('.overlay')) return
      const n = Number(e.key)
      if (n >= 1 && n <= 5) { e.preventDefault(); setView(ALL[n - 1]) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const changeTheme = (t: Settings['theme']) => {
    setTheme(t)
    applyTheme(t)
    appApi.setTheme(t)
  }
  /** Başka bir ekrandan (SKT takvimi, prospektüs araması) bir ilacı dolapta açar. */
  const openMedicine = (id: number, archived = false) => {
    setFocus({ id, n: Date.now() })
    setView(archived ? 'archive' : 'cabinet')
  }
  const s = summary.data
  const alarm = s ? s.expired + s.expiring_soon : 0
  const current = [...NAV, { id: 'settings' as View, label: 'Ayarlar' }].find((n) => n.id === view)

  return (
    <FeedbackProvider>
      <div className="app">
        <header className="titlebar">
          <span className="logo"><LogoMark /></span>
          <span className="title">Ecza Dolabı</span>
          <span className="crumb">/ {current?.label}</span>
        </header>
        <div className="shell">
          <nav className="rail" aria-label="Ana menü">
            {NAV.map((n, i) => (
              <button key={n.id} className={`rail-btn${view === n.id ? ' on' : ''}`} onClick={() => setView(n.id)} aria-label={n.label} aria-current={view === n.id ? 'page' : undefined}>
                <n.icon size={20} strokeWidth={1.8} />
                {n.id === 'expiry' && alarm ? <span className="dot" title={`${s!.expired} ilacın süresi geçmiş, ${s!.expiring_soon} ilaç ${s!.thresholds.skt_yakin_gun} gün içinde bitiyor`}>{alarm}</span> : null}
                <span className="tip">{n.label} <span className="faint mono">Ctrl {i + 1}</span></span>
              </button>
            ))}
            <span className="spacer" />
            <button className={`rail-btn${view === 'settings' ? ' on' : ''}`} onClick={() => setView('settings')} aria-label="Ayarlar">
              <SettingsIcon size={20} strokeWidth={1.8} />
              <span className="tip">Ayarlar <span className="faint mono">Ctrl 5</span></span>
            </button>
          </nav>
          <main className="view">
            {/* Dolap ekranı gizlense de açık kalır; arama ve seçim kaybolmaz */}
            <div className="view" style={{ display: view === 'cabinet' ? 'grid' : 'none' }}>
              <CabinetBrowser active={view === 'cabinet'} focus={view === 'cabinet' ? focus : null} />
            </div>
            {view === 'archive' ? <CabinetBrowser archived active focus={focus} /> : null}
            {view === 'expiry' ? <ExpiryView onOpen={openMedicine} /> : null}
            {view === 'leaflets' ? <LeafletSearch onOpen={openMedicine} /> : null}
            {view === 'settings' ? <SettingsView theme={theme} onTheme={changeTheme} /> : null}
          </main>
        </div>
      </div>
    </FeedbackProvider>
  )
}
