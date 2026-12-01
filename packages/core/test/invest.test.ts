import { describe, expect, it } from 'vitest'
import {
  createMemoryStore,
  createMuninn,
  exposureSplit,
  type FxRate,
  fxShock,
  positionValue,
  ValidationError,
} from '../src'

const RATES: FxRate[] = [
  { currency: 'USD', date: '2026-11-02', rate: 1_140_000, source: 'ecb' },
  { currency: 'USD', date: '2026-11-06', rate: 1_140_000, source: 'ecb' },
  { currency: 'USD', date: '2026-11-10', rate: 1_121_400, source: 'ecb' },
]

const NOW = '2026-11-10T18:00:00Z'

const core = (actor: 'user' | 'mcp' = 'user') => {
  const store = createMemoryStore(undefined, { fxRates: RATES, now: () => NOW })
  const opts = { now: () => new Date(NOW), timeZone: 'UTC' }
  return {
    m: createMuninn(store, { ...opts, actor }),
    store,
    as: (a: 'mcp') => createMuninn(store, { ...opts, actor: a }),
  }
}

/** Participaciones, euros o precios en millonésimas. */
const u = (n: number) => Math.round(n * 1_000_000)

async function setup() {
  const { m, as, store } = core()
  const ibkr = await m.finance.accounts.create({
    name: 'IBKR',
    kind: 'investment',
    initialBalance: 150_000,
  })
  const sxr8 = await m.invest.instruments.create({
    symbol: 'sxr8',
    name: 'iShares Core S&P 500',
    assetClass: 'etf',
    currency: 'EUR',
    exposure: { USD: 10_000 },
  })
  return { m, as, store, ibkr, sxr8 }
}

describe('positionValue y exposición', () => {
  it('cantidad × precio en millonésimas → centésimas, con un redondeo', () => {
    expect(positionValue(u(2.5), u(600))).toBe(150_000)
    // 1,2345 × 567,12 = 700,1096… → 700,11
    expect(positionValue(1_234_500, 567_120_000)).toBe(70_011)
  })

  it('exposureSplit reparte al céntimo y lo que falta va a la divisa de cotización', () => {
    const parts = exposureSplit(10_001, { USD: 6300, JPY: 600 }, 'EUR')
    expect(parts.reduce((s, [, v]) => s + v, 0)).toBe(10_001)
    expect(Object.fromEntries(parts)).toEqual({ USD: 6301, JPY: 600, EUR: 3100 })
    expect(exposureSplit(500, {}, 'EUR')).toEqual([['EUR', 500]])
  })
})

describe('m.invest: operaciones', () => {
  it('solo en cuentas de inversión, sin vender lo que no tienes', async () => {
    const { m, ibkr, sxr8 } = await setup()
    expect(sxr8.symbol).toBe('SXR8')
    expect(sxr8.exposureDate).toBe('2026-11-10')
    const checking = await m.finance.accounts.create({ name: 'Corriente', kind: 'checking' })
    await expect(
      m.invest.trades.create({
        accountId: checking.id,
        instrumentId: sxr8.id,
        kind: 'buy',
        date: '2026-11-03',
        quantity: u(1),
        amount: 50_000,
      }),
    ).rejects.toBeInstanceOf(ValidationError)

    const opening = await m.invest.trades.create({
      accountId: ibkr.id,
      instrumentId: sxr8.id,
      kind: 'opening',
      date: '2026-11-02',
      quantity: u(2),
      amount: 100_000,
    })
    const sale = {
      accountId: ibkr.id,
      instrumentId: sxr8.id,
      kind: 'sell' as const,
      quantity: u(2),
      amount: 120_000,
    }
    // Antes de tenerlas, no.
    await expect(m.invest.trades.create({ ...sale, date: '2026-11-01' })).rejects.toThrow(
      /vender más/,
    )
    await expect(
      m.invest.trades.create({ ...sale, quantity: u(3), date: '2026-11-05' }),
    ).rejects.toThrow(/vender más/)
    await m.invest.trades.create({ ...sale, date: '2026-11-05' })
    // Archivar la posición inicial dejaría la venta en el aire.
    await expect(m.invest.trades.archive(opening.id)).rejects.toThrow(/vender más/)
    // Y la cuenta ya no puede dejar de ser de inversión.
    await expect(m.finance.accounts.update(ibkr.id, { kind: 'savings' })).rejects.toThrow(
      /cambiar de tipo/,
    )
  })

  it('archivar y restaurar dejan actividad; una posición inicial no lleva comisión', async () => {
    const { m, store, ibkr, sxr8 } = await setup()
    const t = await m.invest.trades.create({
      accountId: ibkr.id,
      instrumentId: sxr8.id,
      kind: 'buy',
      date: '2026-11-03',
      quantity: u(1),
      amount: 50_000,
      fee: 300,
    })
    await m.invest.trades.archive(t.id)
    await m.invest.trades.restore(t.id)
    await expect(m.invest.trades.update(t.id, { kind: 'opening' })).rejects.toThrow(/comisión/)
    const acts = await store.activity.list({ entityId: t.id })
    expect(acts.map((a) => a.action)).toEqual(
      expect.arrayContaining(['created', 'archived', 'restored']),
    )
  })

  it('en otra divisa: el tipo del BCE de ese día (o el anterior) si no se da', async () => {
    const { m, ibkr } = await setup()
    const aapl = await m.invest.instruments.create({
      symbol: 'AAPL',
      name: 'Apple',
      assetClass: 'stock',
      currency: 'USD',
    })
    const t = await m.invest.trades.create({
      accountId: ibkr.id,
      instrumentId: aapl.id,
      kind: 'buy',
      // Sábado → el del viernes.
      date: '2026-11-07',
      quantity: u(1),
      amount: 11_400,
    })
    expect(t.fxRate).toBe(1_140_000)
    await expect(
      m.invest.trades.create({
        accountId: ibkr.id,
        instrumentId: aapl.id,
        kind: 'buy',
        date: '2026-10-01',
        quantity: u(1),
        amount: 100,
      }),
    ).rejects.toThrow(/tipo de cambio/)
  })
})

