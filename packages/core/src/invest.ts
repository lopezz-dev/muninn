import type { z } from 'zod'
import { ValidationError } from './errors'
import { divRound, FX_ONE, type Fx, safeNumber, toEuroCents } from './fx'
import {
  type Activity,
  type ActorKind,
  type AssetClass,
  type CreateInstrumentInput,
  type CreateTradeInput,
  createInstrumentInput,
  createTradeInput,
  EXPOSURE_FULL,
  type FinanceAccount,
  type InstrumentQuery,
  type InvestInstrument,
  type InvestPrice,
  type InvestTrade,
  instrumentQuery,
  isoDate,
  type PriceInput,
  type PriceSource,
  setPricesInput,
  type TradeQuery,
  tradeQuery,
  type UpdateInstrumentInput,
  type UpdateTradeInput,
  updateInstrumentInput,
  updateTradeInput,
} from './schemas'
import { NotFoundError, type Store } from './store'

/**
 * Inversiones (ADR-0086): instrumentos, libro de operaciones y precios de cierre, y la cartera **derivada** de todo eso.
 * Unidades: cantidades y precios en millonésimas; importes en centésimas de la divisa del instrumento; lo que sale en
 * euros, en céntimos. Los productos de dos millonésimas van con `BigInt` y se redondea una vez (ADR-0085).
 */

/** `cantidad × precio` (las dos en millonésimas) → centésimas: ÷ 10^10. */
const MILLIONTHS_SQUARED_TO_CENTS = 10_000_000_000n

/** Valor en centésimas de `quantity` participaciones a `price` (las dos en millonésimas). */
export function positionValue(quantity: number, price: number): number {
  return safeNumber(divRound(BigInt(quantity) * BigInt(price), MILLIONTHS_SQUARED_TO_CENTS))
}

/** `part × num ÷ den` con un solo redondeo (el coste que se lleva una venta parcial). */
const share = (part: number, num: number, den: number) =>
  den === 0 ? 0 : safeNumber(divRound(BigInt(part) * BigInt(num), BigInt(den)))

/** Precio medio en millonésimas a partir de un coste en centésimas y una cantidad en millonésimas. */
const unitPrice = (cents: number, quantity: number) =>
  quantity === 0
    ? 0
    : safeNumber(divRound(BigInt(cents) * MILLIONTHS_SQUARED_TO_CENTS, BigInt(quantity)))

const ratio = (a: number, b: number) => (b === 0 ? null : a / b)

/** Orden del libro: por fecha y, en el mismo día, por alta. */
const chronological = (a: InvestTrade, b: InvestTrade) =>
  a.date < b.date
    ? -1
    : a.date > b.date
      ? 1
      : a.createdAt < b.createdAt
        ? -1
        : a.createdAt > b.createdAt
          ? 1
          : 0

/** El efecto de una operación en las participaciones: las ventas restan. */
const signed = (t: Pick<InvestTrade, 'kind' | 'quantity'>) =>
  t.kind === 'sell' ? -t.quantity : t.quantity

export interface Position {
  accountId: string
  instrumentId: string
  symbol: string
  name: string
  assetClass: AssetClass
  /** Divisa de cotización. */
  currency: string
  /** Participaciones, en millonésimas. */
  quantity: number
  /** Coste (con comisiones) en centésimas de la divisa del instrumento. */
  cost: number
  /** El mismo coste en céntimos de euro, con el tipo de cada operación. */
  costEur: number
  /** Precio medio en millonésimas de la divisa del instrumento. */
  averagePrice: number
  /** Último cierre (millonésimas) y su fecha; `null` sin ningún precio: entonces vale su coste. */
  lastPrice: number | null
  priceDate: string | null
  /** El cierre anterior, para el cambio del día. */
  previousPrice: number | null
  /** Valor en la divisa del instrumento y en euros. */
  value: number
  valueEur: number
  /** Fecha del tipo de cambio usado (`null` en euros). */
  fxDate: string | null
  /** Ganancia no realizada en euros y en tanto por uno (`null` sin coste). */
  unrealized: number
  unrealizedPct: number | null
  /** Cambio del último cierre frente al anterior, en euros (0 sin dos precios). */
  dayChange: number
  /** Parte del valor de las posiciones de la selección, de 0 a 1. */
  weight: number
  /** `false` si no hay precio o falta el tipo de cambio: el valor es el coste. */
  priced: boolean
  exposure: Record<string, number>
}

