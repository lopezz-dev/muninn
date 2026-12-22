import type { ModuleName } from '@muninn/core'
import { describe, expect, it } from 'vitest'
import { type HomeState, homeLayout, type PlacedBlock } from '../src/screens/inicio/layout'

const state = (modules: ModuleName[], rest: Partial<HomeState> = {}): HomeState => ({
  modules: new Set(modules),
  tasks: 'ready',
  charges: true,
  ...rest,
})
const ids = (blocks?: PlacedBlock[]) => blocks?.map((b) => b.id)

const CONTENT: ModuleName[] = ['tasks', 'finance', 'notes', 'news']
/** Todas las combinaciones de módulos, estados de tareas y con o sin cobros. */
const everyState = Array.from({ length: 16 }, (_, n) => CONTENT.filter((_, i) => n & (1 << i)))
  .filter((modules) => modules.length)
  .flatMap((modules) =>
    (['noProjects', 'noTasks', 'ready'] as const).flatMap((tasks) =>
      [true, false].map((charges) => state(modules, { tasks, charges })),
    ),
  )

/** Coloca los bloques como `grid-auto-flow: row` y devuelve cuántas filas usa y cuántas celdas quedan vacías. */
function pack(blocks: PlacedBlock[], cols: number) {
  const taken = new Set<string>()
  let rows = 0
  let row = 0
  let col = 0
  for (const b of blocks) {
    const free = () =>
      col + b.cols <= cols &&
      Array.from({ length: b.cols * b.tall }, (_, i) => i).every(
        (i) => !taken.has(`${row + Math.floor(i / b.cols)},${col + (i % b.cols)}`),
      )
    while (!free()) {
      col++
      if (col >= cols) {
        col = 0
        row++
      }
    }
    for (let i = 0; i < b.cols * b.tall; i++)
      taken.add(`${row + Math.floor(i / b.cols)},${col + (i % b.cols)}`)
    rows = Math.max(rows, row + b.tall)
  }
  return { rows, holes: rows * cols - taken.size }
}

describe('homeLayout (ADR-0092)', () => {
  it('solo Finanzas: nada de tareas, en ningún tamaño', () => {
    const s = state(['finance'])
    expect(ids(homeLayout(s, 'phone')?.blocks)).toEqual(['charges', 'month', 'transactions'])
    expect(ids(homeLayout(s, 'desktop')?.blocks)).toEqual(['month', 'charges', 'transactions'])
    expect(homeLayout(s, 'desktop')?.blocks[0]?.lead).toBe(true)
  })

  it('con varios módulos, las tareas mandan y en el teléfono sobran los secundarios', () => {
    const s = state(['tasks', 'finance', 'notes', 'news'])
    expect(ids(homeLayout(s, 'phone')?.blocks)).toEqual([
      'charges',
      'tasks',
      'month',
      'notes',
      'inProgress',
    ])
    expect(homeLayout(s, 'phone')?.blocks.find((b) => b.id === 'month')).toMatchObject({
      cols: 1,
      lead: false,
    })
    expect(homeLayout(s, 'desktop')?.blocks).toHaveLength(9)
  })

  it('un módulo apagado no pone ningún bloque', () => {
    const owner: Record<string, ModuleName> = {
      charges: 'finance',
      month: 'finance',
      transactions: 'finance',
      notes: 'notes',
      news: 'news',
    }
    for (const s of everyState)
      for (const size of ['phone', 'tablet', 'desktop'] as const)
        for (const b of homeLayout(s, size)?.blocks ?? [])
          expect(s.modules.has(owner[b.id] ?? 'tasks')).toBe(true)
  })

  it('sin proyectos ofrece empezar uno, y no enseña bloques vacíos', () => {
    const s = state(['tasks', 'notes'], { tasks: 'noProjects' })
    expect(ids(homeLayout(s, 'desktop')?.blocks)).toEqual(['start', 'notes'])
  })

  it('sin cobros, su bloque no ocupa sitio', () => {
    for (const s of everyState.filter((x) => !x.charges))
      expect(ids(homeLayout(s, 'desktop')?.blocks)).not.toContain('charges')
  })

  it('en el ordenador la rejilla sale llena y con sus filas; en los demás, sin huecos', () => {
    for (const s of everyState) {
      const desktop = homeLayout(s, 'desktop')
      expect(desktop && pack(desktop.blocks, desktop.cols)).toEqual({
        rows: desktop?.rows,
        holes: 0,
      })
      for (const size of ['phone', 'tablet'] as const) {
        const l = homeLayout(s, size)
        expect(l && pack(l.blocks, l.cols).holes).toBe(0)
      }
    }
  })

  it('fuera del ordenador todas las listas llevan tope de filas', () => {
    for (const s of everyState)
      for (const size of ['phone', 'tablet'] as const)
        for (const b of homeLayout(s, size)?.blocks ?? [])
          if (b.id !== 'month') expect(b.rows).toBeGreaterThan(0)
  })

  it('sin módulos que aporten nada, no hay bloques', () => {
    expect(homeLayout(state(['github']), 'phone')).toBeNull()
    expect(homeLayout(state([]), 'desktop')).toBeNull()
  })
})
