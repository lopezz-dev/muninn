import type { z } from 'zod'
import { accountGroup, monthRange, shiftMonth } from './finance'
import { financePrefs, type MonthPlan, monthPlan, planLedger } from './finance-plan'
import { type FinanceAccount, type FinanceCategory, monthKey, type Transaction } from './schemas'
import type { Store } from './store'

/** Totales de un mes, en céntimos (ADR-0037). */
export interface MonthTotals {
  month: string
  income: number
  expenses: number
  /**
   * Variación neta de las cuentas de ahorro en el mes (ADR-0089): ingresos que entran − gastos que salen ± traspasos con
   * otros grupos. Negativa si la hucha bajó.
   */
  savings: number
  /** Lo mismo con las cuentas de inversión: lo aportado, no lo que sube o baja la cartera (ADR-0086). */
  investment: number
  /** Lo mismo con las cuentas del día a día. Siempre ingresos − gastos = libre + ahorro + inversión. */
  free: number
}

/** Un mes con su tasa de ahorro (ADR-0091). */
export interface MonthSummary extends MonthTotals {
  /** (nómina − coste neto) / nómina: lo mismo que «Te quedas». Negativa si gastaste más; `null` sin nómina conocida. */
  savingsRate: number | null
}

export interface CategorySpend {
  /** `null`: gastos sin categoría. */
  categoryId: string | null
  name: string
  color: string
  /** Coste neto: lo gastado menos lo que te devolvieron. */
  amount: number
  /** Lo mismo el mes anterior. */
  previous: number
  /** Parte de la nómina, de 0 a 1; `null` sin nómina conocida. */
  share: number | null
}

export interface MonthReport extends MonthSummary {
  previous: MonthSummary
  /** El reparto de la nómina frente al plan (ADR-0091). */
  plan: MonthPlan
  /** Gasto por categoría, de mayor a menor (las que tuvieron gasto este mes o el anterior). */
  byCategory: CategorySpend[]
  /** Ingresos, gastos y tasa de ahorro de los últimos `months` meses, del más antiguo al pedido. */
  history: Pick<MonthSummary, 'month' | 'income' | 'expenses' | 'savingsRate'>[]
}

/**
 * Suma un mes con las reglas de ADR-0089: ingresos y gastos por su tipo; ahorro, inversión y libre como la variación
 * neta de las cuentas de cada grupo (un ingreso suma a su grupo, un gasto resta y un traspaso pasa de un grupo a otro;
 * entre dos cuentas del mismo grupo no cambia nada). Da igual en qué cuenta entre la nómina.
 */
export function totalsOf(
  month: string,
  list: Transaction[],
  accounts: Map<string, Pick<FinanceAccount, 'kind'>>,
): MonthTotals {
  let income = 0
  let expenses = 0
  const net = { liquid: 0, savings: 0, investment: 0 }
  const group = (id: string | null | undefined) =>
    accountGroup(accounts.get(id ?? '')?.kind ?? 'other')
  for (const t of list) {
    if (t.archivedAt || t.date.slice(0, 7) !== month) continue
    if (t.kind === 'income') {
      income += t.amount
      net[group(t.accountId)] += t.amount
    } else if (t.kind === 'expense') {
      expenses += t.amount
      net[group(t.accountId)] -= t.amount
    } else {
      net[group(t.accountId)] -= t.amount
      net[group(t.toAccountId)] += t.amount
    }
  }
  return {
    month,
    income,
    expenses,
    savings: net.savings,
    investment: net.investment,
    free: net.liquid,
  }
}

/** Panel mensual (bloque D de la F3): se calcula en el core para que la UI, el MCP y Jarvis digan lo mismo. */
export function createFinanceReport({
  store,
  parse,
}: {
  store: Store
  parse: <S extends z.ZodType>(schema: S, value: unknown) => z.output<S>
}) {
  async function month(input: string, opts: { months?: number } = {}): Promise<MonthReport> {
    const m = parse(monthKey, input)
    const months = Math.min(Math.max(opts.months ?? 6, 2), 24)
    const first = shiftMonth(m, -(months - 1))
    // Un mes más: la nómina de finales del anterior puede contar en el primero (día de corte).
    const start = monthRange(shiftMonth(first, -1)).from
    const [list, refunds, accounts, categories, groups, settings] = await Promise.all([
      store.transactions.list({ from: start, to: monthRange(m).to }),
      // De cualquier fecha: la devolución cuenta en el mes de su gasto.
      store.transactions.list({ refunds: true }),
      store.financeAccounts.list({ includeArchived: true }),
      store.financeCategories.list({ includeArchived: true }),
      store.financeGroups.list({}),
      store.settings.get(),
    ])
    const accountById = new Map(accounts.map((a) => [a.id, a]))
    const categoryById = new Map<string, FinanceCategory>(categories.map((c) => [c.id, c]))
    const prev = shiftMonth(m, -1)

    // Gastos de fuera del rango que devuelve algún ingreso de estos meses: sin ellos, contaría como otro ingreso.
    const known = new Set(list.map((t) => t.id))
    const missing = [
      ...new Set(list.flatMap((t) => (t.refundOf && !known.has(t.refundOf) ? [t.refundOf] : []))),
    ]
    const chunks: string[][] = []
    for (let i = 0; i < missing.length; i += 100) chunks.push(missing.slice(i, i + 100))
    const expenses = (
      await Promise.all(chunks.map((ids) => store.transactions.list({ ids })))
    ).flat()

    const ledgerWith = (earlier: Transaction[] = []) =>
      planLedger({
        list,
        refunds,
        expenses,
        earlier,
        categories: categoryById,
        cutoffDay: financePrefs(settings?.preferences).salaryCutoffDay,
      })
    let ledger = ledgerWith()
    // Sin nómina en todo el rango: se busca la última anterior. Es raro (un usuario nuevo o meses sin apuntar).
    if (!ledger.baseFor(m)) {
      const earlier = await store.transactions.list({ kinds: ['income'], to: start })
      ledger = ledgerWith(earlier.filter((t) => !t.refundOf))
    }

    const summary = (month: string): MonthSummary => {
      const base = ledger.baseFor(month)
      return {
        ...totalsOf(month, list, accountById),
        savingsRate: base ? (base.amount - ledger.cost(month)) / base.amount : null,
      }
    }
    const current = summary(m)
    const previous = summary(prev)
    const plan = monthPlan(m, ledger, list, categoryById, groups)

    const spend = new Map<string | null, { amount: number; previous: number }>()
    for (const t of list) {
      if (t.kind !== 'expense') continue
      const ym = t.date.slice(0, 7)
      if (ym !== m && ym !== prev) continue
      const row = spend.get(t.categoryId) ?? { amount: 0, previous: 0 }
      if (ym === m) row.amount += ledger.netCost(t)
      else row.previous += ledger.netCost(t)
      spend.set(t.categoryId, row)
    }
    const byCategory: CategorySpend[] = [...spend]
      .map(([categoryId, v]) => {
        const c = categoryId ? categoryById.get(categoryId) : undefined
        return {
          categoryId,
          name: c?.name ?? 'Sin categoría',
          color: c?.color ?? 'gray',
          amount: v.amount,
          previous: v.previous,
          share: plan.base ? v.amount / plan.base : null,
        }
      })
      .sort((a, b) => b.amount - a.amount || b.previous - a.previous)

    const history = Array.from({ length: months }, (_, i) => {
      const { month, income, expenses, savingsRate } = summary(shiftMonth(first, i))
      return { month, income, expenses, savingsRate }
    })

    return { ...current, previous, plan, byCategory, history }
  }

  return { month }
}
