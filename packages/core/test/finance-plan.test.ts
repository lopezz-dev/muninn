import { describe, expect, it } from 'vitest'
import {
  createMemoryStore,
  createMuninn,
  financePrefs,
  NotFoundError,
  salaryMonth,
  ValidationError,
} from '../src'

const clock = new Date('2026-11-20T10:00:00Z')

async function setup() {
  const store = createMemoryStore(undefined, { now: () => clock.toISOString() })
  const app = createMuninn(store, { now: () => clock, timeZone: 'UTC', locale: () => 'es' })
  const f = app.finance
  const account = await f.accounts.create({ name: 'Corriente', kind: 'checking' })
  const cats = await f.categories.list()
  const cat = (key: string) => {
    const c = cats.find((x) => x.key === key)
    if (!c) throw new Error(key)
    return c.id
  }
  const add = (
    kind: 'income' | 'expense',
    euros: number,
    date: string,
    categoryId?: string,
    extra: { refundOf?: string; concept?: string } = {},
  ) =>
    f.transactions.create({
      kind,
      amount: euros * 100,
      date,
      accountId: account.id,
      categoryId,
      ...extra,
    })
  return { store, app, f, account, cat, add }
}

/** El ejemplo del ADR-0091. */
async function example() {
  const ctx = await setup()
  const { f, cat, add } = ctx
  const gifts = await f.categories.create({ name: 'Regalos', kind: 'expense' })
  const { groups } = await f.plan.applyTemplate('goals')
  await f.categories.update(gifts.id, { groupId: groups[2]?.id })
  await add('income', 2000, '2026-11-02', cat('salary'))
  await add('expense', 500, '2026-11-03', cat('housing'))
  const dinner = await add('expense', 60, '2026-11-05', cat('restaurants'), {
    concept: 'Cena japonesa',
  })
  await add('income', 30, '2026-11-06', undefined, { refundOf: dinner.id })
  await add('expense', 210, '2026-11-08', cat('leisure'))
  const gift = await add('expense', 400, '2026-11-10', gifts.id, { concept: 'Regalo de grupo' })
  await add('income', 420, '2026-11-12', undefined, { refundOf: gift.id })
  await add('expense', 160, '2026-11-15', gifts.id)
  return { ...ctx, dinner, gift, gifts }
}

