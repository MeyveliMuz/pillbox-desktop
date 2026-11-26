import { useState } from 'react'
import { CalendarCheck, Trash2, CircleCheck, MapPin, ArrowRight } from 'lucide-react'
import { cab, useQuery, type ExpiryBox, type Tone } from '../api'
import { Badge, Disclaimer, Empty, useAction, useFeedback } from '../ui'
import { STATE_LABEL, fmtDate, fmtExpiry, fmtNum, lastSegment, toneLabel } from '../format'

const GROUPS: { tone: Tone; title: (d: { uyari: number; yakin: number }) => string }[] = [
  { tone: 'bad', title: () => 'Süresi geçmiş' },
  { tone: 'soon', title: (d) => `${d.yakin} gün içinde` },
  { tone: 'warn', title: (d) => `${d.uyari} gün içinde` },
  { tone: 'ok', title: (d) => `${d.uyari} günden sonra` },
  { tone: 'none', title: () => 'SKT girilmemiş' }
]

function Row({ b, onOpen }: { b: ExpiryBox; onOpen: () => void }) {
  const act = useAction()
  const fb = useFeedback()
  const discard = async () => {
    const ok = await fb.confirm({ title: 'Kutuyu attım', text: `${b.medicine_name}${b.lot_no ? ` · Lot ${b.lot_no}` : ''} dolaptan çıkarılacak. Kayıt geçmişte "atıldı" olarak kalır.`, confirm: 'Attım' })
    if (ok) act(() => cab.discardBox(b.id), 'Kutu atıldı olarak işaretlendi')
  }
  return (
    <div className={`exprow t-${b.tone}`}>
      <span className="exp-date mono">
        <b>{b.effective_expiry ? fmtExpiry(b.effective_expiry) : '—'}</b>
        <small>{b.expiry_reason === 'acilis' ? 'açılış süresi' : 'kutudaki SKT'}</small>
      </span>
      <button className="exp-main link-row" onClick={onOpen} title="Dolapta aç">
        <span className="name">{b.medicine_name}{b.in_use ? <Badge tone="accent" plain>Kullanıyorum</Badge> : null}</span>
        <span className="meta">
          <span>{STATE_LABEL[b.state]} kutu{b.state === 'acik' && b.remaining != null ? ` · ${fmtNum(b.remaining)} ${b.unit} kaldı` : ''}</span>
          {b.lot_no ? <span className="mono">Lot {b.lot_no}</span> : null}
          {b.location_path ? <span><MapPin size={12} />{lastSegment(b.location_path)}</span> : null}
          {b.expiry_reason === 'acilis' ? <span>Açılış {fmtDate(b.opened_at, false)} + {b.days_after_opening} gün</span> : null}
        </span>
      </button>
      <Badge tone={b.tone === 'none' ? 'muted' : b.tone}>{toneLabel(b.tone, b.effective_expiry, b.days_left, b.expiry_reason)}</Badge>
      <span className="exp-actions">
        <button className="iconbtn" onClick={() => act(() => cab.finishBox(b.id), 'Kutu bitti olarak işaretlendi')} title="Bitti (kullanıldı)"><CircleCheck size={16} /></button>
        <button className={`btn sm ${b.tone === 'bad' ? 'danger' : 'ghost'}`} onClick={discard}><Trash2 size={14} /> Attım</button>
        <button className="iconbtn" onClick={onOpen} title="Dolapta aç"><ArrowRight size={16} /></button>
      </span>
    </div>
  )
}

export function ExpiryView({ onOpen }: { onOpen: (medicineId: number) => void }) {
  const [all, setAll] = useState(false)
  const q = useQuery(() => cab.expiryList({ includeOk: all }), [all])
  const d = q.data
  const th = d ? { uyari: d.thresholds.skt_uyari_gun, yakin: d.thresholds.skt_yakin_gun } : { uyari: 90, yakin: 30 }
  return (
    <div className="page">
      <div className="page-inner wide">
        <div className="page-head">
          <div>
            <h1>SKT takvimi</h1>
            <p className="muted">Dolaptaki kutular, fiilen bitecekleri güne göre sıralı. Açılmış şişe ve tüplerde "açıldıktan sonra N gün" süresi kutudaki SKT'den önce gelirse o esas alınır. Bugün: {d ? fmtDate(d.today, false) : ''}</p>
          </div>
          <label className="check">
            <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
            <span>Tüm kutuları göster</span>
          </label>
        </div>
        {d && !d.items.length ? (
          <Empty icon={<CalendarCheck size={26} />} title={all ? 'Dolapta kutu yok' : `${th.uyari} gün içinde bitecek kutu yok`}>
            <p>Süresi geçen ya da yaklaşan bir kutu olduğunda burada görünür. Eşikleri Ayarlar'dan değiştirebilirsin.</p>
          </Empty>
        ) : null}
        {d ? GROUPS.map((g) => {
          const rows = d.items.filter((b) => b.tone === g.tone)
          if (!rows.length) return null
          return (
            <section key={g.tone} className="expgroup">
              <h2 className={`gt t-${g.tone}`}>{g.title(th)} <span className="n">{rows.length}</span></h2>
              <div className="explist">{rows.map((b) => <Row key={b.id} b={b} onOpen={() => onOpen(b.medicine_id)} />)}</div>
            </section>
          )
        }) : null}
        <Disclaimer />
      </div>
    </div>
  )
}