export interface InvestAccountSummary {
  accountId: string
  name: string
  /** Saldo inicial + traspasos (ADR-0037): lo que has metido. */
  contributed: number
  /** Aportado − compras + ventas, en euros. */
  cash: number
  positionsValue: number
  /** Efectivo + posiciones. */
  value: number
  /** Valor − aportado. */
  gain: number
  gainPct: number | null
  /** Tiene operaciones: si no, la cuenta vale su saldo como siempre. */
  hasTrades: boolean
}

export interface PortfolioBreakdown {
  key: string
  valueEur: number
  weight: number
}

export interface Portfolio {
  date: string
  accounts: InvestAccountSummary[]
  positions: Position[]
  totals: {
    contributed: number
    cash: number
    positionsValue: number
    value: number
    gain: number
    gainPct: number | null
    costEur: number
    unrealized: number
    unrealizedPct: number | null
    dayChange: number
  }
  byClass: PortfolioBreakdown[]
  /** Por divisa de cotización. */
  byCurrency: PortfolioBreakdown[]
  /** Por divisa de exposición (lo que llevan dentro los fondos; estimación). Lo que no se reparte, en la de cotización. */
  byExposure: PortfolioBreakdown[]
  /** El precio más antiguo entre los que se usan (para avisar de que puede estar viejo). */
  oldestPriceDate: string | null
}

export interface FxEffect {
  from: string
  to: string
  /** Valor de las posiciones al principio y al final, en euros. */
  valueFrom: number
  valueTo: number
  /** Compras − ventas del periodo, en euros: no son ni mercado ni divisa. */
  netInvested: number
  /** Lo que movió el cambio, por divisa de exposición y en total. */
  byCurrency: { currency: string; exposureEur: number; change: number | null; effect: number }[]
  fxEffect: number
  /** Variación − compras netas − efecto divisa. */
  marketEffect: number
}

export interface InvestContext {
  store: Store
  actor: ActorKind
  nowIso: () => string
  today: () => string
  parse: <S extends z.ZodType>(schema: S, value: unknown) => z.output<S>
  log: (
    entityType: Activity['entityType'],
    entityId: string,
    action: string,
    projectId: string | null,
    payload?: Record<string, unknown>,
  ) => Promise<Activity>
  fx: Fx
}