describe('reparto de la nómina (ADR-0091)', () => {
  it('el ejemplo del ADR: grupos, te quedas y otros ingresos, y cuadra con las cuentas', async () => {
    const { f } = await example()
    const r = await f.report.month('2026-11')
    expect(r.plan).toMatchObject({
      base: 200_000,
      baseMonth: '2026-11',
      estimated: false,
      hasPlan: true,
      cost: 90_000,
      otherIncome: 2_000,
      keep: { amount: 110_000, target: 50, targetAmount: 100_000, left: 10_000 },
    })
    expect(r.plan.groups.map((g) => [g.name, g.amount, g.share, g.target, g.left])).toEqual([
      ['Gastos fijos', 50_000, 0.25, 30, 10_000],
      ['Ocio', 24_000, 0.12, 10, -4_000],
      ['Formación y regalos', 16_000, 0.08, 10, 4_000],
    ])
    expect(r.savingsRate).toBeCloseTo(0.55)
    expect(r.savingsRate).toBe(r.plan.keep?.share)
    // El movimiento de las cuentas no cambia (ADR-0089).
    expect(r).toMatchObject({ income: 245_000, expenses: 133_000 })
    expect(r.income - r.expenses).toBe((r.plan.keep?.amount ?? 0) + r.plan.otherIncome)
    // Por categoría, coste neto sobre la nómina.
    expect(r.byCategory.find((c) => c.name === 'Restaurantes')).toMatchObject({
      amount: 3_000,
      share: 0.015,
    })
  })

  it('la devolución cuenta en el mes del gasto, aunque llegue después', async () => {
    const { f, cat, add } = await setup()
    await add('income', 2000, '2026-10-01', cat('salary'))
    await add('income', 2000, '2026-11-01', cat('salary'))
    const dinner = await add('expense', 100, '2026-10-30', cat('leisure'))
    await add('income', 40, '2026-11-03', undefined, { refundOf: dinner.id })
    expect((await f.report.month('2026-10')).plan.cost).toBe(6_000)
    const nov = await f.report.month('2026-11')
    expect(nov.plan).toMatchObject({ cost: 0, otherIncome: 0 })
    expect(nov.income).toBe(204_000)
    // También cuando el gasto queda fuera del histórico pedido.
    const old = await add('expense', 50, '2025-01-10', cat('leisure'))
    await add('income', 50, '2026-11-04', undefined, { refundOf: old.id })
    expect((await f.report.month('2026-11')).plan.otherIncome).toBe(0)
  })

  it('archivar el gasto o cambiarlo de tipo deja la devolución sin efecto; restaurarlo la recupera', async () => {
    const { f, dinner } = await example()
    await f.transactions.archive(dinner.id)
    expect((await f.report.month('2026-11')).plan.otherIncome).toBe(5_000)
    await f.transactions.restore(dinner.id)
    expect((await f.report.month('2026-11')).plan.otherIncome).toBe(2_000)
    await f.transactions.update(dinner.id, { kind: 'income' })
    expect((await f.report.month('2026-11')).plan.otherIncome).toBe(2_000 + 3_000 + 6_000)
  })

  it('la nómina desde el día de corte cuenta para el mes siguiente; se cambia y se desactiva', async () => {
    expect(salaryMonth('2026-11-24', 25)).toBe('2026-11')
    expect(salaryMonth('2026-12-25', 25)).toBe('2027-01')
    expect(salaryMonth('2026-12-31', null)).toBe('2026-12')
    expect(financePrefs({ finance: { salaryCutoffDay: 99 } }).salaryCutoffDay).toBe(25)

    const { app, f, cat, add } = await setup()
    await add('income', 1900, '2026-09-30', cat('salary'))
    await add('income', 2000, '2026-10-30', cat('salary'))
    expect((await f.report.month('2026-10')).plan.base).toBe(190_000)
    expect((await f.report.month('2026-11')).plan).toMatchObject({
      base: 200_000,
      estimated: false,
    })
    // La del primer mes del histórico puede ser de finales del anterior.
    expect((await f.report.month('2026-11', { months: 2 })).history[0]?.savingsRate).toBe(1)
    await app.settings.update({ preferences: { finance: { salaryCutoffDay: null } } })
    expect((await f.report.month('2026-10')).plan.base).toBe(200_000)
    expect((await f.report.month('2026-11')).plan).toMatchObject({
      base: 200_000,
      baseMonth: '2026-10',
      estimated: true,
    })
  })

  it('sin nómina este mes usa la última conocida, aunque sea antigua; sin ninguna, no hay porcentajes', async () => {
    const { f, cat, add } = await setup()
    await add('expense', 100, '2026-11-03', cat('leisure'))
    const none = await f.report.month('2026-11')
    expect(none.savingsRate).toBeNull()
    expect(none.plan).toMatchObject({ base: null, estimated: false, keep: null, cost: 10_000 })
    expect(none.plan.groups[0]).toMatchObject({ groupId: null, amount: 10_000, share: null })
    expect(none.byCategory[0]?.share).toBeNull()
    await add('income', 1000, '2025-02-01', cat('salary'))
    expect((await f.report.month('2026-11')).plan).toMatchObject({
      base: 100_000,
      baseMonth: '2025-02',
      estimated: true,
      keep: { amount: 90_000, target: null, left: null },
    })
  })

  it('papel de las categorías de ingreso: base, otros y por revisar', async () => {
    const { f, cat, add } = await setup()
    await f.categories.update(cat('invoices'), { incomeRole: 'base' })
    const bizum = await f.categories.create({
      name: 'Bizum',
      kind: 'income',
      incomeRole: 'review',
    })
    await add('income', 1000, '2026-11-02', cat('invoices'))
    const dinner = await add('expense', 60, '2026-11-05', cat('restaurants'))
    const b = await add('income', 17, '2026-11-08', bizum.id)
    let plan = (await f.report.month('2026-11')).plan
    expect(plan).toMatchObject({ base: 100_000, otherIncome: 0, review: { amount: 1_700 } })
    expect(plan.review.items.map((t) => t.id)).toEqual([b.id])
    await f.transactions.update(b.id, { refundOf: dinner.id })
    plan = (await f.report.month('2026-11')).plan
    expect(plan).toMatchObject({ cost: 4_300, review: { amount: 0, items: [] } })

    await expect(f.categories.update(cat('leisure'), { incomeRole: 'base' })).rejects.toThrow(
      ValidationError,
    )
    await expect(
      f.categories.create({ name: 'x', kind: 'expense', incomeRole: 'other' }),
    ).rejects.toThrow(ValidationError)
  })
})

