import type { z } from 'zod'
import { type DataLocale, defaultCategories } from './defaults'
import { ValidationError } from './errors'
import {
  createFinancePlan,
  planLedger,
  REFUND_LOOKAHEAD_DAYS,
  REFUND_LOOKBACK_DAYS,
  type RefundSuggestion,
  rankRefunds,
} from './finance-plan'
import { createFinanceReport } from './finance-report'
import type { InvestAccountSummary } from './invest'
import { positionAt, positionsFor } from './ordering'
import {
  type AccountKind,
  type AccountWithBalance,
  type Activity,
  type CategoryKind,
  type CreateAccountInput,
  type CreateCategoryInput,
  type CreateTransactionInput,
  createAccountInput,
  createCategoryInput,
  createTransactionInput,
  type FinanceAccount,
  MAX_CENTS,
  type Transaction,
  type TransactionQuery,
  transactionQuery,
  type UpdateAccountInput,
  type UpdateCategoryInput,
  type UpdateTransactionInput,
  updateAccountInput,
  updateCategoryInput,
  updateTransactionInput,
} from './schemas'
import { NotFoundError, type Store } from './store'
import { addDays, createSubscriptions } from './subscriptions'

/**
 * Categorías con las que empieza todo usuario (ADR-0037), en inglés. Son filas normales: se renombran y se archivan.
 * Se crean en el idioma de la cuenta con `defaultCategories` (`defaults.ts`).
 */
export const DEFAULT_CATEGORIES = defaultCategories('en')

/** Grupo de una cuenta para los informes: dinero disponible, ahorro o inversión. */
export const accountGroup = (kind: AccountKind): 'liquid' | 'savings' | 'investment' =>
  kind === 'savings' ? 'savings' : kind === 'investment' ? 'investment' : 'liquid'

