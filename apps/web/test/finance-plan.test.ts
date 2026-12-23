import { createMemoryStore, createMuninn, type MonthPlan, type PlanGroup } from '@muninn/core'
import { notify } from '@muninn/ui'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  byUrgency,
  type DraftGroup,
  draftInput,
  eurosText,
  meterMax,
  monthInText,
  overviewRows,
  planSegments,
  shareText,
  stepTarget,
  toggleCategory,
} from '../src/lib/finance-plan'
import { keepAsIncome, linkRefund, savePlan } from '../src/lib/finance-plan-actions'
import { clickUndo } from './undo'

vi.mock('@muninn/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@muninn/ui')>()),
  notify: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}))

beforeEach(() => vi.clearAllMocks())

const group = (p: Partial<PlanGroup>): PlanGroup => ({
  groupId: 'g',
  name: 'Fijos',
  color: 'blue',
  amount: 0,
  share: 0,
  target: 30,
  targetAmount: 0,
  left: 0,
  ...p,
})
const plan = (p: Partial<MonthPlan>): MonthPlan => ({
  base: 1000,
  baseMonth: '2026-11',
  estimated: false,
  cost: 0,
  groups: [],
  hasPlan: true,
  keep: null,
  otherIncome: 0,
  review: { amount: 0, items: [] },
  ...p,
})
const draft = (key: string, targetPct: number, categoryIds: string[] = []): DraftGroup => ({
  key,
  name: key,
  color: 'blue',
  targetPct,
  categoryIds,
})

describe('reparto · textos', () => {
  it('euros redondos, y con céntimos por debajo de uno', () => {
    expect(eurosText(110000)).toBe('1.100 €')
    expect(eurosText(-4049)).toBe('40 €')
    expect(eurosText(40)).toBe('0,40 €')
    expect(eurosText(0)).toBe('0 €')
  })
  it('partes de la nómina y mes dentro de una frase', () => {
    expect(shareText(0.554)).toBe('55 %')
    expect(shareText(-0.12)).toBe('−12 %')
    expect(shareText(-0.001)).toBe('0 %')
    expect(monthInText('2026-10')).toBe('octubre 2026')
  })
})

describe('reparto · barras', () => {
  it('la barra apilada suma 1 con lo que te quedas', () => {
    const s = planSegments(
      plan({
        cost: 400,
        groups: [group({ amount: 400 }), group({ groupId: 'h', amount: 0 })],
        keep: { amount: 600, share: 0.6, target: 50, targetAmount: 500, left: 100 },
      }),
    )
    expect(s.map((x) => [x.key, x.part])).toEqual([
      ['g', 0.4],
      ['keep', 0.6],
    ])
  })
  it('si gastas más que la nómina, el total es el gasto', () => {
    const s = planSegments(
      plan({
        cost: 2000,
        groups: [group({ amount: 2000 })],
        keep: { amount: -1000, share: -1, target: 50, targetAmount: 500, left: -1500 },
      }),
    )
    expect(s).toEqual([{ key: 'g', color: 'blue', part: 1 }])
  })
  it('la escala deja sitio al mayor gasto y al mayor objetivo', () => {
    expect(meterMax([group({ share: 0.25, target: 30 })])).toBeCloseTo(0.375)
    expect(meterMax([group({ share: 0.8, target: 30 })])).toBeCloseTo(1)
  })
})

describe('reparto · editor', () => {
  it('los objetivos no bajan de 0 ni suman más de 100', () => {
    const g = [draft('a', 50), draft('b', 48)]
    expect(stepTarget(g, 'a', 5)[0]?.targetPct).toBe(52)
    expect(stepTarget([draft('a', 3)], 'a', -5)[0]?.targetPct).toBe(0)
    expect(stepTarget([draft('a', 100)], 'a', -5)[0]?.targetPct).toBe(95)
  })
  it('una categoría está en un solo grupo', () => {
    const g = [draft('a', 10, ['x']), draft('b', 10)]
    const moved = toggleCategory(g, 'b', 'x')
    expect(moved.map((d) => d.categoryIds)).toEqual([[], ['x']])
    expect(toggleCategory(moved, 'b', 'x').map((d) => d.categoryIds)).toEqual([[], []])
  })
})