describe('devoluciones', () => {
  it('solo un ingreso devuelve, y solo un gasto sin archivar', async () => {
    const { f, add } = await setup()
    const expense = await add('expense', 60, '2026-11-05')
    const income = await add('income', 30, '2026-11-06')
    await expect(
      add('expense', 5, '2026-11-06', undefined, { refundOf: expense.id }),
    ).rejects.toThrow(ValidationError)
    await expect(f.transactions.update(income.id, { refundOf: income.id })).rejects.toThrow(
      ValidationError,
    )
    await expect(
      f.transactions.update(income.id, { refundOf: crypto.randomUUID() }),
    ).rejects.toThrow(NotFoundError)
    await f.transactions.update(income.id, { refundOf: expense.id })
    expect((await f.transactions.list({ refundOf: expense.id })).map((t) => t.id)).toEqual([
      income.id,
    ])
    // Con el gasto archivado, la devolución se puede seguir editando.
    await f.transactions.archive(expense.id)
    expect((await f.transactions.update(income.id, { note: 'n' })).refundOf).toBe(expense.id)
    // Y si deja de ser un ingreso, se desenlaza.
    expect((await f.transactions.update(income.id, { kind: 'expense' })).refundOf).toBeNull()
  })

  it('sugiere por concepto, importe y fecha, y solo lo que queda por devolver', async () => {
    const { f, add } = await setup()
    const dinner = await add('expense', 34, '2026-11-05', undefined, { concept: 'Cena japonesa' })
    const near = await add('expense', 22, '2026-11-07', undefined, { concept: 'Gasolina' })
    const small = await add('expense', 5, '2026-11-08', undefined, { concept: 'Café' })
    await add('expense', 90, '2026-06-01', undefined, { concept: 'Cena de junio' })
    const paid = await add('expense', 20, '2026-11-06', undefined, { concept: 'Cena rápida' })
    await add('income', 20, '2026-11-07', undefined, { refundOf: paid.id })
    const income = { amount: 1_700, date: '2026-11-08', concept: 'Bizum de Laura: cena' }
    const s = await f.transactions.suggestRefunds(income)
    expect(s.map((x) => x.expense.id)).toEqual([dinner.id, near.id, small.id])
    expect(s[0]?.remaining).toBe(3_400)
    // Una ya enlazada no se descuenta a sí misma al volver a mirarla.
    const b = await add('income', 17, '2026-11-08', undefined, { refundOf: dinner.id })
    expect((await f.transactions.suggestRefunds(income))[0]?.remaining).toBe(1_700)
    expect((await f.transactions.suggestRefunds({ ...income, id: b.id }))[0]?.remaining).toBe(3_400)
  })
})

describe('guardar el plan', () => {
  it('plantillas: coloca las de serie, archiva los grupos anteriores y se deshace con el mismo id', async () => {
    const { f, cat, store } = await setup()
    const own = await f.categories.create({ name: 'Cursos', kind: 'expense' })
    const first = await f.plan.applyTemplate('goals')
    expect(first.previous).toEqual({ groups: [] })
    expect(first.groups.map((g) => [g.name, g.targetPct, g.categoryIds.length])).toEqual([
      ['Gastos fijos', 30, 5],
      ['Ocio', 10, 2],
      ['Formación y regalos', 10, 0],
    ])
    expect(first.groups.flatMap((g) => g.categoryIds)).not.toContain(own.id)

    const second = await f.plan.applyTemplate('fifty_thirty_twenty')
    expect(second.groups.map((g) => [g.name, g.targetPct])).toEqual([
      ['Necesidades', 50],
      ['Deseos', 30],
    ])
    expect(await store.financeGroups.list({ includeArchived: true })).toHaveLength(5)

    const undone = await f.plan.save(second.previous)
    expect(undone.groups.map((g) => g.id)).toEqual(first.groups.map((g) => g.id))
    expect(undone.groups[1]?.categoryIds).toEqual(first.groups[1]?.categoryIds)
    expect(undone.groups[1]?.categoryIds).toContain(cat('leisure'))

    await f.plan.applyTemplate('scratch')
    expect(await f.plan.get()).toEqual([])
    expect((await f.report.month('2026-11')).plan.hasPlan).toBe(false)
  })

  it('rechaza más del 100 %, categorías repetidas o de ingresos y grupos que no existen', async () => {
    const { f, cat } = await setup()
    const g = (targetPct: number, categoryIds: string[] = [], id?: string) => ({
      id,
      name: 'G',
      targetPct,
      categoryIds,
    })
    await expect(f.plan.save({ groups: [g(60), g(41)] })).rejects.toThrow('101')
    await expect(
      f.plan.save({ groups: [g(1, [cat('leisure')]), g(1, [cat('leisure')])] }),
    ).rejects.toThrow('dos grupos')
    await expect(f.plan.save({ groups: [g(1, [cat('salary')])] })).rejects.toThrow('ingresos')
    await expect(f.plan.save({ groups: [g(1, [], crypto.randomUUID())] })).rejects.toThrow(
      NotFoundError,
    )
    expect(await f.plan.get()).toEqual([])
  })

  it('guardar lo mismo no escribe nada', async () => {
    const { f, app } = await setup()
    const { groups } = await f.plan.applyTemplate('goals')
    const before = (await app.recentActivity({ limit: 200 })).length
    const again = await f.plan.save({
      groups: groups.map(({ id, name, targetPct, categoryIds }) => ({
        id,
        name,
        targetPct,
        categoryIds,
      })),
    })
    expect(again.groups).toEqual(groups)
    expect((await app.recentActivity({ limit: 200 })).length).toBe(before)
  })
})

describe('sugerencias de devolución', () => {
  it('entre dos gastos igual de cercanos, propone antes el ya pagado', async () => {
    const app = createMuninn(createMemoryStore())
    const account = await app.finance.accounts.create({ name: 'Corriente', kind: 'checking' })
    const spend = (concept: string, date: string) =>
      app.finance.transactions.create({
        kind: 'expense',
        amount: 3000,
        date,
        accountId: account.id,
        concept,
      })
    await spend('Cena de empresa', '2026-11-11')
    const before = await spend('Cena japonesa', '2026-11-05')
    const [first] = await app.finance.transactions.suggestRefunds({
      amount: 1700,
      date: '2026-11-08',
      concept: 'Bizum cena',
    })
    expect(first?.expense.id).toBe(before.id)
  })
})
