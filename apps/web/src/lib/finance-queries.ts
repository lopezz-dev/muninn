import type { Muninn } from '@muninn/core'
import { queryOptions } from '@tanstack/react-query'

/**
 * Consultas de Finanzas. Todas cuelgan de `['finance', …]`: el tiempo real (`sync.ts`) y las acciones
 * refrescan ese prefijo de una vez. Aparte de `queries.ts` para no engordar el arranque.
 */
export const financeKeys = {
  all: ['finance'] as const,
  accounts: ['finance', 'accounts'] as const,
  /** Con las archivadas: para nombrar movimientos antiguos y para Ajustes de categorías. */
  categories: ['finance', 'categories'] as const,
  month: (month: string) => ['finance', 'transactions', month] as const,
  subscriptions: ['finance', 'subscriptions'] as const,
  /** Los grupos del plan con sus categorías (ADR-0091). */
  plan: ['finance', 'plan'] as const,
  /** Panel del mes `AAAA-MM` (lo calcula el core). */
  report: (month: string) => ['finance', 'report', month] as const,
  /** Los cobros que hay que avisar (Inicio y Resumen). */
  upcoming: ['finance', 'upcoming'] as const,
  /** Inversiones (ADR-0086): cuelgan de `finance` para refrescarse con el resto. */
  invest: ['finance', 'invest'] as const,
  portfolio: (accountId: string | null) => ['finance', 'invest', 'portfolio', accountId] as const,
  instruments: ['finance', 'invest', 'instruments'] as const,
  trades: (accountId: string | null) => ['finance', 'invest', 'trades', accountId] as const,
  fxEffect: (accountId: string | null, from: string) =>
    ['finance', 'invest', 'fx', accountId, from] as const,
  history: (accountId: string | null, from: string | null) =>
    ['finance', 'invest', 'history', accountId, from] as const,
  prices: (instrumentId: string, from: string) =>
    ['finance', 'invest', 'prices', instrumentId, from] as const,
}

/** Suscripciones sin archivar, por próximo cobro (ADR-0038). */
export const subscriptionsQuery = (m: Muninn) =>
  queryOptions({
    queryKey: financeKeys.subscriptions,
    queryFn: () => m.finance.subscriptions.list(),
  })

/** Cobros dentro de sus días de aviso, y los vencidos. */
export const upcomingChargesQuery = (m: Muninn, enabled = true) =>
  queryOptions({
    queryKey: financeKeys.upcoming,
    queryFn: () => m.finance.subscriptions.upcoming(),
    enabled,
  })

/** Cuentas con su saldo (las archivadas incluidas: la pantalla decide qué enseñar). */
export const accountsQuery = (m: Muninn) =>
  queryOptions({
    queryKey: financeKeys.accounts,
    queryFn: () => m.finance.accounts.list({ includeArchived: true }),
  })

export const categoriesQuery = (m: Muninn) =>
  queryOptions({
    queryKey: financeKeys.categories,
    queryFn: () => m.finance.categories.list({ includeArchived: true }),
  })

/** Movimientos de un mes `AAAA-MM`: la lista los filtra en el navegador. */
export const monthTransactionsQuery = (m: Muninn, month: string) =>
  queryOptions({
    queryKey: financeKeys.month(month),
    queryFn: () => m.finance.transactions.list({ month }),
  })

/** El plan guardado: grupos en orden, con sus categorías. */
export const planQuery = (m: Muninn) =>
  queryOptions({ queryKey: financeKeys.plan, queryFn: () => m.finance.plan.get() })

/** Gastos que puede devolver un ingreso, el más probable primero. */
export const refundSuggestionsQuery = (
  m: Muninn,
  income: { id?: string; amount: number; date: string; concept: string },
) =>
  queryOptions({
    queryKey: ['finance', 'refunds', 'suggest', income] as const,
    queryFn: () => m.finance.transactions.suggestRefunds(income, { limit: 3 }),
  })

/** Gastos cuyo concepto contiene `search`. */
export const expenseSearchQuery = (m: Muninn, search: string) =>
  queryOptions({
    queryKey: ['finance', 'refunds', 'search', search] as const,
    queryFn: () => m.finance.transactions.list({ kinds: ['expense'], search, limit: 8 }),
    enabled: search.length > 1,
  })

/** Lo que ya han devuelto de un gasto. */
export const refundsOfQuery = (m: Muninn, expenseId: string | null) =>
  queryOptions({
    queryKey: ['finance', 'refunds', 'of', expenseId] as const,
    queryFn: () => m.finance.transactions.list({ refundOf: expenseId as string }),
    enabled: expenseId !== null,
  })

export const transactionQuery = (m: Muninn, id: string | null) =>
  queryOptions({
    queryKey: ['finance', 'transaction', id] as const,
    queryFn: () => m.finance.transactions.get(id as string),
    enabled: id !== null,
  })

/** Panel mensual: entradas, salidas, ahorro, por categoría y últimos 6 meses (calculado en el core). */
export const monthReportQuery = (m: Muninn, month: string) =>
  queryOptions({
    queryKey: financeKeys.report(month),
    queryFn: () => m.finance.report.month(month),
  })

/** La cartera de hoy: todas las cuentas de inversión (`null`) o una. */
export const portfolioQuery = (m: Muninn, accountId: string | null) =>
  queryOptions({
    queryKey: financeKeys.portfolio(accountId),
    queryFn: () => m.invest.portfolio({ accountId: accountId ?? undefined }),
  })

/** Instrumentos, con los archivados (para nombrar operaciones antiguas). */
export const instrumentsQuery = (m: Muninn) =>
  queryOptions({
    queryKey: financeKeys.instruments,
    queryFn: () => m.invest.instruments.list({ includeArchived: true }),
  })

/** Operaciones sin archivar, de la más reciente a la más antigua. */
export const tradesQuery = (m: Muninn, accountId: string | null) =>
  queryOptions({
    queryKey: financeKeys.trades(accountId),
    queryFn: () => m.invest.trades.list({ accountId: accountId ?? undefined }),
  })

/** Efecto divisa frente a mercado desde `from` hasta hoy. */
export const fxEffectQuery = (m: Muninn, accountId: string | null, from: string) =>
  queryOptions({
    queryKey: financeKeys.fxEffect(accountId, from),
    queryFn: () => m.invest.fxEffect({ from, accountId: accountId ?? undefined }),
  })

/** La evolución del valor de la cartera desde `from` (`null`: desde la primera operación). */
export const historyQuery = (m: Muninn, accountId: string | null, from: string | null) =>
  queryOptions({
    queryKey: financeKeys.history(accountId, from),
    queryFn: () => m.invest.history({ accountId: accountId ?? undefined, from: from ?? undefined }),
  })

/** Cierres de un instrumento desde `from` (para su gráfica). */
export const pricesQuery = (m: Muninn, instrumentId: string, from: string) =>
  queryOptions({
    queryKey: financeKeys.prices(instrumentId, from),
    queryFn: () => m.invest.prices.list({ instrumentId, from, to: m.today() }),
  })
