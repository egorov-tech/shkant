import { describe, expect, it } from 'vitest'
import { DONE, MODULES, ORDERS, PARTS, partsOf } from './model'
import { schedule } from './plan'
import { canCancel, initial, parse, queue, reducer, stuck, type State } from './shop'

const plan = (s: State, n: number) => schedule(s).find(p => p.order.n === n)!
const kitchen = ORDERS.find(o => o.n === 214)!

describe('изделия', () => {
  it('у деталей свои номера и детали не выходят за габарит изделия', () => {
    expect(new Set(PARTS.map(p => p.id)).size).toBe(PARTS.length)
    for (const o of ORDERS) for (const p of partsOf(o)) {
      expect(p.x >= 0 && p.y >= 0 && p.x + p.w <= o.width && p.y + p.h <= o.height, p.id).toBe(true)
      expect(p.long).toBeGreaterThanOrEqual(p.short === p.long ? p.short : Math.min(p.long, p.short))
    }
  })
})

describe('отметки рабочего', () => {
  it('деталь переходит на следующий участок, повторное нажатие ничего не меняет', () => {
    const s = initial(), t = queue(s, 2)[0]!, a = { type: 'done' as const, ids: t.parts.map(p => p.id), stage: 2, label: '' }
    const one = reducer(s, a)
    expect(one.parts[t.key]!.stage).toBe(3)
    expect(reducer(one, a)).toBe(one)
  })
  it('на сборку модуль попадает, только когда готовы все его детали', () => {
    let s = initial()
    const m = MODULES.find(m => m.id === '217-2')!
    for (const p of m.parts.slice(0, -1)) s = reducer(s, { type: 'done', ids: [p.id], stage: 2, label: '' })
    expect(queue(s, 3).some(t => t.key === m.id)).toBe(false)
    s = reducer(s, { type: 'done', ids: [m.parts.at(-1)!.id], stage: 2, label: '' })
    expect(queue(s, 3).some(t => t.key === m.id)).toBe(true)
  })
  it('деталь с проблемой уходит из очереди и не отмечается готовой', () => {
    const t = queue(initial(), 2)[0]!
    const s = reducer(initial(), { type: 'problem', ids: [t.key], problem: 'machine', label: '' })
    expect(queue(s, 2).some(x => x.key === t.key)).toBe(false)
    expect(reducer(s, { type: 'done', ids: [t.key], stage: 2, label: '' })).toBe(s)
    expect(queue(reducer(s, { type: 'resume', ids: [t.key], label: '' }), 2).some(x => x.key === t.key)).toBe(true)
  })
  it('бракованную деталь можно раскроить заново', () => {
    const t = queue(initial(), 2)[0]!
    let s = reducer(initial(), { type: 'problem', ids: [t.key], problem: 'defect', label: '' })
    s = reducer(s, { type: 'recut', ids: [t.key], label: '' })
    expect(s.parts[t.key]).toEqual({ stage: 0 })
  })
  it('отмена возвращает прежнее состояние', () => {
    const s = initial(), t = queue(s, 0)[0]!
    expect(reducer(reducer(s, { type: 'done', ids: [t.key], stage: 0, label: '' }), { type: 'undo' }).parts).toEqual(s.parts)
  })
})

describe('журнал и очередь', () => {
  it('утренние записи сходятся с состоянием деталей', () => {
    const s = initial()
    for (const e of s.log) expect(canCancel(s, e), e.text).toBe(true)
  })
  it('отменённая запись остаётся в журнале, деталь возвращается на участок', () => {
    const s = initial(), t = queue(s, 2)[0]!
    const done = reducer(s, { type: 'done', ids: [t.key], stage: 2, label: 'x' }), e = done.log.at(-1)!
    for (const back of [reducer(done, { type: 'cancel', entry: e.id }), reducer(done, { type: 'undo' })]) {
      expect(back.log).toHaveLength(done.log.length)
      expect(back.log.at(-1)!.cancelled).toBe(true)
      expect(back.parts[t.key]!.stage).toBe(2)
    }
  })
  it('нельзя отменить отметку, если деталь ушла дальше', () => {
    let s = initial()
    const t = queue(s, 0)[0]!
    s = reducer(s, { type: 'done', ids: [t.key], stage: 0, label: '' })
    const e = s.log.at(-1)!
    s = reducer(s, { type: 'done', ids: [t.key], stage: 1, label: '' })
    expect(reducer(s, { type: 'cancel', entry: e.id })).toBe(s)
  })
  it('заказ с пометкой мастера идёт первым', () => {
    const s = reducer(initial(), { type: 'first', order: 217 })
    expect(queue(s, 2)[0]!.module.order).toBe(217)
    expect(queue(reducer(s, { type: 'first', order: 217 }), 2)[0]!.module.order).toBe(214)
  })
})

describe('сроки', () => {
  it('сначала опаздывает только кухня, на два дня', () => {
    const late = schedule(initial()).filter(p => p.late)
    expect(late.map(p => [p.order.n, p.day, p.late])).toEqual([[214, 16, 2]])
  })
  it('кромку привезли раньше: кухня готова раньше', () => {
    const s = reducer(initial(), { type: 'supply' })
    expect(stuck(s, kitchen)).toHaveLength(0)
    expect(plan(s, 214).end).toBeLessThan(plan(initial(), 214).end)
  })
  it('перенос срока убирает опоздание', () => {
    expect(plan(reducer(initial(), { type: 'due', order: 214, day: 16 }), 214).late).toBe(0)
  })
  it('на участке не идут два заказа сразу', () => {
    const bars = schedule(initial()).flatMap(p => p.bars)
    for (const a of bars) for (const b of bars) if (a !== b && a.stage === b.stage) expect(a.to <= b.from + 1e-9 || b.to <= a.from + 1e-9).toBe(true)
  })
  it('весь цех можно довести до упаковки', () => {
    let s = initial()
    s = reducer(s, { type: 'supply' })
    for (let k = 0; k < DONE; k++) for (const t of queue(s, k)) s = reducer(s, { type: 'done', ids: t.parts.map(p => p.id), stage: k, label: '' })
    expect(schedule(s).every(p => p.done && !p.late)).toBe(true)
  })
})

describe('сохранение', () => {
  it('читает своё и отбрасывает испорченное', () => {
    const s = initial()
    expect(parse(JSON.stringify(s))?.parts).toEqual(s.parts)
    for (const bad of [null, '{', '{}', JSON.stringify({ parts: { x: { stage: 9 } }, due: {} })]) expect(parse(bad)).toBeNull()
  })
})
