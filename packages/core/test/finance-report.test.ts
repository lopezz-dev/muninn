import { describe, expect, it } from 'vitest'
import {
  createMemoryStore,
  createMuninn,
  type Transaction,
  totalsOf,
  ValidationError,
} from '../src'

const clock = new Date('2026-10-21T10:00:00Z')

async function setup() {
  const store = createMemoryStore(undefined, { now: () => clock.toISOString() })
  const app = createMuninn(store, { now: () => clock, timeZone: 'UTC', locale: () => 'es' })
  const f = app.finance
  const checking = await f.accounts.create({ name: 'Imagin', kind: 'checking' })
  const savings = await f.accounts.create({ name: 'Hucha', kind: 'savings' })
  const savings2 = await f.accounts.create({ name: 'Hucha 2', kind: 'savings' })
  const fund = await f.accounts.create({ name: 'Fondo', kind: 'investment' })
  const cats = await f.categories.list()
  const cat = (key: string) => cats.find((c) => c.key === key)?.id ?? null
  const T = f.transactions
  // Septiembre
  await T.create({ kind: 'income', amount: 200_000, accountId: checking.id, date: '2026-09-01' })
  await T.create({
    kind: 'expense',
    amount: 60_000,
    accountId: checking.id,
    categoryId: cat('housing'),
    date: '2026-09-01',
  })
  await T.create({
    kind: 'expense',
    amount: 20_000,
    accountId: checking.id,
    categoryId: cat('leisure'),
    date: '2026-09-12',
  })
  // Octubre
  await T.create({
    kind: 'income',
    amount: 210_000,
    accountId: checking.id,
    categoryId: cat('salary'),
    date: '2026-10-01',
  })
  await T.create({
    kind: 'income',
    amount: 85_000,
    accountId: checking.id,
    categoryId: cat('invoices'),
    date: '2026-10-14',
  })
  await T.create({
    kind: 'expense',
    amount: 65_000,
    accountId: checking.id,
    categoryId: cat('housing'),
    date: '2026-10-01',
  })
  await T.create({
    kind: 'expense',
    amount: 24_180,
    accountId: checking.id,
    categoryId: cat('groceries'),
    date: '2026-10-19',
  })
  await T.create({ kind: 'expense', amount: 5_500, accountId: checking.id, date: '2026-10-20' })
  await T.create({
    kind: 'transfer',
    amount: 60_000,
    accountId: checking.id,
    toAccountId: savings.id,
    date: '2026-10-05',
  })
  await T.create({
    kind: 'transfer',
    amount: 10_000,
    accountId: savings.id,
    toAccountId: checking.id,
    date: '2026-10-20',
  })
  await T.create({
    kind: 'transfer',
    amount: 5_000,
    accountId: savings.id,
    toAccountId: savings2.id,
    date: '2026-10-21',
  })
  await T.create({
    kind: 'transfer',
    amount: 30_000,
    accountId: checking.id,
    toAccountId: fund.id,
    date: '2026-10-05',
  })
  const archived = await T.create({
    kind: 'expense',
    amount: 99_999,
    accountId: checking.id,
    date: '2026-10-02',
  })
  await T.archive(archived.id)
  // Noviembre (fuera del mes pedido)
  await T.create({ kind: 'expense', amount: 1_000, accountId: checking.id, date: '2026-11-01' })
  return { f }
}

describe('panel mensual', () => {
  it('entradas, salidas, ahorro, inversión, libre y tasa de ahorro', async () => {
    const { f } = await setup()
    const r = await f.report.month('2026-10')
    expect(r.income).toBe(295_000)
    expect(r.expenses).toBe(65_000 + 24_180 + 5_500)
    // Entre dos huchas no cuenta; sacar de la hucha resta.
    expect(r.savings).toBe(60_000 - 10_000)
    expect(r.investment).toBe(30_000)
    expect(r.free).toBe(295_000 - 94_680 - 50_000 - 30_000)
    // Sobre la nómina, no sobre todo lo que entra (ADR-0091).
    expect(r.savingsRate).toBeCloseTo((210_000 - 94_680) / 210_000)
  })

  it('compara con el mes anterior', async () => {
    const { f } = await setup()
    const r = await f.report.month('2026-10')
    expect(r.previous).toMatchObject({ month: '2026-09', income: 200_000, expenses: 80_000 })
    // Septiembre no tiene nómina ni la hay antes.
    expect(r.previous.savingsRate).toBeNull()
  })

  it('gasto por categoría, con el mes anterior y su parte de la nómina', async () => {
    const { f } = await setup()
    const r = await f.report.month('2026-10')
    expect(r.byCategory.map((c) => [c.name, c.amount, c.previous])).toEqual([
      ['Vivienda', 65_000, 60_000],
      ['Supermercado', 24_180, 0],
      ['Sin categoría', 5_500, 0],
      ['Ocio', 0, 20_000],
    ])
    expect(r.byCategory[0]?.share).toBeCloseTo(65_000 / 210_000)
  })

  it('histórico de los últimos meses, del más antiguo al pedido', async () => {
    const { f } = await setup()
    const r = await f.report.month('2026-10')
    expect(r.history.map((h) => h.month)).toEqual([
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
    ])
    expect(r.history.at(-2)).toEqual({
      month: '2026-09',
      income: 200_000,
      expenses: 80_000,
      savingsRate: null,
    })
    expect((await f.report.month('2026-10', { months: 3 })).history).toHaveLength(3)
  })

  it('sin ingresos no hay tasa; mes vacío a cero; mes mal escrito, error', async () => {
    const { f } = await setup()
    const empty = await f.report.month('2025-01')
    expect(empty).toMatchObject({ income: 0, expenses: 0, savingsRate: null, byCategory: [] })
    await expect(f.report.month('2026-13')).rejects.toThrow(ValidationError)
  })
})

