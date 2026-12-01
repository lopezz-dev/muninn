import {
  assetClass,
  centsFromEuros,
  EXPOSURE_FULL,
  FX_ONE,
  formatEuros,
  type InvestInstrument,
  type InvestTrade,
  isDuplicate,
  type Muninn,
  millionthsFromDecimal,
  type Portfolio,
  type PortfolioHistoryPoint,
  type Position,
  tradeKind,
  ValidationError,
} from '@muninn/core'
import { z } from 'zod'
import { type AnyTool, defineTool, pickByName, UUID } from './define'
import { isoDate, limit } from './shapes'

/** Primer día del periodo de `portfolio_summary.history`, contado hacia atrás desde `to`. */
function historyFrom(range: '1m' | '3m' | '1y' | 'max', to: string) {
  if (range === 'max') return undefined
  const d = new Date(`${to}T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() - (range === '1m' ? 1 : range === '3m' ? 3 : 12))
  return d.toISOString().slice(0, 10)
}

/** La serie diaria, un punto por semana contando hacia atrás desde el último día (que siempre sale). */
function weekly(points: PortfolioHistoryPoint[]) {
  return points
    .filter((_, i) => (points.length - 1 - i) % 7 === 0)
    .map((pt) => ({
      date: pt.date,
      value: formatEuros(pt.value),
      contributed: formatEuros(pt.contributed),
      gain: formatEuros(pt.gain),
      ...(pt.priced ? {} : { atCost: true }),
    }))
}

/** «1.1214» a partir de millonésimas, sin ceros de sobra (los tipos se leen como los publica el BCE). */
const decimal = (millionths: number) => String(millionths / FX_ONE)

/** Participaciones o precios en la unidad natural (`1.2345`, `"567,12"`) → millonésimas. */
function millionths(value: string | number, what: string) {
  const text = (typeof value === 'number' ? value.toFixed(6) : value.trim()).replace(',', '.')
  const n = millionthsFromDecimal(text)
  if (n <= 0) throw new ValidationError(`${what} tiene que ser mayor que cero`)
  return n
}

/** Centésimas de una divisa → «1.284,30 $». */
const money = (cents: number, currency: string) =>
  new Intl.NumberFormat('es-ES', { style: 'currency', currency, useGrouping: 'always' }).format(
    cents / 100,
  )

const pct = (x: number | null) =>
  x === null ? null : `${(x * 100).toFixed(2).replace('.', ',')} %`

const decimalInput = z.union([z.string().min(1), z.number().positive()])
const accountRef = z.string().min(1).describe('Id de la cuenta de inversión o su nombre')
const instrumentRef = z
  .string()
  .min(1)
  .describe(
    'Id del instrumento, su símbolo (VWCE), su id externo (conid de IBKR) o parte del nombre',
  )
const finance = { kind: 'finance' as const }

async function investAccount(app: Muninn, ref: string) {
  const all = await app.finance.accounts.list({ includeArchived: true, kinds: ['investment'] })
  return pickByName(
    all,
    ref,
    () =>
      `No hay ninguna cuenta de inversión "${ref}". Cuentas de inversión: ${all.map((a) => a.name).join(', ') || '(ninguna: créala con create_finance_account y kind investment)'}`,
  )
}

async function resolveInstrument(app: Muninn, ref: string, all?: InvestInstrument[]) {
  const rows = all ?? (await app.invest.instruments.list({ includeArchived: true }))
  const needle = ref.trim().toUpperCase()
  const found =
    (UUID.test(ref) && rows.find((i) => i.id === ref)) ||
    rows.find((i) => i.externalId === ref.trim()) ||
    rows.find((i) => i.symbol === needle && !i.archivedAt) ||
    rows.find((i) => i.symbol === needle) ||
    rows.find((i) => i.isin === needle) ||
    rows.find((i) => i.name.toUpperCase().includes(needle))
  if (!found) {
    throw new ValidationError(
      `No hay ningún instrumento "${ref}". Instrumentos: ${rows.map((i) => i.symbol).join(', ') || '(ninguno: créalo con upsert_instrument)'}`,
    )
  }
  return found
}

const positionOut = (p: Position, accountName?: string) => ({
  account: accountName,
  symbol: p.symbol,
  name: p.name,
  assetClass: p.assetClass,
  currency: p.currency,
  quantity: decimal(p.quantity),
  averagePrice: decimal(p.averagePrice),
  lastPrice: p.lastPrice === null ? null : decimal(p.lastPrice),
  priceDate: p.priceDate,
  value: money(p.value, p.currency),
  valueEur: formatEuros(p.valueEur),
  costEur: formatEuros(p.costEur),
  unrealized: formatEuros(p.unrealized),
  unrealizedPct: pct(p.unrealizedPct),
  dayChange: formatEuros(p.dayChange),
  weight: pct(p.weight),
  priced: p.priced,
  ...(p.priced
    ? {}
    : { note: 'Sin precio (o sin tipo de cambio): vale su coste. Pon el cierre con set_prices.' }),
  exposure: Object.fromEntries(
    Object.entries(p.exposure).map(([c, w]) => [c, pct(w / EXPOSURE_FULL)]),
  ),
})

const breakdownOut = (rows: Portfolio['byClass']) =>
  rows.map((b) => ({ key: b.key, value: formatEuros(b.valueEur), weight: pct(b.weight) }))

const tradeOut = (
  t: InvestTrade,
  instruments: Map<string, InvestInstrument>,
  accounts: Map<string, string>,
) => {
  const i = instruments.get(t.instrumentId)
  const currency = i?.currency ?? 'EUR'
  return {
    id: t.id,
    account: accounts.get(t.accountId) ?? t.accountId,
    symbol: i?.symbol ?? t.instrumentId,
    kind: t.kind,
    date: t.date,
    quantity: decimal(t.quantity),
    amount: money(t.amount, currency),
    fee: money(t.fee, currency),
    pricePerUnit: decimal(Math.round((t.amount / 100 / (t.quantity / FX_ONE)) * FX_ONE)),
    fxRate: t.fxRate === null ? null : decimal(t.fxRate),
    note: t.note,
    externalId: t.externalId,
    archived: Boolean(t.archivedAt),
  }
}

const kindName = { buy: 'Compra', sell: 'Venta', opening: 'Posición inicial' } as const

/**
 * Inversiones y divisas (ADR-0085, ADR-0086). En el borde, la unidad natural: participaciones y precios en decimal,
 * importes en la divisa del instrumento, exposición en porcentaje. Sin borrados: las operaciones se archivan.
 */
export const investTools: AnyTool[] = [
  // ─── Lectura ────────────────────────────────────────────────────────────────
  defineTool({
    name: 'fx_rate',
    title: 'Tipo de cambio',
    description:
      'Tipo de cambio de referencia del BCE de una divisa frente al euro: el del día que digas (hoy por defecto) o, si ese día no hay (fin de semana o festivo), el último anterior, con su fecha. Con `amount`, pasa ese importe de la divisa a euros. El BCE no publica todas las divisas (no está, por ejemplo, el dólar de Taiwán).',
    input: {
      currency: z.string().min(3).max(3).describe('Código ISO 4217: USD, GBP, JPY, CHF…'),
      date: isoDate.optional(),
      amount: z
        .union([z.string().min(1), z.number()])
        .optional()
        .describe('Importe en esa divisa, positivo (100, "1.250,50"), para pasarlo a euros'),
    },
    access: 'read',
    module: 'finance',
    detail: (a) => a.currency.toUpperCase(),
    run: async ({ app }, { currency, date, amount }) => {
      const requested = date ?? app.today()
      const rate = await app.fx.rate({ currency, date: requested })
      if (!rate) {
        return {
          currency: currency.toUpperCase(),
          requestedDate: requested,
          available: false,
          note: 'No hay tipo del BCE de esa divisa en esa fecha o antes: o el BCE no la publica, o aún no se ha descargado ninguno.',
        }
      }
      const cents = amount === undefined ? undefined : centsFromEuros(amount)
      const inEuros =
        cents === undefined
          ? undefined
          : await app.fx.convert(cents, rate.currency, 'EUR', rate.date)
      return {
        currency: rate.currency,
        requestedDate: requested,
        date: rate.date,
        unitsPerEuro: decimal(rate.rate),
        eurosPerUnit: (FX_ONE / rate.rate).toFixed(6),
        source: 'BCE (tipo de referencia, hacia las 16:00 de Fráncfort)',
        ...(inEuros ? { amount: (cents ?? 0) / 100, inEuros: formatEuros(inEuros.amount) } : {}),
      }
    },
  }),
  defineTool({
    name: 'portfolio_summary',
    title: 'Resumen de la cartera',
    description:
      'Lo que vale la cartera de inversión: por cuenta (aportado, efectivo, posiciones, valor y ganancia = valor − aportado), totales, ganancia no realizada y del día, reparto por clase de activo, divisa de cotización y divisa de exposición (lo que llevan dentro los fondos, estimado), y el efecto divisa frente al efecto mercado desde `since`. Úsalo para "¿cómo van mis inversiones?" o "¿cuánto me afecta el dólar?".',
    input: {
      account: accountRef.optional().describe('Solo esta cuenta; sin ella, todas'),
      date: isoDate.optional().describe('La cartera a esa fecha; por defecto, hoy'),
      since: isoDate
        .optional()
        .describe('Desde cuándo calcular el efecto divisa; por defecto, hace 30 días'),
      history: z
        .enum(['1m', '3m', '1y', 'max'])
        .optional()
        .describe(
          'Añade la evolución del valor en ese periodo (un punto por semana hasta `date`; max = desde la primera operación). Solo si te preguntan cómo ha ido',
        ),
    },
    access: 'read',
    module: 'finance',
    detail: (a) => a.account,
    run: async ({ app }, { account, date, since, history }) => {
      const acc = account ? await investAccount(app, account) : undefined
      const to = date ?? app.today()
      const from =
        since ??
        new Date(Date.parse(`${to}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10)
      const [p, effect, series] = await Promise.all([
        app.invest.portfolio({ accountId: acc?.id, date: to }),
        app.invest.fxEffect({ from, to, accountId: acc?.id }),
        history
          ? app.invest.history({ accountId: acc?.id, from: historyFrom(history, to), to })
          : null,
      ])
      const names = new Map(p.accounts.map((a) => [a.accountId, a.name]))
      return {
        date: p.date,
        oldestPriceDate: p.oldestPriceDate,
        accounts: p.accounts.map((a) => ({
          name: a.name,
          contributed: formatEuros(a.contributed),
          cash: formatEuros(a.cash),
          positions: formatEuros(a.positionsValue),
          value: formatEuros(a.value),
          gain: formatEuros(a.gain),
          gainPct: pct(a.gainPct),
          hasTrades: a.hasTrades,
        })),
        totals: {
          contributed: formatEuros(p.totals.contributed),
          cash: formatEuros(p.totals.cash),
          positions: formatEuros(p.totals.positionsValue),
          value: formatEuros(p.totals.value),
          gain: formatEuros(p.totals.gain),
          gainPct: pct(p.totals.gainPct),
          unrealized: formatEuros(p.totals.unrealized),
          unrealizedPct: pct(p.totals.unrealizedPct),
          dayChange: formatEuros(p.totals.dayChange),
        },
        byClass: breakdownOut(p.byClass),
        byCurrency: breakdownOut(p.byCurrency),
        byExposure: breakdownOut(p.byExposure),
        fxEffect: {
          from: effect.from,
          to: effect.to,
          netInvested: formatEuros(effect.netInvested),
          currency: formatEuros(effect.fxEffect),
          market: formatEuros(effect.marketEffect),
          ...(effect.missing.length
            ? {
                withoutRate: effect.missing.map((c) => ({
                  currency: c.currency,
                  exposure: formatEuros(c.exposureEur),
                })),
                withoutRateNote:
                  'Estas divisas no tienen tipo del BCE: su efecto divisa no se cuenta (queda en el de mercado). Díselo al usuario si te pregunta por el dólar o las divisas.',
              }
            : {}),
          byCurrency: effect.byCurrency
            .filter((c) => c.currency !== 'EUR')
            .map((c) => ({
              currency: c.currency,
              exposure: formatEuros(c.exposureEur),
              change: pct(c.change),
              effect: formatEuros(c.effect),
            })),
        },
        positions: p.positions.map((x) => positionOut(x, acc ? undefined : names.get(x.accountId))),
        ...(series ? { history: weekly(series.points) } : {}),
        note: 'La exposición por divisa es una estimación con los pesos de cada fondo. Los precios son de cierre: mira priceDate.',
      }
    },
  }),
  defineTool({
    name: 'list_positions',
    title: 'Posiciones',
    description:
      'Posiciones abiertas, como el Portfolio de IBKR: cantidad, precio medio, último cierre y su fecha, valor, coste, ganancia no realizada, cambio del día y peso. Cantidades y precios en decimal.',
    input: { account: accountRef.optional(), date: isoDate.optional() },
    access: 'read',
    module: 'finance',
    detail: (a) => a.account,
    run: async ({ app }, { account, date }) => {
      const acc = account ? await investAccount(app, account) : undefined
      const p = await app.invest.portfolio({ accountId: acc?.id, date })
      const names = new Map(p.accounts.map((a) => [a.accountId, a.name]))
      return p.positions.map((x) => positionOut(x, names.get(x.accountId)))
    },
  }),
  defineTool({
    name: 'list_trades',
    title: 'Operaciones',
    description:
      'Compras, ventas y posiciones iniciales, de la más reciente a la más antigua. Importes en la divisa del instrumento.',
    input: {
      account: accountRef.optional(),
      instrument: instrumentRef.optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      includeArchived: z.boolean().optional(),
      limit: limit(500),
    },
    access: 'read',
    module: 'finance',
    detail: (a) => a.instrument ?? a.account,
    run: async ({ app }, { account, instrument, limit: max, ...rest }) => {
      const [instruments, accounts] = await Promise.all([
        app.invest.instruments.list({ includeArchived: true }),
        app.finance.accounts.list({ includeArchived: true, kinds: ['investment'] }),
      ])
      const acc = account ? await investAccount(app, account) : undefined
      const inst = instrument ? await resolveInstrument(app, instrument, instruments) : undefined
      const rows = await app.invest.trades.list({
        ...rest,
        accountId: acc?.id,
        instrumentId: inst?.id,
        limit: max ?? 100,
      })
      return rows.map((t) =>
        tradeOut(
          t,
          new Map(instruments.map((i) => [i.id, i])),
          new Map(accounts.map((a) => [a.id, a.name])),
        ),
      )
    },
  }),

  // ─── Escritura ──────────────────────────────────────────────────────────────
  defineTool({
    name: 'upsert_instrument',
    title: 'Dar de alta o actualizar un instrumento',
    description:
      'Crea un instrumento (ETF, acción, fondo…) o, si ya existe con ese id externo o ese símbolo y divisa, lo actualiza. `exposure` es lo que lleva dentro por divisa, en porcentaje ({"USD": 63, "JPY": 6}); lo que falte hasta 100 cuenta en la divisa de cotización. Sácalo de la ficha del fondo y dilo como estimación.',
    input: {
      symbol: z.string().min(1).max(24),
      name: z.string().min(1).max(120),
      assetClass: assetClass.describe('etf, stock, fund, bond, crypto u other'),
      currency: z.string().min(3).max(3).describe('Divisa de cotización (ISO 4217)'),
      isin: z.string().optional(),
      exchange: z.string().max(24).optional(),
      exposure: z.record(z.string(), z.number().positive().max(100)).optional(),
      externalId: z.string().max(64).optional().describe('El conid de IBKR, si lo hay'),
    },
    access: 'write',
    idempotent: true,
    module: 'finance',
    detail: (a) => a.symbol.toUpperCase(),
    run: async ({ app, changed }, { exposure, ...rest }) => {
      const weights = exposure
        ? Object.fromEntries(
            Object.entries(exposure).map(([c, p]) => [c, Math.round((p * EXPOSURE_FULL) / 100)]),
          )
        : undefined
      const all = await app.invest.instruments.list({ includeArchived: true })
      const before = all.find(
        (i) =>
          (rest.externalId && i.externalId === rest.externalId) ||
          (i.symbol === rest.symbol.toUpperCase() && i.currency === rest.currency.toUpperCase()),
      )
      const { instrument, created } = await app.invest.instruments.upsert({
        ...rest,
        exposure: weights,
      })
      changed({
        summary: `${created ? 'Instrumento creado' : 'Instrumento actualizado'}: ${instrument.symbol}`,
        undo: (m) =>
          created || !before
            ? m.invest.instruments.archive(instrument.id)
            : m.invest.instruments.update(instrument.id, {
                symbol: before.symbol,
                name: before.name,
                isin: before.isin,
                assetClass: before.assetClass,
                exchange: before.exchange,
                exposure: before.exposure,
                exposureDate: before.exposureDate,
                externalId: before.externalId,
              }),
        target: finance,
      })
      return { created, instrument }
    },
  }),
  defineTool({
    name: 'record_trade',
    title: 'Apuntar operación',
    description:
      'Apunta una compra (buy), una venta (sell) o una posición que ya tenías al empezar (opening) en una cuenta de inversión. `amount` es el importe total sin comisión en la divisa del instrumento; `quantity`, las participaciones (admite fracciones). Si el instrumento no cotiza en euros y no das `fxRate` (unidades por 1 €), se usa el del BCE de ese día. Con `externalId` (el id de la operación en el bróker), repetir la carga no duplica.',
    input: {
      account: accountRef,
      instrument: instrumentRef,
      kind: tradeKind,
      date: isoDate,
      quantity: decimalInput.describe('Participaciones: 1.2345 o "1,2345"'),
      amount: z
        .union([z.string().min(1), z.number()])
        .describe('Importe total sin comisión, en la divisa del instrumento'),
      fee: z
        .union([z.string().min(1), z.number()])
        .optional()
        .describe('Comisión, en la divisa del instrumento'),
      fxRate: decimalInput.optional().describe('Unidades de la divisa por 1 € (1.1214)'),
      note: z.string().max(2000).optional(),
      externalId: z.string().max(64).optional(),
    },
    access: 'write',
    module: 'finance',
    detail: (a) => `${a.kind} ${a.instrument} · ${a.quantity}`,
    run: async (
      { app, changed },
      { account, instrument, quantity, amount, fee, fxRate, ...rest },
    ) => {
      const [acc, inst] = await Promise.all([
        investAccount(app, account),
        resolveInstrument(app, instrument),
      ])
      const feeCents =
        fee === undefined || /^0+([.,]0+)?$/.test(String(fee)) ? 0 : centsFromEuros(fee)
      try {
        const trade = await app.invest.trades.create({
          ...rest,
          accountId: acc.id,
          instrumentId: inst.id,
          quantity: millionths(quantity, 'La cantidad'),
          amount: centsFromEuros(amount),
          fee: feeCents,
          fxRate: fxRate === undefined ? undefined : millionths(fxRate, 'El tipo de cambio'),
        })
        changed({
          summary: `${kindName[trade.kind]} de ${decimal(trade.quantity)} ${inst.symbol} por ${money(trade.amount, inst.currency)} en ${acc.name}`,
          undo: (m) => m.invest.trades.archive(trade.id),
          target: finance,
        })
        return {
          duplicate: false,
          trade: tradeOut(trade, new Map([[inst.id, inst]]), new Map([[acc.id, acc.name]])),
        }
      } catch (err) {
        if (!isDuplicate(err) || !rest.externalId) throw err
        const [existing] = await app.invest.trades
          .list({ accountId: acc.id, includeArchived: true })
          .then((rows) => rows.filter((t) => t.externalId === rest.externalId))
        return {
          duplicate: true,
          note: 'Ya estaba apuntada (mismo externalId en esta cuenta): no se ha duplicado.',
          trade: existing
            ? tradeOut(existing, new Map([[inst.id, inst]]), new Map([[acc.id, acc.name]]))
            : null,
        }
      }
    },
  }),
  defineTool({
    name: 'archive_trade',
    title: 'Archivar operación',
    description:
      'Quita una operación de la cartera (se puede restaurar). No deja archivar una compra si con ello una venta posterior se queda sin participaciones.',
    input: { tradeId: z.uuid() },
    access: 'write',
    module: 'finance',
    run: async ({ app, changed }, { tradeId }) => {
      const trade = await app.invest.trades.archive(tradeId)
      changed({
        summary: `Operación del ${trade.date} archivada`,
        undo: (m) => m.invest.trades.restore(trade.id),
        target: finance,
      })
      return trade
    },
  }),
  defineTool({
    name: 'set_prices',
    title: 'Poner precios de cierre',
    description:
      'Guarda precios de cierre por participación, por lotes (hasta 500). Uno del mismo instrumento y día sustituye al anterior. Precio en la divisa del instrumento, en decimal. Son datos de mercado: no dejan actividad.',
    input: {
      prices: z
        .array(z.object({ instrument: instrumentRef, date: isoDate, price: decimalInput }))
        .min(1)
        .max(500),
    },
    access: 'write',
    idempotent: true,
    module: 'finance',
    detail: (a) => `${a.prices.length} precio${a.prices.length === 1 ? '' : 's'}`,
    run: async ({ app }, { prices }) => {
      const all = await app.invest.instruments.list({ includeArchived: true })
      const rows = await Promise.all(
        prices.map(async (p) => ({
          instrumentId: (await resolveInstrument(app, p.instrument, all)).id,
          date: p.date,
          price: millionths(p.price, 'El precio'),
        })),
      )
      const saved = await app.invest.prices.set(rows)
      const symbol = new Map(all.map((i) => [i.id, i.symbol]))
      return saved.map((p) => ({
        symbol: symbol.get(p.instrumentId),
        date: p.date,
        price: decimal(p.price),
        source: p.source,
      }))
    },
  }),
]