describe('m.invest.portfolio', () => {
  it('coste medio con venta parcial, efectivo, valor y ganancia', async () => {
    const { m, ibkr, sxr8 } = await setup()
    const base = { accountId: ibkr.id, instrumentId: sxr8.id }
    await m.invest.trades.create({
      ...base,
      kind: 'opening',
      date: '2026-11-02',
      quantity: u(2),
      amount: 100_000,
    })
    await m.invest.trades.create({
      ...base,
      kind: 'buy',
      date: '2026-11-03',
      quantity: u(0.5),
      amount: 30_000,
      fee: 300,
    })
    await m.invest.prices.set([
      { instrumentId: sxr8.id, date: '2026-11-09', price: u(590) },
      { instrumentId: sxr8.id, date: '2026-11-10', price: u(600) },
    ])

    let p = await m.invest.portfolio()
    const [pos] = p.positions
    expect(pos).toMatchObject({
      symbol: 'SXR8',
      quantity: u(2.5),
      cost: 130_300,
      costEur: 130_300,
      value: 150_000,
    })
    expect(pos?.averagePrice).toBe(u(521.2))
    expect(pos?.unrealized).toBe(19_700)
    expect(pos?.dayChange).toBe(2_500)
    expect(pos?.priced).toBe(true)
    expect(p.accounts[0]).toMatchObject({
      contributed: 150_000,
      cash: 19_700,
      value: 169_700,
      gain: 19_700,
    })

    // Vender 1 de 2,5: se lleva 1/2,5 del coste.
    await m.invest.trades.create({
      ...base,
      kind: 'sell',
      date: '2026-11-10',
      quantity: u(1),
      amount: 60_000,
      fee: 100,
    })
    p = await m.invest.portfolio()
    expect(p.positions[0]).toMatchObject({ quantity: u(1.5), cost: 78_180, value: 90_000 })
    expect(p.accounts[0]).toMatchObject({ cash: 79_600, value: 169_600 })
    expect(p.byExposure).toEqual([{ key: 'USD', valueEur: 90_000, weight: 1 }])
    expect(fxShock(p, 'USD', 0.05)).toBe(-4_500)

    // La cartera de un día anterior no ve lo que vino después.
    const before = await m.invest.portfolio({ date: '2026-11-02' })
    expect(before.positions[0]?.quantity).toBe(u(2))
    expect(before.positions[0]?.priced).toBe(false)
  })

  it('una posición en dólares se valora con el último tipo', async () => {
    const { m, ibkr } = await setup()
    const aapl = await m.invest.instruments.create({
      symbol: 'AAPL',
      name: 'Apple',
      assetClass: 'stock',
      currency: 'USD',
    })
    await m.invest.trades.create({
      accountId: ibkr.id,
      instrumentId: aapl.id,
      kind: 'buy',
      date: '2026-11-06',
      quantity: u(1),
      amount: 11_400,
    })
    await m.invest.prices.set([{ instrumentId: aapl.id, date: '2026-11-10', price: u(120) }])
    const p = await m.invest.portfolio()
    expect(p.positions[0]).toMatchObject({
      costEur: 10_000,
      value: 12_000,
      valueEur: 10_701,
      fxDate: '2026-11-10',
    })
    expect(p.byCurrency).toEqual([{ key: 'USD', valueEur: 10_701, weight: 1 }])
  })

  it('accounts.list: una cuenta con operaciones vale su cartera; sin ellas, su saldo', async () => {
    const { m, ibkr, sxr8 } = await setup()
    const empty = await m.finance.accounts.create({
      name: 'Otra',
      kind: 'investment',
      initialBalance: 1_000,
    })
    let list = await m.finance.accounts.list()
    expect(list.find((a) => a.id === ibkr.id)).toMatchObject({ balance: 150_000, value: 150_000 })
    await m.invest.trades.create({
      accountId: ibkr.id,
      instrumentId: sxr8.id,
      kind: 'opening',
      date: '2026-11-02',
      quantity: u(2),
      amount: 100_000,
    })
    await m.invest.prices.set([{ instrumentId: sxr8.id, date: '2026-11-10', price: u(700) }])
    list = await m.finance.accounts.list()
    expect(list.find((a) => a.id === ibkr.id)).toMatchObject({
      balance: 150_000,
      value: 190_000,
      investment: { contributed: 150_000, cash: 50_000, positionsValue: 140_000, gain: 40_000 },
    })
    expect(list.find((a) => a.id === empty.id)).toMatchObject({ balance: 1_000, value: 1_000 })
    expect(list.find((a) => a.id === empty.id)?.investment).toBeUndefined()
  })
})

