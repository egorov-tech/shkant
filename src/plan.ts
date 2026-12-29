import { DONE, ORDERS, partsOf, type Order } from './model'
import { rank, type State } from './shop'

/** Рабочие дни апреля 2027. Время в плане считается сменами от утра 12 апреля. */
export const DAYS = [12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 26, 27, 28, 29, 30]
export const NOW = 1.45
const SUPPLY = 2.4 // кромку «шалфей» привезут 14 апреля
const TOMORROW = 2 // остальные проблемы по плану снимают к утру
/** Сколько деталей участок проходит за смену */
const RATE = [30, 50, 58, 62, 70]

export type Bar = { stage: number; from: number; to: number }
export type Plan = { order: Order; bars: Bar[]; end: number; day: number; late: number; done: boolean }

/** Участок ведёт один заказ за раз и первым берёт тот, который может начать раньше; ближний срок пропускают вперёд. */
export function schedule(s: State): Plan[] {
  const free = STAGE_IDS.map(() => NOW)
  const jobs = ORDERS.map(o => {
    const ps = partsOf(o).map(p => s.parts[p.id] ?? { stage: 0 })
    return {
      o, next: 0, ready: NOW, bars: [] as Bar[],
      left: STAGE_IDS.map(k => ps.filter(p => p.stage <= k).length),
      hold: STAGE_IDS.map(k => Math.max(0, ...ps.filter(p => p.problem && p.stage === k).map(p => (p.problem === 'supply' ? SUPPLY : TOMORROW)))),
    }
  })
  for (;;) {
    const open = jobs.flatMap(j => {
      while (j.next < DONE && !j.left[j.next]) j.next++
      if (j.next >= DONE) return []
      const at = Math.max(j.ready, free[j.next]!, j.hold[j.next]!)
      return [{ j, at, to: at + j.left[j.next]! / RATE[j.next]!, due: rank(s, j.o.n) }]
    })
    let best = open.sort((a, b) => a.at - b.at || a.due - b.due)[0]
    // Не занимать участок заказом с дальним сроком, если вот-вот подойдёт срочный
    const urgent = open.filter(c => c.j.next === best?.j.next && c.due < best.due && c.at < best.to)
    best = urgent.sort((a, b) => a.due - b.due)[0] ?? best
    if (!best) break
    const { j, at, to } = best, k = j.next
    j.bars.push({ stage: k, from: at, to })
    j.ready = free[k] = to
    j.next++
  }
  return jobs.map(j => {
    const done = !j.bars.length
    const day = DAYS[Math.min(DAYS.length - 1, Math.floor(j.ready - 1e-9))]!
    return { order: j.o, bars: j.bars, end: j.ready, day, late: done ? 0 : Math.max(0, DAYS.indexOf(day) - DAYS.indexOf(s.due[j.o.n]!)), done }
  })
}
const STAGE_IDS = Array.from({ length: DONE }, (_, i) => i)