describe('reparto · lo que cabe en el Resumen', () => {
  const state = {
    size: 'phone',
    notices: 2,
    hasPlan: true,
    estimated: false,
    overspent: false,
    noSalary: false,
  } as const

  it('primero los grupos en los que te pasas; el resto, en el orden del plan', () => {
    const list = [
      group({ groupId: 'a', left: 100 }),
      group({ groupId: 'b', left: -5 }),
      group({ groupId: 'c', left: null }),
      group({ groupId: 'd', left: -900 }),
    ]
    expect(byUrgency(list).map((g) => g.groupId)).toEqual(['b', 'd', 'a', 'c'])
    expect(list[0]?.groupId).toBe('a')
  })
  it('cada aviso y cada línea de más quitan una fila', () => {
    expect(overviewRows(state)).toBe(5)
    expect(overviewRows({ ...state, notices: 0 })).toBe(7)
    expect(overviewRows({ ...state, estimated: true })).toBe(4)
    expect(overviewRows({ ...state, hasPlan: false })).toBe(4)
    expect(overviewRows({ ...state, short: true })).toBe(4)
    expect(overviewRows({ ...state, size: 'tablet' })).toBeGreaterThan(overviewRows(state))
  })
  it('nunca se queda sin filas', () => {
    expect(
      overviewRows({ ...state, notices: 2, hasPlan: false, estimated: true, noSalary: true }),
    ).toBeGreaterThanOrEqual(2)
  })
})

describe('reparto · acciones', () => {
  async function setup() {
    const m = createMuninn(createMemoryStore())
    const qc = new QueryClient()
    const account = await m.finance.accounts.create({ name: 'Corriente', kind: 'checking' })
    const categories = await m.finance.categories.list()
    return { m, qc, account, categories }
  }

  it('guarda el plan y el día de corte, y «Deshacer» devuelve los dos', async () => {
    const { m, qc } = await setup()
    const input = draftInput([draft('Ocio', 10)])
    expect(await savePlan(m, qc, input, { from: 25, to: null })).toBe(true)
    expect((await m.finance.plan.get()).map((g) => g.name)).toEqual(['Ocio'])
    expect((await m.settings.get()).preferences.finance).toEqual({ salaryCutoffDay: null })
    await clickUndo()
    expect(await m.finance.plan.get()).toEqual([])
    expect((await m.settings.get()).preferences.finance).toEqual({ salaryCutoffDay: 25 })
  })

  it('si no se puede guardar, lo dice y no cambia nada', async () => {
    const { m, qc } = await setup()
    expect(await savePlan(m, qc, draftInput([draft('A', 70), draft('B', 70)]))).toBe(false)
    expect(notify.error).toHaveBeenCalled()
    expect(await m.finance.plan.get()).toEqual([])
  })

  it('enlaza una devolución y «Deshacer» la suelta', async () => {
    const { m, qc, account } = await setup()
    const base = { accountId: account.id, date: '2026-11-05' }
    const dinner = await m.finance.transactions.create({ ...base, kind: 'expense', amount: 3450 })
    const bizum = await m.finance.transactions.create({ ...base, kind: 'income', amount: 1700 })
    expect(await linkRefund(m, qc, bizum, dinner)).toBe(true)
    expect((await m.finance.transactions.get(bizum.id)).refundOf).toBe(dinner.id)
    await clickUndo()
    expect((await m.finance.transactions.get(bizum.id)).refundOf).toBeNull()
  })

  it('«No es una devolución» lo deja como otro ingreso', async () => {
    const { m, qc, account } = await setup()
    const review = await m.finance.categories.create({
      name: 'Bizum',
      kind: 'income',
      incomeRole: 'review',
    })
    const bizum = await m.finance.transactions.create({
      kind: 'income',
      amount: 1700,
      accountId: account.id,
      date: '2026-11-05',
      categoryId: review.id,
    })
    const all = await m.finance.categories.list()
    expect(await keepAsIncome(m, qc, bizum, all)).toBe(true)
    expect((await m.finance.report.month('2026-11')).plan.review.items).toEqual([])
    await clickUndo()
    expect((await m.finance.report.month('2026-11')).plan.review.items).toHaveLength(1)
  })
})