/** `m.invest`: lo monta `createMuninn`. */
export function createInvest({ store, actor, nowIso, today, parse, log, fx }: InvestContext) {
  const getInstrument = async (id: string) => {
    const i = await store.investInstruments.get(id)
    if (!i) throw new NotFoundError('Instrumento', id)
    return i
  }
  const getTrade = async (id: string) => {
    const t = await store.investTrades.get(id)
    if (!t) throw new NotFoundError('Operación', id)
    return t
  }
  const getAccount = async (id: string) => {
    const a = await store.financeAccounts.get(id)
    if (!a) throw new NotFoundError('Cuenta', id)
    return a
  }

  // ─── Instrumentos ──────────────────────────────────────────────────────────

  async function listInstruments(query: InstrumentQuery = {}) {
    return store.investInstruments.list(parse(instrumentQuery, query))
  }

  const instrumentPayload = (i: InvestInstrument) => ({ symbol: i.symbol, name: i.name })

  async function createInstrument(input: CreateInstrumentInput) {
    const data = parse(createInstrumentInput, input)
    const row = await store.investInstruments.insert({
      symbol: data.symbol.toUpperCase(),
      name: data.name,
      isin: data.isin ?? null,
      assetClass: data.assetClass,
      currency: data.currency,
      exchange: data.exchange ?? null,
      exposure: data.exposure ?? {},
      exposureDate: data.exposureDate ?? (data.exposure ? today() : null),
      externalId: data.externalId ?? null,
      archivedAt: null,
    })
    await log('instrument', row.id, 'created', null, instrumentPayload(row))
    return row
  }

  async function updateInstrument(id: string, input: UpdateInstrumentInput) {
    const patch = parse(updateInstrumentInput, input)
    const before = await getInstrument(id)
    if (patch.currency && patch.currency !== before.currency) {
      const used = await store.investTrades.list({
        instrumentId: id,
        includeArchived: true,
        limit: 1,
      })
      if (used.length > 0) {
        throw new ValidationError('No se puede cambiar la divisa de un instrumento con operaciones')
      }
    }
    const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined))
    if (clean.symbol) clean.symbol = String(clean.symbol).toUpperCase()
    if (patch.exposure && patch.exposureDate === undefined) clean.exposureDate = today()
    const row = await store.investInstruments.update(id, clean)
    await log('instrument', id, 'updated', null, {
      ...instrumentPayload(row),
      fields: Object.keys(clean),
    })
    return row
  }

  /** Crea el instrumento o, si ya hay uno con ese `externalId` (o ese símbolo y divisa), lo actualiza. */
  async function upsertInstrument(input: CreateInstrumentInput) {
    const data = parse(createInstrumentInput, input)
    const all = await store.investInstruments.list({ includeArchived: true })
    const found =
      (data.externalId && all.find((i) => i.externalId === data.externalId)) ||
      all.find((i) => i.symbol === data.symbol.toUpperCase() && i.currency === data.currency)
    if (!found) return { instrument: await createInstrument(input), created: true }
    const patch: UpdateInstrumentInput = { ...input }
    if (found.archivedAt) await store.investInstruments.update(found.id, { archivedAt: null })
    // La divisa no se cambia aquí: si no coincide, es otro instrumento y se habría creado.
    delete patch.currency
    return { instrument: await updateInstrument(found.id, patch), created: false }
  }

  async function archiveInstrument(id: string) {
    const i = await getInstrument(id)
    const row = await store.investInstruments.update(id, { archivedAt: nowIso() })
    await log('instrument', id, 'archived', null, instrumentPayload(i))
    return row
  }

  async function restoreInstrument(id: string) {
    const i = await getInstrument(id)
    const row = await store.investInstruments.update(id, { archivedAt: null })
    await log('instrument', id, 'restored', null, instrumentPayload(i))
    return row
  }

  // ─── Operaciones ───────────────────────────────────────────────────────────

  async function listTrades(query: TradeQuery = {}) {
    return store.investTrades.list(parse(tradeQuery, query))
  }

  /**
   * Comprueba que, con `next` en lugar de la operación `replacing` (o sin ella si `next` es `null`), las participaciones
   * de esa cuenta e instrumento nunca quedan por debajo de cero en ningún día. Así una venta no puede ir antes de su
   * compra, ni archivar una compra deja una venta en el aire.
   */
  async function checkHoldings(
    accountId: string,
    instrumentId: string,
    replacing: string | null,
    next: Pick<InvestTrade, 'kind' | 'quantity' | 'date' | 'createdAt'> | null,
  ) {
    const book = (await store.investTrades.list({ accountId, instrumentId })).filter(
      (t) => t.id !== replacing && !t.archivedAt,
    )
    const list = next ? [...book, { ...next, id: '' } as InvestTrade] : book
    list.sort(chronological)
    let held = 0
    for (const t of list) {
      held += signed(t)
      if (held < 0) {
        throw new ValidationError(
          `No puedes vender más participaciones de las que tienes el ${t.date}`,
        )
      }
    }
  }

  async function checkAccount(account: FinanceAccount, fresh: boolean) {
    if (account.kind !== 'investment') {
      throw new ValidationError(`«${account.name}» no es una cuenta de inversión`)
    }
    if (fresh && account.archivedAt)
      throw new ValidationError(`La cuenta «${account.name}» está archivada`)
  }

  /** El tipo de la operación: el que se dé o, si no cotiza en euros, el del BCE de ese día (o el último anterior). */
  async function tradeRate(instrument: InvestInstrument, date: string, given?: number | null) {
    if (instrument.currency === 'EUR') return null
    if (given) return given
    const r = await fx.rate({ currency: instrument.currency, date })
    if (!r) {
      throw new ValidationError(
        `No hay tipo de cambio de ${instrument.currency} del ${date}: indícalo en la operación`,
      )
    }
    return r.rate
  }

  const tradePayload = (t: InvestTrade, i?: InvestInstrument) => ({
    kind: t.kind,
    date: t.date,
    quantity: t.quantity,
    amount: t.amount,
    ...(i ? { symbol: i.symbol } : {}),
  })

  async function createTrade(input: CreateTradeInput) {
    const data = parse(createTradeInput, input)
    const [account, instrument] = await Promise.all([
      getAccount(data.accountId),
      getInstrument(data.instrumentId),
    ])
    await checkAccount(account, true)
    if (instrument.archivedAt) throw new ValidationError(`«${instrument.symbol}» está archivado`)
    if (data.kind === 'sell') {
      await checkHoldings(account.id, instrument.id, null, {
        kind: data.kind,
        quantity: data.quantity,
        date: data.date,
        createdAt: nowIso(),
      })
    }
    const row = await store.investTrades.insert({
      accountId: data.accountId,
      instrumentId: data.instrumentId,
      kind: data.kind,
      date: data.date,
      quantity: data.quantity,
      amount: data.amount,
      fee: data.fee ?? 0,
      fxRate: await tradeRate(instrument, data.date, data.fxRate),
      note: data.note ?? '',
      externalId: data.externalId ?? null,
      archivedAt: null,
    })
    await log('trade', row.id, 'created', null, tradePayload(row, instrument))
    return row
  }

  async function updateTrade(id: string, input: UpdateTradeInput) {
    const patch = parse(updateTradeInput, input)
    const before = await getTrade(id)
    const next = {
      ...before,
      ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    }
    if (next.kind === 'opening' && next.fee)
      throw new ValidationError('Una posición inicial no lleva comisión')
    const instrument = await getInstrument(before.instrumentId)
    if (!before.archivedAt) await checkHoldings(before.accountId, before.instrumentId, id, next)
    if (
      patch.date &&
      patch.fxRate === undefined &&
      patch.date !== before.date &&
      instrument.currency !== 'EUR'
    ) {
      next.fxRate = await tradeRate(instrument, next.date, null)
    }
    const fields = (
      ['kind', 'date', 'quantity', 'amount', 'fee', 'fxRate', 'note'] as const
    ).filter((k) => next[k] !== before[k])
    if (fields.length === 0) return before
    const row = await store.investTrades.update(
      id,
      Object.fromEntries(fields.map((k) => [k, next[k]])),
    )
    await log('trade', id, 'updated', null, { ...tradePayload(row, instrument), fields })
    return row
  }

  /** Deja de contar para la cartera. «Deshacer» es `restore`. */
  async function archiveTrade(id: string) {
    const t = await getTrade(id)
    if (t.archivedAt) return t
    await checkHoldings(t.accountId, t.instrumentId, id, null)
    const row = await store.investTrades.update(id, { archivedAt: nowIso() })
    await log('trade', id, 'archived', null, tradePayload(t))
    return row
  }

  async function restoreTrade(id: string) {
    const t = await getTrade(id)
    if (!t.archivedAt) return t
    await checkHoldings(t.accountId, t.instrumentId, id, t)
    const row = await store.investTrades.update(id, { archivedAt: null })
    await log('trade', id, 'restored', null, tradePayload(t))
    return row
  }

  // ─── Precios ───────────────────────────────────────────────────────────────

  const defaultSource: PriceSource = actor === 'mcp' || actor === 'assistant' ? 'mcp' : 'manual'

  /** Guarda cierres por lotes; uno del mismo instrumento y día sustituye al anterior. Sin actividad (ADR-0086). */
  async function setPrices(input: PriceInput[]) {
    const rows = parse(setPricesInput, input)
    const ids = [...new Set(rows.map((r) => r.instrumentId))]
    await Promise.all(ids.map(getInstrument))
    return store.investPrices.upsert(rows.map((r) => ({ ...r, source: r.source ?? defaultSource })))
  }

  async function listPrices(query: { instrumentId: string; from: string; to: string }) {
    parse(isoDate, query.from)
    parse(isoDate, query.to)
    await getInstrument(query.instrumentId)
    return store.investPrices.list(query)
  }

  // ─── Cartera ───────────────────────────────────────────────────────────────

  /** Lo aportado de cada cuenta de inversión: saldo inicial + traspasos (el saldo de siempre). */
  async function contributions(accounts: FinanceAccount[]) {
    const nets = new Map((await store.accountTotals()).map((t) => [t.accountId, t.net]))
    return new Map(accounts.map((a) => [a.id, a.initialBalance + (nets.get(a.id) ?? 0)]))
  }

  /** Tipo «por 1 EUR» de cada divisa a una fecha, con su fecha; sin él, `null`. */
  async function ratesAt(currencies: string[], date: string) {
    const out = new Map<string, { rate: number; date: string | null } | null>()
    await Promise.all(
      currencies.map(async (c) => {
        if (c === 'EUR') return out.set(c, { rate: FX_ONE, date: null })
        const r = await fx.rate({ currency: c, date })
        out.set(c, r ? { rate: r.rate, date: r.date } : null)
      }),
    )
    return out
  }

  /**
   * La cartera a una fecha (hoy por defecto): posiciones derivadas de las operaciones hasta ese día, valoradas con el
   * último cierre y el último tipo, y los totales por cuenta, clase y divisa. Con `accountId`, solo esa cuenta.
   */
  async function portfolio(opts: { accountId?: string; date?: string } = {}): Promise<Portfolio> {
    const date = opts.date ? parse(isoDate, opts.date) : today()
    const [allAccounts, instruments, trades] = await Promise.all([
      store.financeAccounts.list({ includeArchived: true, kinds: ['investment'] }),
      store.investInstruments.list({ includeArchived: true }),
      store.investTrades.list({
        to: date,
        ...(opts.accountId ? { accountId: opts.accountId } : {}),
      }),
    ])
    if (opts.accountId && !allAccounts.some((a) => a.id === opts.accountId)) {
      await checkAccount(await getAccount(opts.accountId), false)
    }
    const book = trades.filter((t) => !t.archivedAt).sort(chronological)
    const withTrades = new Set(book.map((t) => t.accountId))
    const accounts = allAccounts.filter((a) =>
      opts.accountId ? a.id === opts.accountId : !a.archivedAt || withTrades.has(a.id),
    )
    const contributed = await contributions(accounts)
    const instrumentById = new Map(instruments.map((i) => [i.id, i]))

    // Posiciones, en orden: coste medio (una venta se lleva su parte del coste) y efectivo por cuenta.
    type Holding = { quantity: number; cost: number; costEur: number }
    const holdings = new Map<string, Holding>()
    const spent = new Map<string, number>()
    for (const t of book) {
      const instrument = instrumentById.get(t.instrumentId)
      if (!instrument) continue
      const rate = instrument.currency === 'EUR' ? FX_ONE : (t.fxRate ?? FX_ONE)
      const key = `${t.accountId}|${t.instrumentId}`
      const h = holdings.get(key) ?? { quantity: 0, cost: 0, costEur: 0 }
      if (t.kind === 'sell') {
        const proceedsEur = toEuroCents(t.amount - t.fee, rate)
        spent.set(t.accountId, (spent.get(t.accountId) ?? 0) - proceedsEur)
        h.cost -= share(h.cost, t.quantity, h.quantity)
        h.costEur -= share(h.costEur, t.quantity, h.quantity)
        h.quantity -= t.quantity
      } else {
        const paidEur = toEuroCents(t.amount + t.fee, rate)
        spent.set(t.accountId, (spent.get(t.accountId) ?? 0) + paidEur)
        h.cost += t.amount + t.fee
        h.costEur += paidEur
        h.quantity += t.quantity
      }
      if (h.quantity === 0) {
        h.cost = 0
        h.costEur = 0
      }
      holdings.set(key, h)
    }

    const open = [...holdings].filter(([, h]) => h.quantity > 0)
    const instrumentIds = [...new Set(open.map(([k]) => k.split('|')[1] as string))]
    const prices = instrumentIds.length
      ? await store.investPrices.latest(instrumentIds, date, 2)
      : []
    const pricesBy = new Map<string, InvestPrice[]>()
    for (const p of prices)
      pricesBy.set(p.instrumentId, [...(pricesBy.get(p.instrumentId) ?? []), p])
    const currencies = [
      ...new Set(instrumentIds.map((id) => instrumentById.get(id)?.currency ?? 'EUR')),
    ]
    const rates = await ratesAt(currencies, date)

    const positions: Position[] = open.map(([key, h]) => {
      const [accountId, instrumentId] = key.split('|') as [string, string]
      const instrument = instrumentById.get(instrumentId) as InvestInstrument
      const [last, previous] = (pricesBy.get(instrumentId) ?? []).sort((a, b) =>
        a.date < b.date ? 1 : -1,
      )
      const r = rates.get(instrument.currency)
      const priced = Boolean(last && r)
      const value = last ? positionValue(h.quantity, last.price) : h.cost
      const valueEur = priced && r ? toEuroCents(value, r.rate) : h.costEur
      const dayChange =
        priced && r && last && previous
          ? toEuroCents(
              positionValue(h.quantity, last.price) - positionValue(h.quantity, previous.price),
              r.rate,
            )
          : 0
      return {
        accountId,
        instrumentId,
        symbol: instrument.symbol,
        name: instrument.name,
        assetClass: instrument.assetClass,
        currency: instrument.currency,
        quantity: h.quantity,
        cost: h.cost,
        costEur: h.costEur,
        averagePrice: unitPrice(h.cost, h.quantity),
        lastPrice: last?.price ?? null,
        priceDate: last?.date ?? null,
        previousPrice: previous?.price ?? null,
        value,
        valueEur,
        fxDate: r?.date ?? null,
        unrealized: valueEur - h.costEur,
        unrealizedPct: ratio(valueEur - h.costEur, h.costEur),
        dayChange,
        weight: 0,
        priced,
        exposure: instrument.exposure,
      }
    })
    const positionsValue = positions.reduce((s, p) => s + p.valueEur, 0)
    for (const p of positions) p.weight = positionsValue > 0 ? p.valueEur / positionsValue : 0
    positions.sort((a, b) => b.valueEur - a.valueEur || a.symbol.localeCompare(b.symbol))

    const accountSummaries: InvestAccountSummary[] = accounts.map((a) => {
      const own = positions.filter((p) => p.accountId === a.id)
      const contrib = contributed.get(a.id) ?? 0
      const cash = contrib - (spent.get(a.id) ?? 0)
      const value = own.reduce((s, p) => s + p.valueEur, 0)
      const hasTrades = withTrades.has(a.id)
      // Sin operaciones, la cuenta vale su saldo como siempre (ADR-0086).
      const total = hasTrades ? cash + value : contrib
      return {
        accountId: a.id,
        name: a.name,
        contributed: contrib,
        cash: hasTrades ? cash : contrib,
        positionsValue: value,
        value: total,
        gain: total - contrib,
        gainPct: ratio(total - contrib, contrib),
        hasTrades,
      }
    })

    const breakdown = (pairs: [string, number][]): PortfolioBreakdown[] => {
      const sums = new Map<string, number>()
      for (const [k, v] of pairs) sums.set(k, (sums.get(k) ?? 0) + v)
      return [...sums]
        .map(([key, valueEur]) => ({
          key,
          valueEur,
          weight: positionsValue > 0 ? valueEur / positionsValue : 0,
        }))
        .sort((a, b) => b.valueEur - a.valueEur)
    }

    const sum = (f: (a: InvestAccountSummary) => number) =>
      accountSummaries.reduce((s, a) => s + f(a), 0)
    const totalContributed = sum((a) => a.contributed)
    const totalValue = sum((a) => a.value)
    const costEur = positions.reduce((s, p) => s + p.costEur, 0)
    const dates = positions.map((p) => p.priceDate).filter((d): d is string => Boolean(d))

    return {
      date,
      accounts: accountSummaries,
      positions,
      totals: {
        contributed: totalContributed,
        cash: sum((a) => a.cash),
        positionsValue,
        value: totalValue,
        gain: totalValue - totalContributed,
        gainPct: ratio(totalValue - totalContributed, totalContributed),
        costEur,
        unrealized: positionsValue - costEur,
        unrealizedPct: ratio(positionsValue - costEur, costEur),
        dayChange: positions.reduce((s, p) => s + p.dayChange, 0),
      },
      byClass: breakdown(positions.map((p) => [p.assetClass, p.valueEur])),
      byCurrency: breakdown(positions.map((p) => [p.currency, p.valueEur])),
      byExposure: breakdown(
        positions.flatMap((p) => exposureSplit(p.valueEur, p.exposure, p.currency)),
      ),
      oldestPriceDate: dates.length ? dates.reduce((m, d) => (d < m ? d : m)) : null,
    }
  }

  /**
   * Efecto divisa frente a efecto mercado entre dos fechas (ADR-0085). Por divisa de exposición: lo que vale hoy esa
   * parte × (1 − tipo final ÷ tipo inicial), porque el tipo es «unidades por 1 EUR» (si el dólar se abarata, sube).
   * Mercado = variación del valor − compras netas del periodo − efecto divisa. El euro no tiene efecto.
   */
  async function fxEffect(opts: {
    from: string
    to?: string
    accountId?: string
  }): Promise<FxEffect> {
    const from = parse(isoDate, opts.from)
    const to = opts.to ? parse(isoDate, opts.to) : today()
    if (from > to) throw new ValidationError('`from` no puede ser posterior a `to`')
    const [start, end, trades, instruments] = await Promise.all([
      portfolio({ accountId: opts.accountId, date: from }),
      portfolio({ accountId: opts.accountId, date: to }),
      store.investTrades.list({
        from,
        to,
        ...(opts.accountId ? { accountId: opts.accountId } : {}),
      }),
      store.investInstruments.list({ includeArchived: true }),
    ])
    const currencyOf = new Map(instruments.map((i) => [i.id, i.currency]))
    let netInvested = 0
    for (const t of trades) {
      // Las del primer día ya están en `start` (la cartera de `from` las incluye).
      if (t.archivedAt || t.date <= from) continue
      const c = currencyOf.get(t.instrumentId) ?? 'EUR'
      const rate = c === 'EUR' ? FX_ONE : (t.fxRate ?? FX_ONE)
      netInvested +=
        t.kind === 'sell'
          ? -toEuroCents(t.amount - t.fee, rate)
          : toEuroCents(t.amount + t.fee, rate)
    }
    const currencies = end.byExposure.map((b) => b.key).filter((c) => c !== 'EUR')
    const [ratesFrom, ratesTo] = await Promise.all([
      ratesAt(currencies, from),
      ratesAt(currencies, to),
    ])
    const byCurrency = end.byExposure.map((b) => {
      const a = ratesFrom.get(b.key)
      const z = ratesTo.get(b.key)
      if (b.key === 'EUR') return { currency: b.key, exposureEur: b.valueEur, change: 0, effect: 0 }
      if (!a || !z) return { currency: b.key, exposureEur: b.valueEur, change: null, effect: 0 }
      // Cuánto vale en euros una unidad de la divisa al final frente al principio.
      const change = a.rate / z.rate - 1
      return {
        currency: b.key,
        exposureEur: b.valueEur,
        change,
        effect: safeNumber(divRound(BigInt(b.valueEur) * BigInt(z.rate - a.rate), -BigInt(a.rate))),
      }
    })
    const effect = byCurrency.reduce((s, c) => s + c.effect, 0)
    const delta = end.totals.positionsValue - start.totals.positionsValue
    return {
      from,
      to,
      valueFrom: start.totals.positionsValue,
      valueTo: end.totals.positionsValue,
      netInvested,
      byCurrency,
      fxEffect: effect,
      marketEffect: delta - netInvested - effect,
    }
  }

  /**
   * Lo que vale cada cuenta de inversión **con operaciones** (para `m.finance.accounts.list`, ADR-0086). Las que no
   * tienen no salen: valen su saldo.
   */
  async function accountValues(): Promise<Map<string, InvestAccountSummary>> {
    const anyTrade = await store.investTrades.list({ limit: 1 })
    if (anyTrade.length === 0) return new Map()
    const p = await portfolio()
    return new Map(p.accounts.filter((a) => a.hasTrades).map((a) => [a.accountId, a]))
  }

  return {
    instruments: {
      list: listInstruments,
      get: getInstrument,
      create: createInstrument,
      update: updateInstrument,
      upsert: upsertInstrument,
      archive: archiveInstrument,
      restore: restoreInstrument,
    },
    trades: {
      list: listTrades,
      get: getTrade,
      create: createTrade,
      update: updateTrade,
      archive: archiveTrade,
      restore: restoreTrade,
    },
    prices: { set: setPrices, list: listPrices },
    portfolio,
    fxEffect,
    accountValues,
  }
}

