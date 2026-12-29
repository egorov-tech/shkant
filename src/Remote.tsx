import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Screens, type Me } from './App'
import { STAGES } from './model'
import type { Action, State } from './shop'

/** Цех с сервером: вход, общие отметки, роли. Правила проверяет сервер, здесь только показ и отправка. */
type Shared = Omit<State, 'undo'> & { v: number }
type Undo = State['undo']
class Fail extends Error { constructor(public status: number, text: string) { super(text) } }
const LOST = 'Нет связи с сервером'
const POLL = 3000

async function api<T>(path: string, body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch(`/api/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  } catch { throw new Fail(0, LOST) }
  const data = await r.json().catch(() => null) as (T & { detail?: unknown }) | null
  if (!r.ok || !data) throw new Fail(r.status, typeof data?.detail === 'string' ? data.detail : 'Сервер не принял запрос')
  return data
}

export function Remote() {
  const [me, setMe] = useState<Me | null>(null)
  const [s, setS] = useState<Shared | null>(null)
  const [undo, setUndo] = useState<Undo>(null)
  const [error, setError] = useState('')
  const [lost, setLost] = useState(false)
  const [ready, setReady] = useState(false)
  const seen = useRef(0), busy = useRef(false)

  const take = useCallback((next: Shared) => {
    // Ответ старого запроса может прийти позже нового
    if (next.v > seen.current) { seen.current = next.v; setS(next) }
  }, [])
  const leave = useCallback(() => { seen.current = 0; setMe(null); setS(null); setUndo(null); setError('') }, [])
  const pull = useCallback(async () => {
    try {
      const next = await api<Shared | { v: number }>(`state?v=${seen.current}`)
      setLost(false)
      if ('parts' in next) take(next)
    } catch (e) {
      if (e instanceof Fail && e.status === 401) leave()
      else setLost(true)
    }
  }, [take, leave])
  const start = useCallback(async () => {
    try { const who = await api<Me>('me'); await pull(); setMe(who) }
    catch (e) { if (!(e instanceof Fail && e.status === 401)) setLost(true) }
    setReady(true)
  }, [pull])

  useEffect(() => { void start() }, [start])
  useEffect(() => {
    if (!me) return
    const t = setInterval(() => { if (!document.hidden) void pull() }, POLL)
    const back = () => { if (!document.hidden) void pull() }
    document.addEventListener('visibilitychange', back)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back) }
  }, [me, pull])
  useEffect(() => { if (!error) return; const t = setTimeout(() => setError(''), 5000); return () => clearTimeout(t) }, [error])

  const pick = async (id: number) => {
    try { await api('person', { id }); setUndo(null) }
    catch (e) { if (!(e instanceof Fail) || e.status !== 422) throw e }
    await start()
  }
  const act = async (a: Action) => {
    if (busy.current || !s) return
    busy.current = true
    const send = a.type === 'undo' ? { type: 'cancel', entry: undo?.entry } : a.type === 'first' ? { ...a, on: s.first !== a.order } : a.type === 'problem' ? { ...a, stage: s.parts[a.ids[0]!]!.stage } : a
    try {
      const r = await api<{ entry: number; state: Shared }>('act', { ...send, person: me?.person })
      take(r.state)
      setError('')
      const e = r.state.log.find(e => e.id === r.entry)
      setUndo(e && !e.cancelled ? { parts: r.state.parts, due: r.state.due, first: r.state.first, label: e.text, entry: e.id } : null)
    } catch (e) {
      setUndo(null)
      if (e instanceof Fail && e.status === 401) leave()
      else { if (e instanceof Fail && e.status === 403 && me?.shared) void start(); setError(e instanceof Fail && e.status ? e.message : `${LOST}, отметка не сохранена`); void pull() }
    } finally { busy.current = false }
  }

  if (!ready) return null
  if (!me || !s) return <Enter lost={lost} done={start} />
  const exit = <button className="link" onClick={() => void api('logout', {}).then(leave, () => setError(`${LOST}, выйти не удалось`))}>Выйти</button>
  if (me.shared && me.person == null) return <Names me={me} pick={pick} exit={exit} note={error || (lost ? LOST : '')} />
  return (
    <>
      <Screens key={me.person} s={{ ...s, undo: lost ? null : undo }} act={a => void act(a)} me={me}
        corner={<span className="me">{me.shared
          ? <><span>Отмечает {me.name}</span><button className="link" onClick={() => setMe({ ...me, person: null })}>Сменить</button></>
          : <><span>{me.name}, {me.stage !== null ? STAGES[me.stage]!.toLowerCase() : me.role === 'master' ? 'мастер' : 'руководитель'}</span>{exit}</>}</span>}
        foot={<span>Учебный цех: заказы вымышлены, план считается от 13&nbsp;апреля.</span>} />
      {(error || lost) && <div role="alert" className="toastbox"><div className="toast bad">{error || `${LOST}. Данные могли устареть`}</div></div>}
    </>
  )
}

function Names({ me, pick, exit, note }: { note: string;  me: Me; pick: (id: number) => Promise<void>; exit: ReactNode }) {
  const [error, setError] = useState('')
  const people = me.people ?? []
  return (
    <main className="enter">
      <div className="names">
        <b className="logo">Шкант</b>
        <h1>Кто отмечает?</h1>
        <ul>{people.map(p => <li key={p.id}><button onClick={() => void pick(p.id).catch(x => setError(x instanceof Error ? x.message : LOST))}><b>{p.name}</b><span>{p.stage === null ? 'Любой участок' : STAGES[p.stage]}</span></button></li>)}</ul>
        {!people.length && <p>Имён пока нет. Их добавляет тот, кто ведёт сервер.</p>}
        <p className="late" role="alert">{error || note}</p>
        {exit}
      </div>
    </main>
  )
}

function Enter({ lost, done }: { lost: boolean; done: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [wait, setWait] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (wait) return
    const f = new FormData(e.currentTarget)
    setWait(true); setError('')
    try { await api('login', { login: f.get('login'), password: f.get('password') }); await done() }
    catch (x) { setError(x instanceof Error ? x.message : LOST) }
    setWait(false)
  }
  return (
    <main className="enter">
      <form onSubmit={submit}>
        <b className="logo">Шкант</b>
        <h1>Вход в цех</h1>
        <label>Логин<input name="login" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={64} /></label>
        <label>Пароль<input name="password" type="password" autoComplete="current-password" required maxLength={200} /></label>
        <button className="btn" aria-disabled={wait}>Войти</button>
        <p className="late" role="alert">{error || (lost ? LOST : '')}</p>
      </form>
    </main>
  )
}
