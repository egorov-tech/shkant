import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import qrcode from 'qrcode-generator'
import { DONE, ORDERS, STAGES, details, moduleById, orderByN, partById, partsOf, plural, type Module, type Order } from './model'
import { DAYS, NOW, schedule, type Plan } from './plan'
import { DID, PROBLEMS, canCancel, clock, currentStage, initial, load, onOtherTab, passed, queue, readiness, reducer, save, stuck, time, type Action, type Problem, type State } from './shop'
import { Defs, ModuleDrawing, OrderDrawing, PartDrawing } from './Drawing'

/** Сотрудник, который вошёл. В демо без сервера его нет и доступно всё */
export type Me = { name: string; role: 'worker' | 'master' | 'manager'; stage: number | null
  /** Общий вход: пароль один на цех, имя выбирают из списка */
  shared?: true; person?: number | null; place?: number | null; people?: { id: number; name: string; stage: number | null }[] }
const Person = createContext<Me | null>(null)
const useMaster = () => { const me = useContext(Person); return !me || me.role === 'master' }
const VIEWS_OF: Record<Me['role'], View[]> = { worker: ['work', 'shop', 'log'], master: ['shop', 'plan', 'work', 'log'], manager: ['shop', 'plan', 'log'] }

type View = 'shop' | 'plan' | 'work' | 'log'
const VIEWS: Record<View, string> = { shop: 'Цех', plan: 'Сроки', work: 'Участок', log: 'Журнал' }
const scanned = () => partById.get(new URLSearchParams(location.search).get('d') ?? '')
const days = (n: number) => plural(n, 'день', 'дня', 'дней')
const nb = (t: string) => t.replace(/(^|\s)(в|на|с|и|к|у|от|до|из|не|по)\s/gi, '$1$2\u00a0')

export function App() {
  const [s, act] = useReducer(reducer, null, () => load() ?? initial())
  const remote = useRef(false)
  useEffect(() => { if (remote.current) remote.current = false; else save(s) }, [s])
  useEffect(() => onOtherTab(state => { remote.current = true; act({ type: 'load', state }) }), [])
  return <Screens s={s} act={act} me={null} corner={<span className="date">Вторник, 13&nbsp;апреля, {time(clock(s))}</span>}
    foot={<><span>{nb('Демо: цех, заказы и сроки вымышлены. Отметки хранятся только в этом браузере.')}</span><button className="link" onClick={() => act({ type: 'reset' })}>Вернуть исходные данные</button></>} />
}

export function Screens({ s, act, me, corner, foot }: { s: State; act: (a: Action) => void; me: Me | null; corner: ReactNode; foot: ReactNode }) {
  const views = me ? VIEWS_OF[me.role] : (Object.keys(VIEWS) as View[])
  const [view, setView] = useState<View>(() => ((scanned() || me?.place != null) && views.includes('work') ? 'work' : views[0]!))
  const [orderN, setOrder] = useState(214)
  const plans = useMemo(() => schedule(s), [s])
  useEffect(() => { scrollTo(0, 0) }, [view])

  return (
    <Person value={me}>
      <Defs />
      <header className="top">
        <b className="logo">Шкант</b>
        <nav aria-label="Экраны">{views.map(v => <button key={v} aria-current={view === v ? 'page' : undefined} onClick={() => setView(v)}>{VIEWS[v]}</button>)}</nav>
        {corner}
      </header>
      <main>
        {view === 'shop' && <Shop s={s} act={act} plans={plans} orderN={orderN} setOrder={setOrder} />}
        {view === 'plan' && <Deadlines s={s} plans={plans} open={n => { setOrder(n); setView('shop') }} />}
        {view === 'log' && <Journal s={s} act={act} />}
        {view === 'work' && <div className="solo"><Work s={s} act={act} /></div>}
      </main>
      <footer>{foot}</footer>
      <Toast s={s} act={act} />
    </Person>
  )
}

function Toast({ s, act }: { s: State; act: (a: Action) => void }) {
  const [hidden, hide] = useState<State['undo']>(null)
  const u = s.undo
  useEffect(() => { if (!u) return; const t = setTimeout(() => hide(u), 7000); return () => clearTimeout(t) }, [u])
  return <div role="status" className="toastbox">{u && hidden !== u && <div className="toast"><span>{u.label}</span><button onClick={() => act({ type: 'undo' })}>Отменить</button></div>}</div>
}