/** Primer y último día (`AAAA-MM-DD`) de un mes `AAAA-MM`. */
export function monthRange(month: string) {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` }
}

/** El mes `AAAA-MM` desplazado `delta` meses. */
export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return d.toISOString().slice(0, 7)
}

/**
 * Euros escritos por una persona o un modelo → céntimos enteros. Acepta `24.9`, `'24,90'`, `'1.284,30'`, `'1284.30'` y
 * `'24,90 €'`. Para el MCP: los modelos se equivocan al multiplicar por cien (ADR-0037).
 */
export function centsFromEuros(input: string | number): number {
  let cents: number
  if (typeof input === 'number') {
    cents = Math.round(input * 100)
  } else {
    let t = input.replace(/[\s€]/g, '').replace(/^\+/, '')
    const lastComma = t.lastIndexOf(',')
    const lastDot = t.lastIndexOf('.')
    if (lastComma >= 0 && lastDot >= 0) {
      // Los dos: el último es el decimal y el otro, miles.
      const dec = lastComma > lastDot ? ',' : '.'
      t = t.replaceAll(dec === ',' ? '.' : ',', '').replace(dec, '.')
    } else if (lastComma >= 0) {
      t = t.replace(',', '.')
    } else if (lastDot >= 0 && /^\d{1,3}(\.\d{3})+$/.test(t)) {
      // «1.284» es mil doscientos: no hay céntimos de tres cifras.
      t = t.replaceAll('.', '')
    }
    if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new ValidationError(`Importe no válido: «${input}»`)
    const [int = '0', dec = ''] = t.split('.')
    cents = Number(int) * 100 + Number(`${dec}00`.slice(0, 2))
  }
  if (!Number.isFinite(cents) || cents <= 0) {
    throw new ValidationError('El importe tiene que ser mayor que cero')
  }
  if (cents > MAX_CENTS) throw new ValidationError('El importe es demasiado grande')
  return cents
}

const euroFormat = {
  es: new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always' }),
  en: new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'EUR', useGrouping: 'always' }),
}

/**
 * Céntimos → «1.284,30 €» (para respuestas del MCP; la UI usa `formatAmount` de `@muninn/ui`). Con `en`, «€1,284.30»:
 * para los textos que lee el usuario en inglés (avisos push, informe, resúmenes del asistente).
 */
export const formatEuros = (cents: number, locale: DataLocale = 'es') =>
  euroFormat[locale].format(cents / 100)

export interface FinanceContext {
  store: Store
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
  /** Idioma de lo que se crea por defecto (las categorías de serie). */
  dataLocale?: () => Promise<DataLocale>
  /** Lo que valen las cuentas de inversión con operaciones (ADR-0086); sin él, todas valen su saldo. */
  valuation?: () => Promise<Map<string, InvestAccountSummary>>
}

/** Finanzas (ADR-0037): cuentas con su saldo derivado, categorías y movimientos. Lo monta `createMuninn`. */
export function createFinance({
  store,
  nowIso,
  today,
  parse,
  log,
  dataLocale = async () => 'en',
  valuation = async () => new Map(),
}: FinanceContext) {
  const getAccountRow = async (id: string) => {
    const a = await store.financeAccounts.get(id)
    if (!a) throw new NotFoundError('Cuenta', id)
    return a
  }
  const getCategoryRow = async (id: string) => {
    const c = await store.financeCategories.get(id)
    if (!c) throw new NotFoundError('Categoría', id)
    return c
  }
  const getTransaction = async (id: string) => {
    const t = await store.transactions.get(id)
    if (!t) throw new NotFoundError('Movimiento', id)
    return t
  }

  /** Persiste el rebalanceo si dos dispositivos generaron la misma clave (como `place` en el servicio). */
  async function place(
    collection: 'financeAccounts' | 'financeCategories',
    siblings: { id: string; position: string }[],
    index?: number,
  ) {
    const { position, rebalance } = positionAt(siblings, index)
    if (rebalance) {
      for (const r of rebalance) await store[collection].update(r.id, { position: r.position })
    }
    return position
  }

  // ─── Cuentas ───────────────────────────────────────────────────────────────

  async function balances() {
    return new Map((await store.accountTotals()).map((t) => [t.accountId, t.net]))
  }

  const withBalance = (
    a: FinanceAccount,
    nets: Map<string, number>,
    values: Map<string, InvestAccountSummary> = new Map(),
  ): AccountWithBalance => {
    const balance = a.initialBalance + (nets.get(a.id) ?? 0)
    const v = a.kind === 'investment' ? values.get(a.id) : undefined
    if (!v) return { ...a, balance, value: balance }
    return {
      ...a,
      balance,
      value: v.value,
      investment: {
        contributed: v.contributed,
        cash: v.cash,
        positionsValue: v.positionsValue,
        gain: v.gain,
        gainPct: v.gainPct,
      },
    }
  }

  /** Solo se valora la cartera si hay alguna cuenta de inversión entre las pedidas. */
  const valuesFor = (rows: FinanceAccount[]) =>
    rows.some((a) => a.kind === 'investment') ? valuation() : Promise.resolve(new Map())

  async function listAccounts(opts: { includeArchived?: boolean; kinds?: AccountKind[] } = {}) {
    const [rows, nets] = await Promise.all([store.financeAccounts.list(opts), balances()])
    const values = await valuesFor(rows)
    return rows.map((a) => withBalance(a, nets, values))
  }

  async function getAccount(id: string) {
    const [row, nets] = await Promise.all([getAccountRow(id), balances()])
    return withBalance(row, nets, await valuesFor([row]))
  }

  async function createAccount(input: CreateAccountInput) {
    const data = parse(createAccountInput, input)
    const siblings = await store.financeAccounts.list({ includeArchived: true })
    const account = await store.financeAccounts.insert({
      name: data.name,
      kind: data.kind,
      color: data.color ?? 'blue',
      initialBalance: data.initialBalance ?? 0,
      goal: data.goal ?? null,
      currency: 'EUR',
      position: await place('financeAccounts', siblings),
      archivedAt: null,
    })
    await log('account', account.id, 'created', null, { name: account.name, kind: account.kind })
    return withBalance(account, new Map())
  }

  async function updateAccount(id: string, input: UpdateAccountInput) {
    const patch = parse(updateAccountInput, input)
    const before = await getAccountRow(id)
    if (patch.kind && patch.kind !== before.kind && before.kind === 'investment') {
      const trades = await store.investTrades.list({
        accountId: id,
        includeArchived: true,
        limit: 1,
      })
      if (trades.length > 0) {
        throw new ValidationError(
          'Una cuenta con operaciones de inversión no puede cambiar de tipo',
        )
      }
    }
    await store.financeAccounts.update(id, patch)
    await log('account', id, 'updated', null, patch)
    return getAccount(id)
  }

  async function moveAccount(id: string, index: number) {
    await getAccountRow(id)
    const siblings = (await store.financeAccounts.list({})).filter((a) => a.id !== id)
    await store.financeAccounts.update(id, {
      position: await place('financeAccounts', siblings, index),
    })
    return getAccount(id)
  }

  /** Deja de verse; sus movimientos siguen ahí (y cuentan para la otra cuenta de un traspaso). */
  async function archiveAccount(id: string) {
    const a = await getAccountRow(id)
    await store.financeAccounts.update(id, { archivedAt: nowIso() })
    await log('account', id, 'archived', null, { name: a.name })
    return getAccount(id)
  }

  async function restoreAccount(id: string) {
    const a = await getAccountRow(id)
    await store.financeAccounts.update(id, { archivedAt: null })
    await log('account', id, 'restored', null, { name: a.name })
    return getAccount(id)
  }

  // ─── Categorías ────────────────────────────────────────────────────────────

  let seeding: Promise<void> | null = null

  /**
   * Siembra las de serie si el usuario no tiene ninguna (ni archivada). Si otro dispositivo las sembró a la vez,
   * el índice único `(owner_id, key)` rechaza las repetidas y se ignora (ADR-0037).
   */
  function ensureDefaults() {
    seeding ??= (async () => {
      if ((await store.financeCategories.list({ includeArchived: true })).length > 0) return
      const categories = defaultCategories(await dataLocale())
      const positions = positionsFor(categories.length)
      for (const [i, c] of categories.entries()) {
        try {
          await store.financeCategories.insert({
            name: c.name,
            kind: c.kind,
            color: c.color,
            key: c.key,
            groupId: null,
            incomeRole: null,
            position: positions[i] as string,
            archivedAt: null,
          })
        } catch {
          // Ya estaba (otro dispositivo): la lista que sigue la trae.
        }
      }
    })().finally(() => {
      seeding = null
    })
    return seeding
  }

  async function listCategories(opts: { kind?: CategoryKind; includeArchived?: boolean } = {}) {
    await ensureDefaults()
    return store.financeCategories.list(opts)
  }

  async function createCategory(input: CreateCategoryInput) {
    const data = parse(createCategoryInput, input)
    if (data.incomeRole && data.kind !== 'income') {
      throw new ValidationError('Solo las categorías de ingresos tienen papel en el reparto')
    }
    await ensureDefaults()
    const siblings = await store.financeCategories.list({ includeArchived: true })
    const category = await store.financeCategories.insert({
      name: data.name,
      kind: data.kind,
      color: data.color ?? 'gray',
      key: null,
      groupId: null,
      incomeRole: data.incomeRole ?? null,
      position: await place('financeCategories', siblings),
      archivedAt: null,
    })
    await log('category', category.id, 'created', null, {
      name: category.name,
      kind: category.kind,
    })
    return category
  }

  async function updateCategory(id: string, input: UpdateCategoryInput) {
    const patch = parse(updateCategoryInput, input)
    const before = await getCategoryRow(id)
    if (patch.incomeRole && before.kind !== 'income') {
      throw new ValidationError('Solo las categorías de ingresos tienen papel en el reparto')
    }
    if (patch.groupId) {
      if (before.kind !== 'expense') {
        throw new ValidationError('Solo las categorías de gastos van en un grupo')
      }
      const group = await store.financeGroups.get(patch.groupId)
      if (!group) throw new NotFoundError('Grupo', patch.groupId)
      if (group.archivedAt) throw new ValidationError(`El grupo «${group.name}» está archivado`)
    }
    const category = await store.financeCategories.update(id, patch)
    await log('category', id, 'updated', null, patch)
    return category
  }

  /** `index` cuenta las demás categorías activas de su tipo (0 = la primera de gastos o de ingresos). */
  async function moveCategory(id: string, index: number) {
    const c = await getCategoryRow(id)
    const siblings = (await store.financeCategories.list({ kind: c.kind })).filter(
      (s) => s.id !== id,
    )
    return store.financeCategories.update(id, {
      position: await place('financeCategories', siblings, index),
    })
  }

  /** Deja de ofrecerse en el alta; sus movimientos la siguen nombrando. */
  async function archiveCategory(id: string) {
    const c = await getCategoryRow(id)
    const archived = await store.financeCategories.update(id, { archivedAt: nowIso() })
    await log('category', id, 'archived', null, { name: c.name })
    return archived
  }

  async function restoreCategory(id: string) {
    const c = await getCategoryRow(id)
    const restored = await store.financeCategories.update(id, { archivedAt: null })
    await log('category', id, 'restored', null, { name: c.name })
    return restored
  }

  // ─── Movimientos ───────────────────────────────────────────────────────────

  async function listTransactions(query: TransactionQuery = {}) {
    const { month, ...q } = parse(transactionQuery, query)
    const range = month ? monthRange(month) : null
    // `month` y `from`/`to` juntos: la intersección.
    const from = [range?.from, q.from].filter(Boolean).sort().at(-1)
    const to = [range?.to, q.to].filter(Boolean).sort().at(0)
    return store.transactions.list({ ...q, from, to })
  }

  /**
   * Comprueba un movimiento entero (el nuevo o el resultado de aplicar un cambio). Solo exige que cuentas y
   * categoría no estén archivadas si se eligen ahora (`fresh`): editar un movimiento antiguo no obliga a cambiarlas.
   */
  async function checkTransaction(
    t: Pick<Transaction, 'kind' | 'accountId' | 'toAccountId' | 'categoryId'>,
    fresh: { account: boolean; toAccount: boolean; category: boolean },
  ) {
    const account = await getAccountRow(t.accountId)
    if (fresh.account && account.archivedAt) {
      throw new ValidationError(`La cuenta «${account.name}» está archivada`)
    }
    if (t.kind === 'transfer') {
      if (!t.toAccountId) throw new ValidationError('Un traspaso necesita la cuenta de destino')
      if (t.toAccountId === t.accountId) {
        throw new ValidationError('El traspaso tiene que ir a otra cuenta')
      }
      const to = await getAccountRow(t.toAccountId)
      if (fresh.toAccount && to.archivedAt) {
        throw new ValidationError(`La cuenta «${to.name}» está archivada`)
      }
      if (t.categoryId) throw new ValidationError('Un traspaso no lleva categoría')
    } else if (t.toAccountId) {
      throw new ValidationError('Solo los traspasos tienen cuenta de destino')
    }
    if (t.categoryId) {
      const category = await getCategoryRow(t.categoryId)
      if (category.kind !== t.kind) {
        throw new ValidationError(
          `«${category.name}» es una categoría de ${category.kind === 'expense' ? 'gastos' : 'ingresos'}`,
        )
      }
      if (fresh.category && category.archivedAt) {
        throw new ValidationError(`La categoría «${category.name}» está archivada`)
      }
    }
  }

  /** Un ingreso puede devolver un gasto (ADR-0091). El enlace solo se comprueba al ponerlo. */
  async function checkRefund(t: Pick<Transaction, 'kind' | 'refundOf'>, fresh: boolean) {
    if (!t.refundOf) return
    if (t.kind !== 'income') throw new ValidationError('Solo un ingreso puede devolver un gasto')
    if (!fresh) return
    const expense = await getTransaction(t.refundOf)
    if (expense.kind !== 'expense') throw new ValidationError('Solo se devuelve un gasto')
    if (expense.archivedAt) throw new ValidationError('Ese gasto está archivado')
  }

  const txPayload = (t: Transaction) => ({
    kind: t.kind,
    amount: t.amount,
    concept: t.concept,
    date: t.date,
  })

  async function createTransaction(input: CreateTransactionInput) {
    const data = parse(createTransactionInput, input)
    const row = {
      kind: data.kind,
      amount: data.amount,
      date: data.date ?? today(),
      accountId: data.accountId,
      toAccountId: data.kind === 'transfer' ? (data.toAccountId ?? null) : null,
      categoryId: data.categoryId ?? null,
      concept: data.concept ?? '',
      note: data.note ?? '',
      subscriptionId: data.subscriptionId ?? null,
      refundOf: data.refundOf ?? null,
      archivedAt: null,
    }
    if (data.kind !== 'transfer' && data.toAccountId) {
      throw new ValidationError('Solo los traspasos tienen cuenta de destino')
    }
    await checkTransaction(row, { account: true, toAccount: true, category: true })
    await checkRefund(row, true)
    if (row.subscriptionId && !(await store.financeSubscriptions.get(row.subscriptionId))) {
      throw new NotFoundError('Suscripción', row.subscriptionId)
    }
    const tx = await store.transactions.insert(row)
    await log('transaction', tx.id, 'created', null, txPayload(tx))
    return tx
  }

  /**
   * Cambiar el tipo arrastra lo que deja de encajar: a traspaso, se quita la categoría; desde traspaso, el destino; y
   * una categoría del otro tipo se quita si no se elige otra en el mismo cambio. Lo que deja de ser ingreso deja de devolver.
   */
  async function updateTransaction(id: string, input: UpdateTransactionInput) {
    const patch = parse(updateTransactionInput, input)
    const before = await getTransaction(id)
    const next = {
      ...before,
      ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    }
    if (patch.kind && patch.kind !== before.kind) {
      if (next.kind !== 'income' && patch.refundOf === undefined) next.refundOf = null
      if (next.kind === 'transfer' && patch.categoryId === undefined) next.categoryId = null
      if (next.kind !== 'transfer' && patch.toAccountId === undefined) next.toAccountId = null
      if (next.kind !== 'transfer' && patch.categoryId === undefined && next.categoryId) {
        const category = await store.financeCategories.get(next.categoryId)
        if (category?.kind !== next.kind) next.categoryId = null
      }
    }
    await checkTransaction(next, {
      account: next.accountId !== before.accountId,
      toAccount: next.toAccountId !== before.toAccountId,
      category: next.categoryId !== before.categoryId,
    })
    await checkRefund(next, next.refundOf !== before.refundOf)
    const fields = (
      [
        'kind',
        'amount',
        'date',
        'accountId',
        'toAccountId',
        'categoryId',
        'concept',
        'note',
        'refundOf',
      ] as const
    ).filter((k) => next[k] !== before[k])
    if (fields.length === 0) return before
    const tx = await store.transactions.update(
      id,
      Object.fromEntries(fields.map((k) => [k, next[k]])),
    )
    await log('transaction', id, 'updated', null, { ...txPayload(tx), fields })
    return tx
  }

  /** Deja de contar para el saldo y los informes. «Deshacer» es `restore`. */
  async function archiveTransaction(id: string) {
    const t = await getTransaction(id)
    const archived = await store.transactions.update(id, { archivedAt: nowIso() })
    await log('transaction', id, 'archived', null, txPayload(t))
    return archived
  }

  async function restoreTransaction(id: string) {
    const t = await getTransaction(id)
    const restored = await store.transactions.update(id, { archivedAt: null })
    await log('transaction', id, 'restored', null, txPayload(t))
    return restored
  }

  /**
   * Los gastos que puede devolver un ingreso, el más probable primero (ADR-0091). Vale para uno guardado (`id`) o para
   * uno que se está escribiendo. Solo sugiere: se enlaza con `refundOf`.
   */
  async function suggestRefunds(
    income: { id?: string; amount: number; date?: string; concept?: string },
    opts: { limit?: number } = {},
  ): Promise<RefundSuggestion[]> {
    const date = income.date ?? today()
    const [expenses, refunds] = await Promise.all([
      store.transactions.list({
        kinds: ['expense'],
        from: addDays(date, -REFUND_LOOKBACK_DAYS),
        to: addDays(date, REFUND_LOOKAHEAD_DAYS),
      }),
      store.transactions.list({ refunds: true }),
    ])
    const { netCost } = planLedger({
      list: expenses,
      // La que se está enlazando no se descuenta a sí misma.
      refunds: refunds.filter((r) => r.id !== income.id),
      categories: new Map(),
      cutoffDay: null,
    })
    return rankRefunds(
      { amount: income.amount, date, concept: income.concept ?? '' },
      expenses.map((expense) => ({ expense, remaining: netCost(expense) })),
    ).slice(0, opts.limit ?? 5)
  }

  const transactions = {
    suggestRefunds,
    list: listTransactions,
    get: getTransaction,
    create: createTransaction,
    update: updateTransaction,
    archive: archiveTransaction,
    restore: restoreTransaction,
  }

  return {
    report: createFinanceReport({ store, parse }),
    plan: createFinancePlan({ store, nowIso, today, parse, log, dataLocale }, listCategories),
    subscriptions: createSubscriptions({ store, nowIso, today, parse, log }, transactions),
    accounts: {
      list: listAccounts,
      get: getAccount,
      create: createAccount,
      update: updateAccount,
      move: moveAccount,
      archive: archiveAccount,
      restore: restoreAccount,
    },
    categories: {
      list: listCategories,
      create: createCategory,
      update: updateCategory,
      move: moveCategory,
      archive: archiveCategory,
      restore: restoreCategory,
    },
    transactions,
  }
}

export type Finance = ReturnType<typeof createFinance>
