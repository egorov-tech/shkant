import { DONE, MODULES, ORDERS, PARTS, partById, partsOf, type Module, type Order, type Part } from './model'

export type Problem = 'supply' | 'material' | 'defect' | 'machine'
export const PROBLEMS: Record<Problem, string> = {
  supply: 'Нет кромки «шалфей»',
  material: 'Нет материала',
  defect: 'Брак',
  machine: 'Станок стоит',
}
export const DID = ['Отпилено', 'Кромка готова', 'Просверлено', 'Собрано', 'Упаковано'] as const
/** stage: сколько участков деталь прошла, от 0 до 5 */
export type PartState = { stage: number; problem?: Problem }
/** Запись журнала не удаляется: ошибочную отметку отменяют, и это тоже видно */
export type Entry = { id: number; at: number; who: string; text: string; ids: string[]; stage: number | null; cancelled?: boolean
  /** Только с сервера: день записи и может ли этот сотрудник её отменить */
  day?: string; cancelable?: boolean; cancelled_who?: string | null }
type Data = { parts: Record<string, PartState>; due: Record<number, number>; first: number | null }
export type State = Data & { log: Entry[]; undo: (Data & { label: string; entry: number }) | null }

const CREW = ['Олег', 'Ирина', 'Тимур', 'Павел', 'Света']
const MASTER = 'Мастер'
const START = 11 * 60 + 40
export const clock = (s: State) => Math.min(17 * 60 + 59, START + s.log.filter(e => e.at >= START).length)
export const time = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`

export type Action =
  | { type: 'done'; ids: string[]; stage: number; label: string }
  | { type: 'problem'; ids: string[]; problem: Problem; label: string }
  | { type: 'resume'; ids: string[]; label: string }
  | { type: 'recut'; ids: string[]; label: string }
  | { type: 'supply' }
  | { type: 'due'; order: number; day: number }
  | { type: 'first'; order: number }
  | { type: 'cancel'; entry: number }
  | { type: 'undo' }
  | { type: 'reset' }
  | { type: 'load'; state: State }

function seed(p: Part): PartState {
  const [, m = 0, k = 0] = p.id.split('-').map(Number)
  switch (p.order) {
    case 212: return { stage: m <= 2 ? 5 : 4 }
    case 214:
      if ([3, 4, 9, 10].includes(m)) return { stage: 1, problem: 'supply' }
      return { stage: [1, 2, 6, 7].includes(m) || m === 11 ? 3 : 2 }
    case 219: return { stage: 3 }
    case 217: return { stage: m === 1 ? 3 : 2 }
    case 221: return { stage: m === 1 ? 2 : 1 }
    default: return { stage: m === 1 || (m === 2 && k <= 4) ? 1 : 0 }
  }
}

export const initial = (): State => ({
  parts: Object.fromEntries(PARTS.map(p => [p.id, seed(p)])),
  due: Object.fromEntries(ORDERS.map(o => [o.n, o.due])),
  first: null,
  log: MORNING.map((e, i) => ({ ...e, id: i + 1, who: CREW[e.stage]! })),
  undo: null,
})

const MORNING = [
  { at: 634, stage: 2, ids: ['214-7-3'], text: 'Дно, нижний шкаф 2: просверлено' },
  { at: 647, stage: 2, ids: ['214-7-4'], text: 'Крышка, нижний шкаф 2: просверлено' },
  { at: 655, stage: 4, ids: MODULES.find(m => m.id === '212-2')!.parts.map(p => p.id), text: 'Секция 2, стеллаж: упаковано' },
  { at: 671, stage: 0, ids: ['220-2-4'], text: 'Крышка, секция 2: отпилено' },
  { at: 688, stage: 2, ids: ['214-7-5'], text: 'Фасад, нижний шкаф 2: просверлено' },
]

const get = (s: Data, id: string): PartState => s.parts[id] ?? { stage: 0 }

function record(s: State, next: Partial<Data>, text: string, ids: string[], who: string, stage: number | null = null): State {
  const id = s.log.length + 1
  const { parts, due, first } = s
  return { parts, due, first, ...next, log: [...s.log, { id, at: clock(s), who, text, ids, stage }], undo: { parts, due, first, label: text, entry: id } }
}
function change(s: State, ids: string[], text: string, who: string, f: (p: PartState) => PartState, stage: number | null = null): State {
  const parts = { ...s.parts }
  for (const id of ids) parts[id] = f(get(s, id))
  return record(s, { parts }, text, ids, who, stage)
}

/** Отменить можно отметку, после которой с деталями ещё ничего не делали */
export const canCancel = (s: State, e: Entry) =>
  e.cancelable ?? (e.stage !== null && !e.cancelled && e.ids.every(id => get(s, id).stage === e.stage! + 1 && !get(s, id).problem) && !s.log.some(x => x.id > e.id && !x.cancelled && x.stage === e.stage && x.ids.some(id => e.ids.includes(id))))
const strike = (log: Entry[], id: number) => log.map(e => (e.id === id ? { ...e, cancelled: true } : e))

export function reducer(s: State, a: Action): State {
  switch (a.type) {
    case 'done':
      // Повторное нажатие и устаревший экран ничего не меняют: деталь уже на другом участке
      if (!a.ids.length || a.stage >= DONE || !a.ids.every(id => get(s, id).stage === a.stage && !get(s, id).problem)) return s
      return change(s, a.ids, a.label, CREW[a.stage]!, p => ({ stage: p.stage + 1 }), a.stage)
    case 'problem':
      if (!a.ids.every(id => get(s, id).stage < DONE && !get(s, id).problem)) return s
      return change(s, a.ids, a.label, CREW[get(s, a.ids[0]!).stage]!, p => ({ ...p, problem: a.problem }))
    case 'resume': return change(s, a.ids, a.label, MASTER, p => ({ stage: p.stage }))
    case 'recut': return change(s, a.ids, a.label, MASTER, () => ({ stage: 0 }))
    case 'supply': return change(s, PARTS.filter(p => get(s, p.id).problem === 'supply').map(p => p.id), 'Кромку привезли, детали снова в очереди', MASTER, p => ({ stage: p.stage }))
    case 'due': return record(s, { due: { ...s.due, [a.order]: a.day } }, `${ORDERS.find(o => o.n === a.order)!.title}: срок перенесён на ${a.day} апреля`, [], MASTER)
    case 'first': {
      const on = s.first !== a.order, t = ORDERS.find(o => o.n === a.order)!.title
      return record(s, { first: on ? a.order : null }, on ? `${t}: делаем в первую очередь` : `${t}: снова в общей очереди`, [], MASTER)
    }
    case 'cancel': {
      const e = s.log.find(e => e.id === a.entry)
      if (!e || !canCancel(s, e)) return s
      const parts = { ...s.parts }
      for (const id of e.ids) parts[id] = { stage: e.stage! }
      return { ...s, parts, log: strike(s.log, e.id), undo: null }
    }
    case 'undo': return s.undo ? { parts: s.undo.parts, due: s.undo.due, first: s.undo.first, log: strike(s.log, s.undo.entry), undo: null } : s
    case 'reset': return initial()
    case 'load': return a.state
  }
}

/** Чем меньше, тем раньше берут в работу */
export const rank = (s: State, order: number) => (s.first === order ? 0 : s.due[order] ?? 0)

export type Task = { key: string; stage: number; module: Module; parts: Part[] }

/** Очередь участка: сначала заказ с пометкой мастера, потом ближайший срок. До присадки идут детали, со сборки целые модули. */
export function queue(s: State, stage: number): Task[] {
  const ready = (p: Part) => get(s, p.id).stage === stage && !get(s, p.id).problem
  const mods = [...MODULES].sort((a, b) => rank(s, a.order) - rank(s, b.order))
  if (stage >= 3) return mods.filter(m => m.parts.every(ready)).map(m => ({ key: m.id, stage, module: m, parts: m.parts }))
  return mods.flatMap(m => m.parts.filter(ready).map(p => ({ key: p.id, stage, module: m, parts: [p] })))
}

export const passed = (s: State, o: Order, stage: number) => partsOf(o).filter(p => get(s, p.id).stage > stage).length
export const stuck = (s: State, o: Order) => partsOf(o).filter(p => get(s, p.id).problem)
export const readiness = (s: State, o: Order) => {
  const ps = partsOf(o)
  return ps.reduce((a, p) => a + get(s, p.id).stage, 0) / (ps.length * DONE)
}
/** Самый ранний участок, где у заказа ещё есть работа */
export const currentStage = (s: State, o: Order) => Math.min(...partsOf(o).map(p => get(s, p.id).stage))

const KEY = 'shkant-2'
export function parse(raw: string | null): State | null {
  try {
    const v = JSON.parse(raw ?? 'null') as State | null
    if (!v?.parts || !v.due || !Array.isArray(v.log)) return null
    const okLog = v.log.every((e, i) => e && e.id === i + 1 && typeof e.at === 'number' && typeof e.text === 'string' && typeof e.who === 'string' && Array.isArray(e.ids))
    const okParts = PARTS.every(p => { const x = v.parts[p.id]; return x && Number.isInteger(x.stage) && x.stage >= 0 && x.stage <= DONE && (!x.problem || x.problem in PROBLEMS) })
    const okDue = ORDERS.every(o => typeof v.due[o.n] === 'number')
    const first = ORDERS.some(o => o.n === v.first) ? v.first : null
    return okParts && okDue && okLog && Object.keys(v.parts).every(id => partById.has(id)) ? { parts: v.parts, due: v.due, first, log: v.log, undo: null } : null
  } catch { return null }
}
export const load = () => { try { return parse(localStorage.getItem(KEY)) } catch { return null } }
export const save = (s: State) => { try { localStorage.setItem(KEY, JSON.stringify({ parts: s.parts, due: s.due, first: s.first, log: s.log })) } catch { /* приватный режим: живём без сохранения */ } }
export const onOtherTab = (f: (s: State) => void) => {
  const h = (e: StorageEvent) => { if (e.key === KEY) { const s = parse(e.newValue); if (s) f(s) } }
  addEventListener('storage', h)
  return () => removeEventListener('storage', h)
}