/** Movimiento mínimo para `totalsOf` (ADR-0089). */
let seq = 0
function tx(
  kind: Transaction['kind'],
  amount: number,
  accountId: string,
  toAccountId?: string,
): Transaction {
  seq += 1
  return {
    id: `t${seq}`,
    kind,
    amount,
    date: '2026-11-15',
    accountId,
    toAccountId: toAccountId ?? null,
    categoryId: null,
    concept: '',
    note: '',
    archivedAt: null,
  } as unknown as Transaction
}

const kinds = new Map([
  ['cc', { kind: 'checking' as const }],
  ['cash', { kind: 'cash' as const }],
  ['hucha', { kind: 'savings' as const }],
  ['hucha2', { kind: 'savings' as const }],
  ['broker', { kind: 'investment' as const }],
])

function expectIdentity(r: ReturnType<typeof totalsOf>) {
  expect(r.income - r.expenses).toBe(r.free + r.savings + r.investment)
}

describe('ahorro, inversión y libre como variación neta (ADR-0089)', () => {
  it('nómina en la hucha: la hucha crece aunque se rellene la corriente desde ella', () => {
    const r = totalsOf(
      '2026-11',
      [
        tx('income', 200_000, 'hucha'),
        tx('expense', 5_000, 'hucha'),
        tx('transfer', 130_000, 'hucha', 'cc'),
        tx('transfer', 40_000, 'hucha', 'broker'),
        tx('transfer', 8_000, 'cc', 'hucha'),
        tx('income', 80_000, 'cc'),
        tx('expense', 195_000, 'cc'),
      ],
      kinds,
    )
    expect(r).toMatchObject({ income: 280_000, expenses: 200_000 })
    expect(r.savings).toBe(200_000 - 5_000 - 130_000 - 40_000 + 8_000)
    expect(r.investment).toBe(40_000)
    expect(r.free).toBe(80_000 - 195_000 + 130_000 - 8_000)
    expectIdentity(r)
  })

  it('nómina en la corriente: lo mismo que la regla de solo traspasos (ADR-0039)', () => {
    const r = totalsOf(
      '2026-11',
      [
        tx('income', 200_000, 'cc'),
        tx('expense', 120_000, 'cc'),
        tx('transfer', 50_000, 'cc', 'hucha'),
        tx('transfer', 10_000, 'hucha', 'cc'),
        tx('transfer', 30_000, 'cc', 'broker'),
      ],
      kinds,
    )
    expect(r.savings).toBe(40_000)
    expect(r.investment).toBe(30_000)
    expect(r.free).toBe(200_000 - 120_000 - 40_000 - 30_000)
    expectIdentity(r)
  })

  it('traspasos entre los tres grupos; dentro del mismo grupo no cuentan', () => {
    const r = totalsOf(
      '2026-11',
      [
        tx('transfer', 10_000, 'cc', 'hucha'),
        tx('transfer', 4_000, 'hucha', 'broker'),
        tx('transfer', 1_000, 'broker', 'cash'),
        tx('transfer', 7_000, 'hucha', 'hucha2'),
        tx('transfer', 3_000, 'cc', 'cash'),
      ],
      kinds,
    )
    expect(r).toMatchObject({ income: 0, expenses: 0 })
    expect(r.savings).toBe(10_000 - 4_000)
    expect(r.investment).toBe(4_000 - 1_000)
    expect(r.free).toBe(-10_000 + 1_000)
    expectIdentity(r)
  })

  it('un dividendo en la cuenta de inversión es ingreso e inversión; sin tipo conocido, día a día', () => {
    const r = totalsOf(
      '2026-11',
      [
        tx('income', 1_500, 'broker'),
        tx('expense', 200, 'broker'),
        tx('expense', 900, 'desconocida'),
      ],
      kinds,
    )
    expect(r.investment).toBe(1_300)
    expect(r.free).toBe(-900)
    expectIdentity(r)
  })

  it('ignora archivados y otros meses', () => {
    const archived = {
      ...tx('income', 9_999, 'hucha'),
      archivedAt: '2026-11-20T00:00:00Z',
    } as Transaction
    const otherMonth = { ...tx('income', 5_000, 'hucha'), date: '2026-10-31' } as Transaction
    const r = totalsOf('2026-11', [archived, otherMonth, tx('income', 100, 'hucha')], kinds)
    expect(r).toMatchObject({ income: 100, savings: 100, free: 0, investment: 0 })
  })
})