const dueText = (s: State, p: Plan) => p.done ? 'Готов к отгрузке' : p.late ? `Срок ${s.due[p.order.n]}, будет ${p.day}` : `Срок ${s.due[p.order.n]} апреля`

function Shop({ s, act, plans, orderN, setOrder }: { s: State; act: (a: Action) => void; plans: Plan[]; orderN: number; setOrder: (n: number) => void }) {
  const me = useContext(Person)
  const plan = plans.find(p => p.order.n === orderN)!
  const o = plan.order
  const [modId, setMod] = useState<string | null>(null)
  const mod = modId && moduleById.get(modId)?.order === orderN ? moduleById.get(modId)! : null
  return (
    <>
      <div className="wallbox"><div className="wall" role="group" aria-label="Заказы в цехе">
        {plans.map(p => {
          const st = currentStage(s, p.order)
          return (
            <button key={p.order.n} className="item" aria-pressed={p.order.n === orderN} onClick={() => { setOrder(p.order.n); setMod(null) }}>
              <span className="stand"><OrderDrawing o={p.order} s={s} scale={0.075} /></span>
              <span className="cap"><b>{p.order.title}</b>{s.first === p.order.n && !p.done && <span className="first">В первую очередь</span>}
                {!p.done && <span>{STAGES[st]}, {passed(s, p.order, st)} из {partsOf(p.order).length}</span>}
                <span className={p.late ? 'late' : ''}>{dueText(s, p)}</span></span>
            </button>
          )
        })}
      </div></div>
      <div className={me?.role === 'manager' ? 'desk wide' : 'desk'}>
        <section className="sheet">
          <div className="big"><OrderDrawing o={o} s={s} active={mod?.id} onModule={m => setMod(m.id === modId ? null : m.id)} />
            <ul className="legend"><li><i className="l0" />не раскроено</li><li><i className="l1" style={{ background: o.decor }} />в работе</li><li><i style={{ background: o.decor }} />готово к сборке</li><li><i className="l3" />стоит</li></ul>
          </div>
          <div className="info">{mod ? <ModuleInfo key={mod.id} m={mod} s={s} act={act} back={() => setMod(null)} /> : <OrderInfo plan={plan} s={s} act={act} />}</div>
        </section>
        {me?.role !== 'manager' && <aside aria-label="Рабочее место"><Work s={s} act={act} /></aside>}
      </div>
    </>
  )
}

function OrderInfo({ plan, s, act }: { plan: Plan; s: State; act: (a: Action) => void }) {
  const master = useMaster()
  const o = plan.order, bad = stuck(s, o), n = partsOf(o).length
  const supply = bad.filter(p => s.parts[p.id]!.problem === 'supply').length
  const kinds = (['material', 'defect', 'machine'] as Problem[]).map(k => [k, bad.filter(p => s.parts[p.id]!.problem === k).length] as const).filter(x => x[1])
  const title = plan.done ? `${o.title}: всё готово` : plan.late ? `${o.title}: опоздание ${days(plan.late)}` : `${o.title}: успеваем`
  return (
    <>
      <h1>{nb(title)}</h1>
      {supply > 0 && <p>{nb(`${details(supply)} ${supply % 10 === 1 && supply % 100 !== 11 ? 'ждёт' : 'ждут'} кромку «шалфей». Её привезут 14 апреля.`)}</p>}
      {kinds.map(([k, c]) => <p key={k}>{PROBLEMS[k]}: {details(c)}. Нажмите на красный модуль на чертеже.</p>)}
      <p>{nb(plan.done ? 'Все детали упакованы, заказ можно отгружать.' : `При такой загрузке цеха заказ будет готов ${plan.day} апреля.`)}</p>
      <dl className="bars">{STAGES.map((t, k) => { const d = passed(s, o, k); return <div key={t}><dt>{t}</dt><dd><i><u style={{ transform: `scaleX(${d / n})` }} /></i><span>{d} из {n}</span></dd></div> })}</dl>
      {!plan.done && master && <div className="acts">
        {supply > 0 && <button className="btn" onClick={() => act({ type: 'supply' })}>Кромку привезли</button>}
        {plan.late > 0 && <button className={supply ? 'btn soft' : 'btn'} onClick={() => act({ type: 'due', order: o.n, day: plan.day })}>Перенести срок на {plan.day} апреля</button>}
        <button className="btn soft" aria-pressed={s.first === o.n} onClick={() => act({ type: 'first', order: o.n })}>{s.first === o.n ? 'Вернуть в общую очередь' : 'Делать первым'}</button>
      </div>}
    </>
  )
}