/**
 * Reparte un valor por divisa de exposición (pesos en tanto por diez mil). Lo que falta hasta el 100 % va a la divisa
 * de cotización; los redondeos, al peso mayor, para que la suma cuadre al céntimo.
 */
export function exposureSplit(
  valueEur: number,
  exposure: Record<string, number>,
  quote: string,
): [string, number][] {
  const entries = Object.entries(exposure).filter(([, w]) => w > 0)
  const assigned = entries.reduce((s, [, w]) => s + w, 0)
  if (assigned < EXPOSURE_FULL) entries.push([quote, EXPOSURE_FULL - assigned])
  const parts = entries.map(([c, w]) => [c, share(valueEur, w, EXPOSURE_FULL)] as [string, number])
  const rest = valueEur - parts.reduce((s, [, v]) => s + v, 0)
  if (rest !== 0 && parts.length) {
    const biggest = parts.reduce((m, p, i) => (p[1] > (parts[m]?.[1] ?? 0) ? i : m), 0)
    ;(parts[biggest] as [string, number])[1] += rest
  }
  return parts
}

/** Si una caída del `pct` (0.05 = 5 %) de `currency` frente al euro, cuánto cambia la cartera (en negativo si baja). */
export function fxShock(
  portfolio: Pick<Portfolio, 'byExposure'>,
  currency: string,
  pct: number,
): number {
  const exposed = portfolio.byExposure.find((b) => b.key === currency)?.valueEur ?? 0
  return Math.round(-exposed * pct)
}

export type Invest = ReturnType<typeof createInvest>
