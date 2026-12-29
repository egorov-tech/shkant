import { orderByN, type Module, type Order, type Part } from './model'
import type { State } from './shop'

const INK = '#1d2b30'
const TINT = [0, 0.28, 0.58, 1, 1, 1]

/** Штриховка проблемных деталей: одна на страницу, размеры в миллиметрах чертежа */
export const Defs = () => (
  <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
    <defs>
      <pattern id="stuck" width="90" height="90" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="90" height="90" fill="#fff" /><rect width="34" height="90" fill="#c6281f" />
      </pattern>
    </defs>
  </svg>
)

function Shape({ m, s, H, hot }: { m: Module; s: State; H: number; hot?: string }) {
  const order = orderByN.get(m.order)!
  const st = m.parts.map(p => s.parts[p.id]!)
  const built = st.every(p => p.stage >= 4 && !p.problem), packed = built && st.every(p => p.stage === 5)
  return (
    <g>
      {m.parts.map((p, i) => {
        const { stage, problem } = st[i]!
        const r = { x: p.x, y: H - p.y - p.h, width: p.w, height: p.h }
        const color = p.decor ?? order.decor
        return (
          <g key={p.id}>
            <rect {...r} fill={stage || problem ? '#fff' : 'none'} />
            <rect {...r} className="fill" fill={problem ? 'url(#stuck)' : color} opacity={problem ? 1 : TINT[stage]} />
            <rect {...r} fill="none" vectorEffect="non-scaling-stroke" stroke={hot === p.id ? '#c6281f' : stage || problem ? INK : '#7f8e93'}
              strokeWidth={hot === p.id ? 3 : 1} strokeOpacity={built ? 0.35 : 1} strokeDasharray={stage || problem ? undefined : '3 3'} />
          </g>
        )
      })}
      {packed && m.parts.length > 2 && <path d={`M${m.x} ${H - m.y - m.h / 2}h${m.w}M${m.x + m.w / 2} ${H - m.y}v${-m.h}`} stroke={INK} strokeWidth="1.6" fill="none" vectorEffect="non-scaling-stroke" />}
    </g>
  )
}

export function OrderDrawing({ o, s, scale, active, onModule }: { o: Order; s: State; scale?: number; active?: string; onModule?: (m: Module) => void }) {
  const pad = scale ? 2 / scale : 14
  return (
    <svg viewBox={`${-pad} ${-pad} ${o.width + 2 * pad} ${o.height + 2 * pad}`} width={scale ? o.width * scale + 4 : undefined} className="drawing"
      {...(onModule ? { role: 'group', 'aria-label': `Чертёж: ${o.title}` } : { 'aria-hidden': true })}>
      {/* Общая деталь модуля «Столешница и цоколь» лежит снизу, чтобы не перехватывать нажатия */}
      {[...o.modules].sort((a, b) => b.w * b.h - a.w * a.h).map(m => (
        <g key={m.id} {...(onModule && { role: 'button', tabIndex: 0, className: 'mod', 'aria-label': m.name, 'aria-pressed': active === m.id, onClick: () => onModule(m), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onModule(m) } } })}>
          <Shape m={m} s={s} H={o.height} />
          <rect className="ring" x={m.x} y={o.height - m.y - m.h} width={m.w} height={m.h} fill="transparent" pointerEvents={m.parts.length === 2 ? 'none' : undefined} vectorEffect="non-scaling-stroke" />
        </g>
      ))}
    </svg>
  )
}

export function ModuleDrawing({ m, s, hot }: { m: Module; s: State; hot?: string }) {
  const p = Math.max(m.w, m.h) * 0.02
  return (
    <svg viewBox={`${m.x - p} ${-p} ${m.w + 2 * p} ${m.h + 2 * p}`} className="drawing" aria-hidden="true">
      <g transform={`translate(0 ${m.y})`}><Shape m={m} s={s} H={m.h} hot={hot} /></g>
    </svg>
  )
}

/** Деталь на столе у рабочего: длинной стороной вдоль экрана, с тем, что нужно именно на этом участке */
export function PartDrawing({ p, stage }: { p: Part; stage: number }) {
  const long = Math.max(p.long, p.short), short = Math.min(p.long, p.short)
  const k = Math.min(262 / long, 150 / short), w = long * k, h = Math.max(short * k, 14)
  const color = p.decor ?? orderByN.get(p.order)!.decor
  const cups = p.holes === 2
  const half = p.holes / 2
  const holes = Array.from({ length: p.holes }, (_, i) => cups
    ? { x: w * (i ? 0.85 : 0.15), y: Math.min(14, h / 2), r: 7 }
    : { x: 14 + ((i % half) * (w - 28)) / Math.max(1, half - 1), y: i < half ? Math.min(12, h * 0.28) : h - Math.min(12, h * 0.28), r: 3.5 })
  return (
    <svg viewBox={`-6 -6 ${w + 64} ${h + 44}`} width={w + 64} className="drawing" role="img" aria-label={`${p.name}, ${long} на ${short} миллиметров`}>
      <rect width={w} height={h} fill={color} opacity={TINT[stage] || 0.12} /><rect width={w} height={h} fill="none" stroke={INK} strokeDasharray={stage ? undefined : '5 4'} strokeWidth="1.4" />
      {stage === 1 && <path d={p.edges === 4 ? `M0 0h${w}v${h}h${-w}z` : `M0 0h${w}`} stroke="#c6281f" strokeWidth="5" fill="none" strokeLinecap="square" />}
      {stage === 2 && holes.map((c, i) => <circle key={i} cx={c.x} cy={c.y} r={c.r} fill="#fff" stroke={INK} strokeWidth="1.2" />)}
      <g stroke={INK} fill="none"><path d={`M0 ${h + 12}h${w}M0 ${h + 7}v10M${w} ${h + 7}v10M${w + 12} 0v${h}M${w + 7} 0h10M${w + 7} ${h}h10`} /></g>
      <g fill={INK} fontSize="15" fontWeight="650"><text x={w / 2} y={h + 32} textAnchor="middle">{long}</text><text x={w + 21} y={h / 2 + 5}>{short}</text></g>
    </svg>
  )
}