function ModuleInfo({ m, s, act, back }: { m: Module; s: State; act: (a: Action) => void; back: () => void }) {
  const master = useMaster()
  const [label, setLabel] = useState<string | null>(null)
  const part = label ? partById.get(label) : null
  const bad = m.parts.filter(p => { const x = s.parts[p.id]!.problem; return x && x !== 'supply' })
  const defects = bad.filter(p => s.parts[p.id]!.problem === 'defect')
  if (part) return <Label s={s} id={part.id} back={() => setLabel(null)} />
  return (
    <>
      <button className="link" onClick={back}>Весь заказ</button>
      <h1>{m.name}</h1>
      <ul className="parts">{m.parts.map(p => { const x = s.parts[p.id]!; return (
        <li key={p.id}><span><b>{p.name}</b><span className={x.problem ? 'late' : ''}>{x.problem ? PROBLEMS[x.problem] : x.stage === DONE ? 'Упакована' : `Ждёт: ${STAGES[x.stage]!.toLowerCase()}`}</span></span>
          <button className="btn soft small" aria-label={`Бирка: ${p.name}`} onClick={() => setLabel(p.id)}>Бирка</button></li>) })}</ul>
      {bad.length > 0 && master && <div className="acts">
        <button className="btn" onClick={() => act({ type: 'resume', ids: bad.map(p => p.id), label: 'Детали снова в очереди' })}>Проблема снята</button>
        {defects.length > 0 && <button className="btn soft" onClick={() => act({ type: 'recut', ids: defects.map(p => p.id), label: 'Брак отправлен на раскрой заново' })}>Раскроить брак заново</button>}
      </div>}
    </>
  )
}

