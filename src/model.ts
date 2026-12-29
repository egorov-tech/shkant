/** Изделия цеха: заказ → модуль → деталь. Все размеры в миллиметрах, вид спереди, y от пола. */
export const STAGES = ['Раскрой', 'Кромка', 'Присадка', 'Сборка', 'Упаковка'] as const
export const DONE = STAGES.length

export type Rect = { x: number; y: number; w: number; h: number }
export type Part = Rect & {
  id: string; order: number; module: string; name: string
  /** Габариты самой детали, а не её вида спереди */
  long: number; short: number; holes: number; edges: 1 | 4; decor?: string
}
export type Module = Rect & { id: string; order: number; name: string; parts: Part[] }
export type Order = {
  n: number; title: string; due: number; start: number
  width: number; height: number; decor: string; decorName: string; modules: Module[]
}

const T = 50 // торец на чертеже толще настоящих 16 мм, иначе его не видно
const OAK = '#c79a62'

type Opt = { depth: number; shelves?: number; fronts?: string[] }

function cabinet(order: number, i: number, name: string, r: Rect, o: Opt): Module {
  const id = `${order}-${i + 1}`
  const parts: Part[] = []
  const add = (name: string, rect: Rect, a: number, b: number, holes: number, edges: 1 | 4 = 1) =>
    parts.push({ ...rect, id: `${id}-${parts.length + 1}`, order, module: id, name, long: Math.max(a, b), short: Math.min(a, b), holes, edges })
  const inner = r.w - 2 * T
  const side = r.h > 1500 ? 14 : 8
  add('Боковина левая', { x: r.x, y: r.y, w: T, h: r.h }, r.h, o.depth, side)
  add('Боковина правая', { x: r.x + r.w - T, y: r.y, w: T, h: r.h }, r.h, o.depth, side)
  add('Дно', { x: r.x + T, y: r.y, w: inner, h: T }, r.w - 32, o.depth, 4)
  add('Крышка', { x: r.x + T, y: r.y + r.h - T, w: inner, h: T }, r.w - 32, o.depth, 4)
  const free = r.h - 2 * T
  const shelves = o.shelves ?? 0
  for (let s = 0; s < shelves; s++)
    add(`Полка ${s + 1}`, { x: r.x + T, y: r.y + T + (free * (s + 1)) / (shelves + 1) - T / 2, w: inner, h: T }, r.w - 32, o.depth - 20, 4)
  const fronts = o.fronts ?? []
  fronts.forEach((f, k) =>
    add(f, { x: r.x + T, y: r.y + T + (free * k) / fronts.length, w: inner, h: free / fronts.length }, Math.round(r.h / fronts.length) - 4, r.w - 4, 2, 4))
  return { ...r, id, order, name, parts }
}

function custom(order: number, i: number, name: string, r: Rect, list: [string, Rect, number, number, number, 1 | 4, string?][]): Module {
  const id = `${order}-${i + 1}`
  return { ...r, id, order, name, parts: list.map(([name, rect, long, short, holes, edges, decor], k) => ({ ...rect, id: `${id}-${k + 1}`, order, module: id, name, long, short, holes, edges, decor })) }
}

const row = (n: number, f: (i: number) => Module) => Array.from({ length: n }, (_, i) => f(i))

export const ORDERS: Order[] = [
  { n: 212, title: 'Стеллаж', due: 13, start: 0, width: 1200, height: 2000, decor: OAK, decorName: 'дуб',
    modules: row(3, i => cabinet(212, i, `Секция ${i + 1}`, { x: i * 400, y: 0, w: 400, h: 2000 }, { depth: 320, shelves: 3 })) },
  { n: 214, title: 'Кухня', due: 14, start: 0, width: 3200, height: 2200, decor: '#8fae97', decorName: 'шалфей',
    modules: [
      ...row(5, i => cabinet(214, i, `Верхний шкаф ${i + 1}`, { x: i * 640, y: 1400, w: 640, h: 800 }, { depth: 320, fronts: ['Фасад'] })),
      ...row(5, i => cabinet(214, i + 5, `Нижний шкаф ${i + 1}`, { x: i * 640, y: 100, w: 640, h: 720 }, { depth: 560, fronts: ['Фасад'] })),
      custom(214, 10, 'Столешница и цоколь', { x: 0, y: 0, w: 3200, h: 880 }, [
        ['Столешница', { x: 0, y: 820, w: 3200, h: 60 }, 3200, 600, 8, 1, OAK],
        ['Цоколь', { x: 0, y: 0, w: 3200, h: 100 }, 3200, 100, 6, 1, '#59636a'],
      ]),
    ] },
  { n: 219, title: 'Стол для переговорной', due: 15, start: 0, width: 2400, height: 750, decor: OAK, decorName: 'дуб',
    modules: [custom(219, 0, 'Стол', { x: 0, y: 0, w: 2400, h: 750 }, [
      ['Столешница', { x: 0, y: 690, w: 2400, h: 60 }, 2400, 1000, 12, 4],
      ['Опора левая', { x: 140, y: 0, w: 90, h: 690 }, 690, 800, 6, 4, '#59636a'],
      ['Опора правая', { x: 2170, y: 0, w: 90, h: 690 }, 690, 800, 6, 4, '#59636a'],
      ['Царга', { x: 230, y: 500, w: 1940, h: 190 }, 1940, 190, 4, 1],
      ['Проножка', { x: 230, y: 130, w: 1940, h: 90 }, 1940, 90, 4, 1],
    ])] },
  { n: 217, title: 'Шкаф-купе', due: 16, start: 0, width: 2400, height: 2400, decor: '#6d787f', decorName: 'графит',
    modules: row(3, i => cabinet(217, i, `Секция ${i + 1}`, { x: i * 800, y: 0, w: 800, h: 2400 }, { depth: 600, fronts: ['Дверь'] })) },
  { n: 221, title: 'Тумбы, 3 штуки', due: 16, start: 0, width: 1700, height: 550, decor: '#8f6249', decorName: 'орех',
    modules: row(3, i => cabinet(221, i, `Тумба ${i + 1}`, { x: i * 600, y: 0, w: 500, h: 550 }, { depth: 450, fronts: ['Фасад нижнего ящика', 'Фасад верхнего ящика'] })) },
  { n: 220, title: 'Гардеробная', due: 21, start: 1, width: 3000, height: 2400, decor: '#b3ab98', decorName: 'лён',
    modules: row(5, i => cabinet(220, i, `Секция ${i + 1}`, { x: i * 600, y: 0, w: 600, h: 2400 }, { depth: 500, shelves: 3 })) },
]

export const MODULES = ORDERS.flatMap(o => o.modules)
export const PARTS = MODULES.flatMap(m => m.parts)
export const partById = new Map(PARTS.map(p => [p.id, p]))
export const moduleById = new Map(MODULES.map(m => [m.id, m]))
export const orderByN = new Map(ORDERS.map(o => [o.n, o]))
export const partsOf = (o: Order) => o.modules.flatMap(m => m.parts)

export function plural(n: number, one: string, few: string, many: string) {
  const a = n % 100, b = n % 10
  return `${n} ${a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many}`
}
export const details = (n: number) => plural(n, 'деталь', 'детали', 'деталей')
