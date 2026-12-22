import type { ModuleName } from '@muninn/core'

/*
 * Qué bloques salen en Inicio y cómo se reparten la pantalla (ADR-0092). Lógica pura: Inicio cabe entero en un teléfono
 * de 390 × 844 y en una ventana de 1280 × 720, así que cada combinación de módulos tiene aquí sus bloques y sus filas.
 */

export type BlockId =
  | 'charges'
  | 'tasks'
  /** `tasks` activo, pero sin proyectos o sin tareas: cómo empezar. */
  | 'start'
  | 'month'
  | 'transactions'
  | 'notes'
  | 'inProgress'
  | 'upcoming'
  | 'projects'
  | 'week'
  | 'news'

export type HomeSize = 'phone' | 'tablet' | 'desktop'

export interface HomeState {
  modules: ReadonlySet<ModuleName>
  tasks: 'noProjects' | 'noTasks' | 'ready'
  /** Hay cobros que avisar: sin ellos, su bloque no ocupa sitio. */
  charges: boolean
}

export interface PlacedBlock {
  id: BlockId
  /** El principal del primer módulo activo: se enseña en grande. */
  lead: boolean
  /** Filas (o grupos del plan) como mucho. En el ordenador, los bloques sin `rows` enseñan las que quepan. */
  rows?: number
  cols: number
  tall: number
}

export interface HomeLayout {
  cols: number
  /** Filas de la rejilla en el ordenador; en los demás tamaños cada bloque mide lo que su contenido. */
  rows: number
  /** La primera fila mide lo que los cobros y la segunda se queda el resto. */
  shortFirstRow?: boolean
  blocks: PlacedBlock[]
}

/** Módulos con algo que crear o que contar arriba, en el orden de Inicio. */
export const HOME_MODULES = ['tasks', 'finance', 'notes', 'news'] as const
export type HomeModule = (typeof HOME_MODULES)[number]

export const firstModule = (modules: ReadonlySet<ModuleName>): HomeModule | null =>
  HOME_MODULES.find((id) => modules.has(id)) ?? null

function leadBlock({ modules, tasks }: HomeState): BlockId | null {
  const first = firstModule(modules)
  if (first === 'tasks') return tasks === 'ready' ? 'tasks' : 'start'
  return first === 'finance' ? 'month' : first
}

/** Todo lo que aporta cada módulo, sin el principal y en su orden. */
function otherBlocks(s: HomeState, lead: BlockId): BlockId[] {
  const has = (id: ModuleName) => s.modules.has(id)
  const ready = lead === 'tasks'
  const out: (BlockId | false)[] = [
    has('finance') && s.charges && 'charges',
    has('finance') && (lead === 'month' ? 'transactions' : 'month'),
    ready && 'inProgress',
    has('notes') && lead !== 'notes' && 'notes',
    ready && 'upcoming',
    (ready || (lead === 'start' && s.tasks === 'noTasks')) && 'projects',
    ready && 'week',
    has('news') && lead !== 'news' && 'news',
  ]
  return out.filter((id) => id !== false)
}

/** Rejilla del ordenador según cuántos bloques acompañan al principal: siempre sale llena, sin huecos. */
interface Grid {
  cols: number
  rows: number
  lead: [number, number]
  /** El acompañante que ocupa dos columnas. */
  wide?: number
}
const FULL: Grid = { cols: 4, rows: 3, lead: [2, 2] }
const GRID: Grid[] = [
  { cols: 3, rows: 1, lead: [3, 1] },
  { cols: 3, rows: 1, lead: [2, 1] },
  { cols: 3, rows: 2, lead: [2, 2] },
  { cols: 3, rows: 2, lead: [2, 1], wide: 2 },
  { cols: 3, rows: 2, lead: [2, 1] },
  { cols: 3, rows: 3, lead: [2, 2] },
  { cols: 4, rows: 2, lead: [2, 1] },
  { cols: 4, rows: 3, lead: [2, 2], wide: 4 },
  FULL,
]

/** Filas de los bloques que no se estiran con la ventana. */
const FIXED_ROWS: Partial<Record<BlockId, number>> = { charges: 2, news: 3 }

function desktop(lead: BlockId, others: BlockId[]): HomeLayout {
  const grid = GRID[others.length] ?? FULL
  return {
    cols: grid.cols,
    rows: grid.rows,
    shortFirstRow: others.length === 2 && others[0] === 'charges',
    blocks: [
      {
        id: lead,
        lead: true,
        // La nómina en una sola fila de las varias que hay: con menos alto, menos grupos.
        rows: lead === 'month' && grid.rows > grid.lead[1] ? 3 : undefined,
        cols: grid.lead[0],
        tall: grid.lead[1],
      },
      ...others.map((id, i) => ({
        id,
        lead: false,
        rows: FIXED_ROWS[id],
        cols: i === grid.wide ? 2 : 1,
        tall: 1,
      })),
    ],
  }
}

function tablet(lead: BlockId, others: BlockId[]): HomeLayout {
  // Con todos los módulos, los titulares no caben: están en su sección.
  const rest = others.filter((id) => id !== 'charges' && (id !== 'news' || others.length < 8))
  const block = (id: BlockId, rows: number, cols: number): PlacedBlock => ({
    id,
    lead: id === lead,
    rows,
    cols,
    tall: 1,
  })
  return {
    cols: 2,
    rows: 0,
    blocks: [
      ...(others.includes('charges') ? [block('charges', 2, 2)] : []),
      block(lead, rest.length > 2 ? 5 : 10, 2),
      // Con un número impar, el último ocupa la fila entera.
      ...rest.map((id, i) => block(id, 3, rest.length % 2 === 1 && i === rest.length - 1 ? 2 : 1)),
    ],
  }
}

function phone(lead: BlockId, others: BlockId[]): HomeLayout {
  const has = (id: BlockId) => others.includes(id)
  const out: PlacedBlock[] = []
  const add = (id: BlockId, rows?: number, cols = 2) => {
    if (id === lead || has(id)) out.push({ id, lead: id === lead, rows, cols, tall: 1 })
  }
  // Con más cosas debajo, el próximo cobro se queda en una línea.
  const extras = others.filter((id) => id === 'notes' || id === 'news').length
  add('charges', lead === 'month' && extras === 0 ? 2 : 1)
  if (lead === 'tasks' || lead === 'start') {
    const side = has('month') || has('notes')
    add(lead, side ? 4 : 5)
    const half = has('month') && has('notes') ? 1 : 2
    add('month', undefined, half)
    add('notes', 3, half)
    add('inProgress', 2)
    if (!side) add(has('news') ? 'news' : 'upcoming', 3)
  } else {
    add(lead, extras || lead === 'month' ? 5 : 10)
    // Los cobros quitan una fila a cada lista de abajo.
    const rows = has('charges') ? 2 : 3
    if (extras < 2) add('transactions', rows + (extras ? 0 : 1))
    if (lead !== 'notes') add('notes', rows)
    if (lead !== 'news') add('news', lead === 'month' ? rows : 3)
  }
  return { cols: 2, rows: 0, blocks: out }
}

/** Los bloques de Inicio para esos módulos y ese tamaño, o `null` si ningún módulo activo aporta nada. */
export function homeLayout(state: HomeState, size: HomeSize): HomeLayout | null {
  const lead = leadBlock(state)
  if (!lead) return null
  const others = otherBlocks(state, lead)
  return size === 'phone'
    ? phone(lead, others)
    : size === 'tablet'
      ? tablet(lead, others)
      : desktop(lead, others)
}