describe('m.invest.fxEffect y precios', () => {
  it('con el precio quieto, lo que se mueve es del dólar', async () => {
    const { m, ibkr, sxr8 } = await setup()
    await m.invest.trades.create({
      accountId: ibkr.id,
      instrumentId: sxr8.id,
      kind: 'opening',
      date: '2026-11-02',
      quantity: u(1),
      amount: 60_000,
    })
    // Un fondo en euros con todo dentro en dólares: si el dólar sube, el precio en euros sube con él.
    await m.invest.prices.set([
      { instrumentId: sxr8.id, date: '2026-11-02', price: u(600) },
      { instrumentId: sxr8.id, date: '2026-11-10', price: u(609.79) },
    ])
    const e = await m.invest.fxEffect({ from: '2026-11-02', to: '2026-11-10' })
    expect(e.valueFrom).toBe(60_000)
    expect(e.valueTo).toBe(60_979)
    // 60.979 × (1 − 1,1214 / 1,14) ≈ 995
    expect(e.fxEffect).toBe(995)
    expect(e.marketEffect).toBe(60_979 - 60_000 - 995)
    expect(e.byCurrency[0]?.change).toBeCloseTo(1.14 / 1.1214 - 1, 6)
  })

  it('las divisas sin tipo del BCE salen en `missing`, con lo que pesan, y no cuentan en el efecto', async () => {
    const { m, ibkr, sxr8 } = await setup()
    const emim = await m.invest.instruments.create({
      symbol: 'EMIM',
      name: 'iShares Core MSCI EM IMI',
      assetClass: 'etf',
      currency: 'EUR',
      exposure: { USD: 5000, TWD: 3000, SAR: 1000 },
    })
    for (const instrumentId of [sxr8.id, emim.id]) {
      await m.invest.trades.create({
        accountId: ibkr.id,
        instrumentId,
        kind: 'opening',
        date: '2026-11-02',
        quantity: u(1),
        amount: 10_000,
      })
    }
    const e = await m.invest.fxEffect({ from: '2026-11-02', to: '2026-11-10' })
    // EMIM vale su coste (sin precio): 30 € de TWD y 10 € de SAR, de más a menos; el euro nunca falta.
    expect(e.missing).toEqual([
      { currency: 'TWD', exposureEur: 3_000 },
      { currency: 'SAR', exposureEur: 1_000 },
    ])
    expect(e.byCurrency.find((c) => c.currency === 'TWD')).toMatchObject({
      change: null,
      effect: 0,
    })

    // Sin divisas raras, la lista va vacía.
    const one = await m.invest.fxEffect({
      from: '2026-11-02',
      to: '2026-11-10',
      accountId: ibkr.id,
    })
    expect(one.missing).toHaveLength(2)
    await m.invest.trades.archive(
      (await m.invest.trades.list({ instrumentId: emim.id }))[0]?.id as string,
    )
    expect((await m.invest.fxEffect({ from: '2026-11-02', to: '2026-11-10' })).missing).toEqual([])
  })

  it('los precios que escribe Claude salen como `mcp`; uno del mismo día sustituye al anterior', async () => {
    const { as, sxr8 } = await setup()
    const mcp = as('mcp')
    await mcp.invest.prices.set([{ instrumentId: sxr8.id, date: '2026-11-10', price: u(600) }])
    const [p] = await mcp.invest.prices.set([
      { instrumentId: sxr8.id, date: '2026-11-10', price: u(601) },
    ])
    expect(p).toMatchObject({ source: 'mcp', price: u(601) })
    expect(
      await mcp.invest.prices.list({ instrumentId: sxr8.id, from: '2026-11-01', to: '2026-11-30' }),
    ).toHaveLength(1)
  })

  it('upsert de instrumento por externalId o por símbolo y divisa', async () => {
    const { m, sxr8 } = await setup()
    const again = await m.invest.instruments.upsert({
      symbol: 'SXR8',
      name: 'iShares Core S&P 500 (Acc)',
      assetClass: 'etf',
      currency: 'EUR',
    })
    expect(again).toMatchObject({
      created: false,
      instrument: { id: sxr8.id, name: 'iShares Core S&P 500 (Acc)' },
    })
    const other = await m.invest.instruments.upsert({
      symbol: 'VWCE',
      name: 'Vanguard FTSE All-World',
      assetClass: 'etf',
      currency: 'EUR',
      externalId: '1',
    })
    expect(other.created).toBe(true)
  })
})

