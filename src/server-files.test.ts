import { expect, it } from 'vitest'
import { ORDERS, STAGES, orderByN } from './model'
import { DAYS } from './plan'
import { DID, PROBLEMS, initial, queue, reducer, type Action, type State } from './shop'

/* Сервер берёт изделия и образцы поведения отсюда. После правки model.ts или правил: npm test -- -u */
const json = (v: unknown) => JSON.stringify(v, null, 1) + '\n'

it('изделия для сервера совпадают с model.ts', async () => {
  const s = initial()
  await expect(json({
    stages: STAGES, did: DID, problems: PROBLEMS, days: DAYS,
    orders: ORDERS.map(o => ({ n: o.n, title: o.title, due: o.due, modules: o.modules.map(m => ({ id: m.id, name: m.name, parts: m.parts.map(p => ({ id: p.id, name: p.name, ...s.parts[p.id]! })) })) })),
  })).toMatchFileSnapshot('../server/shkant/workshop.json')
})

it('цепочка действий для сверки правил сервера', async () => {
  let s: State = initial()
  const steps: object[] = []
  // cancels: номер шага, который отменяют. Номера записей у демо и сервера разные
  const step = (a: Action, send: object) => {
    const next = reducer(s, a)
    expect(next, JSON.stringify(a)).not.toBe(s)
    const changed = Object.fromEntries(Object.entries(next.parts).filter(([id, p]) => JSON.stringify(p) !== JSON.stringify(s.parts[id])))
    s = next
    steps.push({ send, changed, due: s.due, first: s.first, text: a.type === 'cancel' ? null : s.log.at(-1)!.text })
    return s.log.at(-1)!.id
  }
  const task = (stage: number) => {
    const t = queue(s, stage)[0]!, m = t.module
    const label = stage < 3 ? `${t.parts[0]!.name}, ${m.name.toLowerCase()}` : `${m.name}, ${orderByN.get(m.order)!.title.toLowerCase()}`
    return { ids: t.parts.map(p => p.id), label }
  }
  const done = (stage: number) => { const { ids, label } = task(stage); return step({ type: 'done', ids, stage, label: `${label}: ${DID[stage]!.toLowerCase()}` }, { type: 'done', ids, stage }) }
  const problem = (stage: number, kind: 'material' | 'defect' | 'machine') => { const { ids, label } = task(stage); step({ type: 'problem', ids, problem: kind, label: `${label}: ${PROBLEMS[kind].toLowerCase()}` }, { type: 'problem', ids, stage, problem: kind }); return ids }

  done(0); done(1); done(2)
  const first = steps.length, id = done(3)
  step({ type: 'cancel', entry: id }, { type: 'cancel', cancels: first })
  done(3); done(4)
  const broken = problem(2, 'defect')
  step({ type: 'recut', ids: broken, label: 'Брак отправлен на раскрой заново' }, { type: 'recut', ids: broken })
  const waits = problem(3, 'machine')
  step({ type: 'resume', ids: waits, label: 'Детали снова в очереди' }, { type: 'resume', ids: waits })
  step({ type: 'supply' }, { type: 'supply' })
  step({ type: 'due', order: 214, day: 16 }, { type: 'due', order: 214, day: 16 })
  step({ type: 'first', order: 217 }, { type: 'first', order: 217, on: true })
  done(2)
  step({ type: 'first', order: 217 }, { type: 'first', order: 217, on: false })
  await expect(json(steps)).toMatchFileSnapshot('../server/tests/replay.json')
})
