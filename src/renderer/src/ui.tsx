import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode, type ImgHTMLAttributes } from 'react'
import { Pill, X, CircleCheck, TriangleAlert, Info } from 'lucide-react'
import { fileUrl, type Medicine } from './api'

// ------------------------------------------------------------------ ikonlar ve küçük parçalar

export function LogoMark({ size = 26 }: { size?: number }) {
  return (
    <span className="logo-mark" style={{ width: size, height: size }} aria-hidden="true">
      <Pill size={size * 0.6} strokeWidth={2} />
    </span>
  )
}

/** Fotoğraf gösterir; dosya açılamazsa (silinmiş/bozuk) yerine verilen yedeği çizer. */
export function SafeImg({ file, fallback, ...rest }: { file: string; fallback: ReactNode } & Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'>) {
  const [broken, setBroken] = useState<string | null>(null)
  if (broken === file) return <>{fallback}</>
  return <img src={fileUrl(file)} onError={() => setBroken(file)} {...rest} />
}

export function Thumb({ med, size }: { med: Pick<Medicine, 'cover_file' | 'nearest_tone'>; size?: number }) {
  const style = size ? { width: size, height: size } : undefined
  const icon = <Pill size={size ? Math.round(size * 0.45) : 21} strokeWidth={1.8} />
  return (
    <span className={`thumb t-${med.nearest_tone}`} style={style}>
      {med.cover_file ? <SafeImg file={med.cover_file} fallback={icon} alt="" loading="lazy" draggable={false} /> : icon}
    </span>
  )
}

export type BadgeTone = 'ok' | 'warn' | 'soon' | 'bad' | 'muted' | 'accent'

export function Badge({ tone, children, plain, title }: { tone: BadgeTone; children: ReactNode; plain?: boolean; title?: string }) {
  return <span className={`badge ${tone}${plain ? ' plain' : ''}`} title={title}>{children}</span>
}

/** Uygulamanın kayıt amaçlı olduğunu hatırlatan kısa not. */
export function Disclaimer({ compact }: { compact?: boolean }) {
  return (
    <div className={`disclaimer${compact ? ' compact' : ''}`}>
      <Info size={14} />
      <span>Kayıt amaçlıdır. Doz önerisi ve ilaç etkileşimi analizi yapmaz; prospektüsü ve hekimini esas al.</span>
    </div>
  )
}

// ------------------------------------------------------------------ form parçaları

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={`field ${className || ''}`}>
      <span>{label}{hint ? <em> · {hint}</em> : null}</span>
      {children}
    </label>
  )
}

export function Segmented<T extends string>({ value, onChange, options, full }: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: ReactNode }[]
  full?: boolean
}) {
  return (
    <div className={`seg${full ? ' full' : ''}`} role="radiogroup">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={value === o.value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="ic">{icon}</div>
      <h3>{title}</h3>
      {children}
    </div>
  )
}

// ------------------------------------------------------------------ pencere (modal)

export function Modal({ title, onClose, children, footer, size, onSubmit }: {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'lg'
  onSubmit?: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  const body = (
    <>
      <header><h3>{title}</h3><button type="button" className="iconbtn" onClick={onClose} aria-label="Kapat"><X size={18} /></button></header>
      <div className="content">{children}</div>
      {footer ? <footer>{footer}</footer> : null}
    </>
  )
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      {onSubmit ? (
        <form className={`dialog ${size || ''}`} role="dialog" aria-modal="true" aria-label={title} onSubmit={(e) => { e.preventDefault(); onSubmit() }}>{body}</form>
      ) : (
        <div className={`dialog ${size || ''}`} role="dialog" aria-modal="true" aria-label={title}>{body}</div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ bildirimler ve onay

interface ToastMsg { id: number; text: string; error?: boolean }
interface ConfirmReq { title: string; text: ReactNode; confirm: string; danger?: boolean; resolve: (v: boolean) => void }

const FeedbackCtx = createContext<{
  ok: (text: string) => void
  error: (text: string) => void
  confirm: (o: { title: string; text: ReactNode; confirm?: string; danger?: boolean }) => Promise<boolean>
} | null>(null)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastMsg[]>([])
  const [req, setReq] = useState<ConfirmReq | null>(null)
  const nextId = useRef(1)
  const push = useCallback((text: string, error?: boolean) => {
    const id = nextId.current++
    setToasts((t) => [...t, { id, text, error }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), error ? 6500 : 3200)
  }, [])
  const api = useRef({
    ok: (text: string) => push(text),
    error: (text: string) => push(text, true),
    confirm: (o: { title: string; text: ReactNode; confirm?: string; danger?: boolean }) =>
      new Promise<boolean>((resolve) => setReq({ confirm: 'Onayla', ...o, resolve }))
  }).current
  const close = (v: boolean) => { req?.resolve(v); setReq(null) }
  return (
    <FeedbackCtx.Provider value={api}>
      {children}
      {req ? (
        <Modal title={req.title} size="sm" onClose={() => close(false)} onSubmit={() => close(true)}
          footer={<>
            <button type="button" className="btn ghost" onClick={() => close(false)}>Vazgeç</button>
            <button type="submit" className={`btn ${req.danger ? 'danger-solid' : 'primary'}`} autoFocus>{req.confirm}</button>
          </>}>
          <p>{req.text}</p>
        </Modal>
      ) : null}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.error ? ' error' : ''}`}>
            {t.error ? <TriangleAlert size={16} color="var(--bad)" /> : <CircleCheck size={16} color="var(--ok)" />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </FeedbackCtx.Provider>
  )
}

export function useFeedback() {
  const ctx = useContext(FeedbackCtx)
  if (!ctx) throw new Error('FeedbackProvider eksik')
  return ctx
}

/** Bir işlemi çalıştırır; hata olursa kırmızı bildirim, başarılıysa (mesaj verildiyse) yeşil bildirim gösterir. */
export function useAction() {
  const fb = useFeedback()
  return useCallback(async <T,>(fn: () => Promise<T>, okText?: string | ((r: T) => string)): Promise<T | undefined> => {
    try {
      const r = await fn()
      if (okText) fb.ok(typeof okText === 'function' ? okText(r) : okText)
      return r
    } catch (err) {
      fb.error(err instanceof Error ? err.message : String(err))
      return undefined
    }
  }, [fb])
}