describe('m.invest.history', () => {
  /** Cada punto tiene que dar lo mismo que la cartera de ese día. */
  async function matchesPortfolio(
    m: Awaited<ReturnType<typeof setup>>['m'],
    opts: { accountId?: string; from?: string; to?: string },
  ) {
    const h = await m.invest.history(opts)
    for (const pt of h.points) {
      const p = await m.invest.portfolio({ accountId: opts.accountId, date: pt.date })
      expect(pt, pt.date).toMatchObject({
        value: p.totals.value,
        contributed: p.totals.contributed,
        positionsValue: p.totals.positionsValue,
        cash: p.totals.cash,
        costEur: p.totals.costEur,
        gain: p.totals.gain,
      })
    }
    return h
  }

  it('sin operaciones, vacía; `from` posterior a `to`, error', async () => {
    const { m } = await setup()
    expect((await m.invest.history({ from: '2026-11-01' })).points).toEqual([])
    await expect(m.invest.history({ from: '2026-11-10', to: '2026-11-01' })).rejects.toBeInstanceOf(
      ValidationError,
    )
  })

  it('días sin precio: el coste hasta el primer cierre, y los fines de semana repiten el último', async () => {
    const { m, ibkr, sxr8 } = await setup()
    await m.invest.trades.create({
      accountId: ibkr.id,
      instrumentId: sxr8.id,
      kind: 'opening',
      date: '2026-10-27',
      quantity: u(2),
      amount: 100_000,
    })
    // Un solo cierre, como los datos reales del 30-11.
    await m.invest.prices.set([{ instrumentId: sxr8.id, date: '2026-11-06', price: u(560) }])
    // Empieza en la primera operación aunque se pida antes, y llega a hoy.
    const h = await matchesPortfolio(m, { from: '2026-10-01' })
    expect(h.from).toBe('2026-10-27')
    expect(h.to).toBe('2026-11-10')
    expect(h.points).toHaveLength(15)
    const at = (d: string) => h.points.find((p) => p.date === d)
    expect(at('2026-10-27')).toMatchObject({ positionsValue: 100_000, priced: false, gain: 0 })
    expect(at('2026-11-05')).toMatchObject({ positionsValue: 100_000, priced: false })
    expect(at('2026-11-06')).toMatchObject({ positionsValue: 112_000, priced: true, gain: 12_000 })
    // Sábado y domingo: el cierre del viernes.
    expect(at('2026-11-08')).toMatchObject({ positionsValue: 112_000, priced: true })
    expect(at('2026-11-10')?.value).toBe(150_000 - 100_000 + 112_000)
  })

  it('festivos sin tipo: el último anterior; sin ninguno, el coste', async () => {
    const { m, ibkr } = await setup()
    const aapl = await m.invest.instruments.create({
      symbol: 'AAPL',
      name: 'Apple',
      assetClass: 'stock',
      currency: 'USD',
    })
    await m.invest.trades.create({
      accountId: ibkr.id,
      instrumentId: aapl.id,
      kind: 'buy',
      date: '2026-11-01',
      quantity: u(1),
      amount: 11_400,
      fxRate: 1_140_000,
    })
    await m.invest.prices.set([
      { instrumentId: aapl.id, date: '2026-11-01', price: u(114) },
      { instrumentId: aapl.id, date: '2026-11-08', price: u(120) },
    ])
    const h = await matchesPortfolio(m, { from: '2026-11-01', to: '2026-11-10' })
    const at = (d: string) => h.points.find((p) => p.date === d)
    // El 01-11 no hay ningún tipo guardado (el primero es del 02-11): vale su coste.
    expect(at('2026-11-01')).toMatchObject({ positionsValue: 10_000, priced: false })
    expect(at('2026-11-02')).toMatchObject({ positionsValue: 10_000, priced: true })
    // Del 07 al 09 no hay tipo: el del 06 (1,14).
    expect(at('2026-11-08')?.positionsValue).toBe(10_526)
    expect(at('2026-11-10')?.positionsValue).toBe(10_701)
  })

  it('compras y aportaciones a mitad del periodo', async () => {
    const { m, ibkr, sxr8 } = await setup()
    const checking = await m.finance.accounts.create({
      name: 'Corriente',
      kind: 'checking',
      initialBalance: 500_000,
    })
    const base = { accountId: ibkr.id, instrumentId: sxr8.id }
    await m.invest.trades.create({
      ...base,
      kind: 'opening',
      date: '2026-11-02',
      quantity: u(1),
      amount: 50_000,
    })
    await m.finance.transactions.create({
      kind: 'transfer',
      amount: 60_000,
      accountId: checking.id,
      toAccountId: ibkr.id,
      date: '2026-11-05',
      concept: 'Aportación',
    })
    await m.invest.trades.create({
      ...base,
      kind: 'buy',
      date: '2026-11-05',
      quantity: u(1),
      amount: 55_000,
      fee: 200,
    })
    await m.invest.trades.create({
      ...base,
      kind: 'sell',
      date: '2026-11-09',
      quantity: u(0.5),
      amount: 29_000,
      fee: 100,
    })
    await m.invest.prices.set([
      { instrumentId: sxr8.id, date: '2026-11-03', price: u(520) },
      { instrumentId: sxr8.id, date: '2026-11-09', price: u(580) },
    ])
    const h = await matchesPortfolio(m, { from: '2026-11-03' })
    const at = (d: string) => h.points.find((p) => p.date === d)
    expect(at('2026-11-04')?.contributed).toBe(150_000)
    expect(at('2026-11-05')).toMatchObject({ contributed: 210_000, costEur: 105_200 })
    expect(at('2026-11-09')?.cash).toBe(210_000 - 50_000 - 55_200 + 28_900)
  })

  it('dos cuentas: la suma, una sola y la que aún no tiene operaciones vale lo aportado', async () => {
    const { m, ibkr, sxr8 } = await setup()
    const second = await m.finance.accounts.create({
      name: 'IBKR · Segunda',
      kind: 'investment',
      initialBalance: 20_000,
    })
    await m.invest.trades.create({
      accountId: ibkr.id,
      instrumentId: sxr8.id,
      kind: 'opening',
      date: '2026-11-02',
      quantity: u(1),
      amount: 50_000,
    })
    await m.invest.trades.create({
      accountId: second.id,
      instrumentId: sxr8.id,
      kind: 'buy',
      date: '2026-11-06',
      quantity: u(0.25),
      amount: 13_000,
    })
    await m.invest.prices.set([
      { instrumentId: sxr8.id, date: '2026-11-04', price: u(540) },
      { instrumentId: sxr8.id, date: '2026-11-10', price: u(600) },
    ])
    const all = await matchesPortfolio(m, {})
    expect(all.points[0]).toMatchObject({ date: '2026-11-02', contributed: 170_000 })
    expect(all.points.at(-1)?.value).toBe(100_000 + 60_000 + 7_000 + 15_000)
    const one = await matchesPortfolio(m, { accountId: second.id })
    expect(one.from).toBe('2026-11-06')
    expect(one.points.at(-1)).toMatchObject({ contributed: 20_000, value: 22_000 })
    await matchesPortfolio(m, { accountId: ibkr.id, from: '2026-11-03', to: '2026-11-08' })
  })
})