function Label({ s, id, back }: { s: State; id: string; back: () => void }) {
  const p = partById.get(id)!, o = orderByN.get(p.order)!
  const url = `${location.origin}${location.pathname}?d=${id}`
  const { n, d } = useMemo(() => {
    const q = qrcode(0, 'M'); q.addData(url); q.make()
    const n = q.getModuleCount(); let d = ''
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`
    return { n, d }
  }, [url])
  const past = s.log.filter(e => e.ids.includes(id)).slice(-4).reverse()
  return (
    <>
      <button className="link" onClick={back}>К деталям модуля</button>
      <div className="label">
        <svg viewBox={`-3 -3 ${n + 6} ${n + 6}`} role="img" aria-label="QR-код детали" shapeRendering="crispEdges"><rect x="-3" y="-3" width={n + 6} height={n + 6} fill="#fff" /><path d={d} fill="#000" /></svg>
        <div><b>{p.name}</b><span>{moduleById.get(p.module)!.name}</span><span>{o.title}, заказ {o.n}</span><span>{p.long} × {p.short} мм, {o.decorName}</span></div>
      </div>
      <p>{nb('Рабочий наводит камеру на бирку и попадает на карточку этой детали.')}</p>
      <div className="acts"><a className="btn" href={url} target="_blank" rel="noreferrer">Открыть как рабочий</a></div>
      {past.length > 0 && <ul className="past" aria-label="История детали">{past.map(e => <li key={e.id} className={e.cancelled ? 'struck' : ''}><time>{time(e.at)}</time><span>{e.text}</span></li>)}</ul>}
    </>
  )
}

function Work({ s, act }: { s: State; act: (a: Action) => void }) {
  const me = useContext(Person)
  const post = me?.stage ?? null
  const [fromQr, setQr] = useState(() => scanned() ?? null)
  const [stage, setStage] = useState(() => { if (post !== null) return post; const p = scanned(); return p ? Math.min(s.parts[p.id]!.stage, DONE - 1) : me?.place ?? 2 })
  const [asking, ask] = useState(false)
  const [lock, setLock] = useState(false)
  const list = queue(s, stage)
  const t = (fromQr && list.find(t => t.parts.some(p => p.id === fromQr.id))) || list[0]
  const p = t?.parts[0]
  const waiting = fromQr && t && !t.parts.includes(fromQr) ? s.parts[fromQr.id]! : null
  // После отметки кнопка ненадолго замирает: второе касание не должно закрыть следующую деталь
  const after = () => { setQr(null); ask(false); setLock(true); setTimeout(() => setLock(false), 600) }
  const name = !t || !p ? '' : stage < 3 ? p.name : t.module.name
  const full = stage < 3 ? `${name}, ${t?.module.name.toLowerCase()}` : `${name}, ${t ? orderByN.get(t.module.order)!.title.toLowerCase() : ''}`
  const what = !t || !p ? '' : [
    `Отпилить ${p.long} × ${p.short} мм`,
    p.edges === 4 ? 'Кромка со всех сторон' : 'Кромка на одну длинную сторону',
    p.holes === 2 ? '2 чашки под петли или замки, Ø 35' : `${plural(p.holes, 'отверстие', 'отверстия', 'отверстий')} Ø 5`,
    `Собрать из ${plural(t.parts.length, 'детали', 'деталей', 'деталей')}`,
    `Упаковать, ${t.module.w} × ${t.module.h} мм`,
  ][stage]
  return (
    <section className="work">
      {post !== null ? <p className="post">Участок: {STAGES[post]!.toLowerCase()}</p> : <label className="pick"><span>Участок</span>
        <select value={stage} onChange={e => { setStage(+e.target.value); setQr(null); ask(false) }}>{STAGES.map((x, i) => <option key={x} value={i}>{x}</option>)}</select></label>}
      {waiting && <p className="note">{fromQr!.name}: {waiting.problem ? PROBLEMS[waiting.problem].toLowerCase() : waiting.stage === DONE ? 'уже упакована' : waiting.stage !== stage ? `сейчас на участке «${STAGES[waiting.stage]!.toLowerCase()}»` : 'ждёт остальные детали модуля'}. Ниже следующая работа.</p>}
      {t && p ? (
        <>
          <div className="task"><h2>{name}</h2><span>{stage < 3 ? `${t.module.name}, ` : ''}{orderByN.get(t.module.order)!.title.toLowerCase()}, заказ {t.module.order}</span><strong>{what}</strong></div>
          <div className="pic" key={t.key}>{stage < 3 ? <PartDrawing p={p} stage={stage} /> : <ModuleDrawing m={t.module} s={s} />}</div>
          <p className="left">Ждут на участке: {stage < 3 ? details(list.length) : plural(list.length, 'модуль', 'модуля', 'модулей')}</p>
          {asking ? (
            <div className="why" role="group" aria-label="Что случилось">
              {(['material', 'defect', 'machine'] as Problem[]).map(k => <button key={k} className="btn soft" onClick={() => { act({ type: 'problem', ids: t.parts.map(p => p.id), problem: k, label: `${full}: ${PROBLEMS[k].toLowerCase()}` }); after() }}>{PROBLEMS[k]}</button>)}
              <button className="btn" onClick={() => ask(false)}>Назад</button>
            </div>
          ) : (
            <div className="why">
              <button className="btn main" aria-disabled={lock} onClick={() => { if (lock) return; act({ type: 'done', ids: t.parts.map(p => p.id), stage, label: `${full}: ${DID[stage]!.toLowerCase()}` }); after() }}>{DID[stage]}</button>
              <button className="btn soft" aria-disabled={lock} onClick={() => { if (!lock) ask(true) }}>Есть проблема</button>
            </div>
          )}
        </>
      ) : <Empty s={s} stage={stage} />}
    </section>
  )
}

function Journal({ s, act }: { s: State; act: (a: Action) => void }) {
  const [stage, setStage] = useState(-1)
  const list = s.log.filter(e => stage < 0 || e.stage === stage).reverse()
  return (
    <section className="journal">
      <div className="jhead"><h1>Журнал</h1>
        <label className="pick"><span>Участок</span><select value={stage} onChange={e => setStage(+e.target.value)}><option value={-1}>Все записи</option>{STAGES.map((x, i) => <option key={x} value={i}>{x}</option>)}</select></label></div>
      <p>{nb('Записи не удаляются. Ошибочную отметку можно отменить, пока деталь не ушла дальше.')}</p>
      {list.length ? <ul className="log">{list.slice(0, 100).map(e => (
        <li key={e.id} className={e.cancelled ? 'struck' : ''}>
          <time>{e.day && <small>{e.day}</small>}{time(e.at)}</time><span className="what">{e.text}</span><span className="who2">{e.who}{e.stage !== null && `, ${STAGES[e.stage]!.toLowerCase()}`}</span>
          {e.cancelled ? <span className="end">{e.cancelled_who && e.cancelled_who !== e.who ? `Отменено: ${e.cancelled_who}` : 'Отменено'}</span> : canCancel(s, e) ? <button className="btn soft small end" aria-label={`Отменить: ${e.text}`} onClick={() => act({ type: 'cancel', entry: e.id })}>Отменить</button> : <span className="end" />}
        </li>))}</ul> : <p className="none">На этом участке сегодня отметок не было.</p>}
    </section>
  )
}

function Empty({ s, stage }: { s: State; stage: number }) {
  const held = ORDERS.flatMap(partsOf).filter(p => s.parts[p.id]!.stage === stage && s.parts[p.id]!.problem).length
  return <div className="empty"><h2>{nb('На участке пусто')}</h2><p>{nb(held ? `${details(held)} стоят из-за проблем. Мастер вернёт их в очередь.` : stage ? `Работа появится, когда закончат ${['', 'раскрой', 'кромку', 'присадку', 'сборку'][stage]}.` : 'Всё раскроено.')}</p></div>
}

function Deadlines({ s, plans, open }: { s: State; plans: Plan[]; open: (n: number) => void }) {
  const late = plans.filter(p => p.late)
  // На графике столько смен, сколько нужно заказам, но не меньше восьми
  const shown = Math.min(DAYS.length, Math.max(8, ...plans.map(p => Math.max(Math.ceil(p.end), DAYS.indexOf(s.due[p.order.n]!) + 1))))
  const W = 100 / shown
  const rest = plans.length - late.length
  const title = !late.length ? 'Все заказы успевают' : late.length === 1 ? `${late[0]!.order.title}: опоздание ${days(late[0]!.late)}. ${rest === 5 ? 'Пять заказов успевают.' : ''}` : `Опаздывают ${plural(late.length, 'заказ', 'заказа', 'заказов')} из ${plans.length}`
  return (
    <section className="plan">
      <h1>{nb(title)}</h1>
      <p>{nb('План пересчитывается после каждой отметки в цехе: сколько деталей осталось и сколько участок делает за смену.')}</p>
      <div className="chart">
        <div className="daysrow" aria-hidden="true">{DAYS.slice(0, shown).map((d, i) => <span key={d} className={d === 13 ? 'today' : ''} style={{ left: `${i * W}%`, width: `${W}%` }}>{['пн', 'вт', 'ср', 'чт', 'пт'][i % 5]} {d}</span>)}</div>
        <ul>{plans.map(p => <Row key={p.order.n} W={W} p={p} s={s} o={p.order} open={open} />)}</ul>
      </div>
      <ul className="legend"><li><i className="done" />сделано</li><li><i className="next" />по плану</li><li><i className="over" />после срока</li><li><i className="flag" />срок</li></ul>
    </section>
  )
}

function Row({ W, p, s, o, open }: { W: number; p: Plan; s: State; o: Order; open: (n: number) => void }) {
  const due = DAYS.indexOf(s.due[o.n]!) + 1
  const pct = Math.round(readiness(s, o) * 100)
  const box = (from: number, to: number) => ({ left: `${from * W}%`, width: `calc(${(to - from) * W}% - 2px)` })
  const segs: { from: number; to: number; over: boolean; text: ReactNode }[] = p.bars.flatMap(b => {
    const cut = due > b.from && due < b.to ? [b.from, due, b.to] : [b.from, b.to]
    return cut.slice(1).map((to, i) => ({ from: cut[i]!, to, over: cut[i]! >= due - 1e-9, text: to - cut[i]! > 0.68 ? STAGES[b.stage] : '' }))
  })
  return (
    <li className="row"><button onClick={() => open(o.n)} aria-label={`${o.title}. ${dueText(s, p)}. Сделано ${pct} %. Открыть чертёж`}>
      <span className="who"><b>{o.title}</b><span className={p.late ? 'late' : ''}>{dueText(s, p)}</span></span>
      <span className="track" style={{ backgroundSize: `${W}% 100%` }}>
        <span className="seg done" style={box(o.start, NOW)}>{NOW - o.start > 1 ? `${pct} %` : ''}</span>
        {segs.map((g, i) => <span key={i} className={`seg ${g.over ? 'over' : 'next'}`} style={box(g.from, g.to)}>{g.text}</span>)}
        <i className="now" style={{ left: `${NOW * W}%` }} /><i className="flag" style={{ left: `${due * W}%` }} />
      </span></button></li>
  )
}
