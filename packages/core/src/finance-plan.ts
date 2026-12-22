import type { DataLocale } from './defaults'
import { ValidationError } from './errors'
import type { FinanceContext } from './finance'
import { positionsFor } from './ordering'
import {
  type FinanceCategory,
  type FinanceColor,
  type FinanceGroup,
  type FinancePreferences,
  financeColor,
  financePreferences,
  type IncomeRole,
  type SavePlanInput,
  savePlanInput,
  type Transaction,
} from './schemas'
import { NotFoundError } from './store'
import { daysBetween } from './subscriptions'

// Reparto de la nómina (ADR-0091): papeles de los ingresos, devoluciones, grupos con objetivo y plantillas.

/** El papel de una categoría de ingreso: el elegido o, sin elegir, la nómina es la base y las demás van aparte. */
export const incomeRoleOf = (c: Pick<FinanceCategory, 'key' | 'incomeRole'>): IncomeRole =>
  c.incomeRole ?? (c.key === 'salary' ? 'base' : 'other')

export const DEFAULT_SALARY_CUTOFF = 25

/** La preferencia `finance` de la cuenta; si falta o no se entiende, la de por defecto. */
export const financePrefs = (
  preferences: Record<string, unknown> | undefined,
): FinancePreferences =>
  financePreferences.safeParse(preferences?.finance).data ?? {
    salaryCutoffDay: DEFAULT_SALARY_CUTOFF,
  }

/** El mes en el que cuenta una nómina: desde el día de corte, el siguiente. */
export function salaryMonth(date: string, cutoffDay: number | null) {
  const month = date.slice(0, 7)
  if (cutoffDay === null || Number(date.slice(8, 10)) < cutoffDay) return month
  const [y, m] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7)
}

/** Un grupo en el reparto de un mes. Importes en céntimos. */
export interface PlanGroup {
  /** `null`: las categorías sin grupo. */
  groupId: string | null
  name: string
  color: string
  /** Coste neto: lo gastado menos lo que te devolvieron. */
  amount: number
  /** Parte de la nómina, de 0 a 1; `null` sin nómina. */
  share: number | null
  /** Objetivo en % (entero); `null` en «Sin grupo». */
  target: number | null
  /** El objetivo en céntimos. */
  targetAmount: number | null
  /** Lo que queda hasta el objetivo; negativo si te has pasado. */
  left: number | null
}

export interface MonthPlan {
  /** La nómina del mes, el 100 %; `null` si no hay ninguna conocida. */
  base: number | null
  /** El mes al que pertenece esa nómina. */
  baseMonth: string | null
  /** La del mes aún no ha llegado y se usa la última conocida. */
  estimated: boolean
  /** Coste neto de todos los gastos del mes. */
  cost: number
  /** Los grupos del plan, en su orden, y al final «Sin grupo» si tuvo gasto. */
  groups: PlanGroup[]
  /** Hay grupos: hay plan. */
  hasPlan: boolean
  /** Lo que te quedas: la base menos el coste. Su objetivo es un mínimo: lo que falta hasta 100. */
  keep: {
    amount: number
    share: number
    target: number | null
    targetAmount: number | null
    /** Lo que sobra por encima del mínimo; negativo si no llegas. */
    left: number | null
  } | null
  /** Ingresos que no son la base ni devoluciones, y lo que sobró de las devoluciones. */
  otherIncome: number
  /** Ingresos por revisar: pueden ser la devolución de un gasto. */
  review: { amount: number; items: Transaction[] }
}

/**
 * Las devoluciones y la base ya resueltas para un conjunto de movimientos. `refunds` son las devoluciones de esos
 * gastos, de cualquier fecha; `expenses`, además, los gastos de otros meses que devuelve algún ingreso de `list`.
 */
export function planLedger(input: {
  list: Transaction[]
  refunds: Transaction[]
  expenses?: Transaction[]
  /** Nóminas anteriores a `list`, para la última conocida. */
  earlier?: Transaction[]
  categories: Map<string, FinanceCategory>
  cutoffDay: number | null
}) {
  const live = input.list.filter((t) => !t.archivedAt)
  const expenses = new Map(
    [...live, ...(input.expenses ?? [])]
      .filter((t) => t.kind === 'expense' && !t.archivedAt)
      .map((t) => [t.id, t]),
  )
  const refunded = new Map<string, number>()
  for (const r of new Map([...live, ...input.refunds].map((t) => [t.id, t])).values()) {
    if (r.archivedAt || r.kind !== 'income' || !r.refundOf || !expenses.has(r.refundOf)) continue
    refunded.set(r.refundOf, (refunded.get(r.refundOf) ?? 0) + r.amount)
  }

  const isRefund = (t: Transaction) =>
    t.kind === 'income' && t.refundOf !== null && expenses.has(t.refundOf)
  /** Lo que costó de verdad: nunca baja de cero. */
  const netCost = (t: Transaction) => Math.max(0, t.amount - (refunded.get(t.id) ?? 0))
  const surplus = (t: Transaction) => Math.max(0, (refunded.get(t.id) ?? 0) - t.amount)
  const roleOf = (t: Transaction): IncomeRole => {
    const c = t.categoryId ? input.categories.get(t.categoryId) : undefined
    return c ? incomeRoleOf(c) : 'other'
  }

  const bases = new Map<string, number>()
  for (const t of new Map([...live, ...(input.earlier ?? [])].map((x) => [x.id, x])).values()) {
    if (t.archivedAt || t.kind !== 'income' || isRefund(t) || roleOf(t) !== 'base') continue
    const month = salaryMonth(t.date, input.cutoffDay)
    bases.set(month, (bases.get(month) ?? 0) + t.amount)
  }
  const baseMonths = [...bases.keys()].sort()

  const inMonth = (month: string) => live.filter((t) => t.date.slice(0, 7) === month)

  return {
    netCost,
    /** La nómina de un mes o, si aún no hay, la última anterior. */
    baseFor(month: string) {
      const baseMonth = baseMonths.filter((m) => m <= month).at(-1)
      return baseMonth === undefined
        ? null
        : {
            amount: bases.get(baseMonth) as number,
            month: baseMonth,
            estimated: baseMonth !== month,
          }
    },
    cost: (month: string) =>
      inMonth(month).reduce((s, t) => s + (t.kind === 'expense' ? netCost(t) : 0), 0),
    otherIncome: (month: string) =>
      inMonth(month).reduce((s, t) => {
        if (t.kind === 'expense') return s + surplus(t)
        return t.kind === 'income' && !isRefund(t) && roleOf(t) === 'other' ? s + t.amount : s
      }, 0),
    review: (month: string) =>
      inMonth(month).filter((t) => t.kind === 'income' && !isRefund(t) && roleOf(t) === 'review'),
  }
}

export type PlanLedger = ReturnType<typeof planLedger>

/** El reparto de un mes. */
export function monthPlan(
  month: string,
  ledger: PlanLedger,
  list: Transaction[],
  categories: Map<string, FinanceCategory>,
  groups: FinanceGroup[],
): MonthPlan {
  const base = ledger.baseFor(month)
  const cost = ledger.cost(month)
  const active = groups.filter((g) => !g.archivedAt)
  const ids = new Set(active.map((g) => g.id))
  const spend = new Map<string | null, number>()
  for (const t of list) {
    if (t.archivedAt || t.kind !== 'expense' || t.date.slice(0, 7) !== month) continue
    const g = categories.get(t.categoryId ?? '')?.groupId ?? null
    const key = g && ids.has(g) ? g : null
    spend.set(key, (spend.get(key) ?? 0) + ledger.netCost(t))
  }
  const shareOf = (n: number) => (base ? n / base.amount : null)
  const targetCents = (pct: number) => (base ? Math.round((base.amount * pct) / 100) : null)

  const rows: PlanGroup[] = active.map((g) => {
    const amount = spend.get(g.id) ?? 0
    const targetAmount = targetCents(g.targetPct)
    return {
      groupId: g.id,
      name: g.name,
      color: g.color,
      amount,
      share: shareOf(amount),
      target: g.targetPct,
      targetAmount,
      left: targetAmount === null ? null : targetAmount - amount,
    }
  })
  const loose = spend.get(null) ?? 0
  if (loose > 0) {
    rows.push({
      groupId: null,
      name: 'Sin grupo',
      color: 'gray',
      amount: loose,
      share: shareOf(loose),
      target: null,
      targetAmount: null,
      left: null,
    })
  }

  const hasPlan = active.length > 0
  const keepPct = hasPlan ? Math.max(0, 100 - active.reduce((s, g) => s + g.targetPct, 0)) : null
  const keepTarget = keepPct === null ? null : targetCents(keepPct)
  const review = ledger.review(month)
  return {
    base: base?.amount ?? null,
    baseMonth: base?.month ?? null,
    estimated: base?.estimated ?? false,
    cost,
    groups: rows,
    hasPlan,
    keep: base
      ? {
          amount: base.amount - cost,
          share: (base.amount - cost) / base.amount,
          target: keepPct,
          targetAmount: keepTarget,
          left: keepTarget === null ? null : base.amount - cost - keepTarget,
        }
      : null,
    otherIncome: ledger.otherIncome(month),
    review: { amount: review.reduce((s, t) => s + t.amount, 0), items: review },
  }
}

// ─── Plantillas ──────────────────────────────────────────────────────────────

export type PlanTemplateKey = 'goals' | 'fifty_thirty_twenty' | 'scratch'

const TEMPLATES: Record<
  PlanTemplateKey,
  { name: Record<DataLocale, string>; color: FinanceColor; targetPct: number; keys: string[] }[]
> = {
  goals: [
    {
      name: { en: 'Fixed costs', es: 'Gastos fijos' },
      color: 'blue',
      targetPct: 30,
      keys: ['housing', 'groceries', 'transport', 'health', 'subscriptions'],
    },
    {
      name: { en: 'Leisure', es: 'Ocio' },
      color: 'pink',
      targetPct: 10,
      keys: ['leisure', 'restaurants'],
    },
    {
      name: { en: 'Learning and gifts', es: 'Formación y regalos' },
      color: 'violet',
      targetPct: 10,
      keys: [],
    },
  ],
  fifty_thirty_twenty: [
    {
      name: { en: 'Needs', es: 'Necesidades' },
      color: 'blue',
      targetPct: 50,
      keys: ['housing', 'groceries', 'transport', 'health'],
    },
    {
      name: { en: 'Wants', es: 'Deseos' },
      color: 'pink',
      targetPct: 30,
      keys: ['subscriptions', 'restaurants', 'leisure', 'other_expense'],
    },
  ],
  scratch: [],
}

export const PLAN_TEMPLATES = Object.keys(TEMPLATES) as PlanTemplateKey[]

/** Los grupos de una plantilla, con las categorías de serie ya colocadas. Es un borrador: no guarda nada. */
export const planTemplate = (
  key: PlanTemplateKey,
  categories: Pick<FinanceCategory, 'id' | 'key' | 'kind'>[],
  locale: DataLocale,
) =>
  TEMPLATES[key].map((g) => ({
    name: g.name[locale],
    color: g.color,
    targetPct: g.targetPct,
    categoryIds: categories
      .filter((c) => c.kind === 'expense' && c.key !== null && g.keys.includes(c.key))
      .map((c) => c.id),
  }))

// ─── Sugerencias de devolución ───────────────────────────────────────────────

export interface RefundSuggestion {
  expense: Transaction
  /** Lo que queda por devolver de ese gasto. */
  remaining: number
}

const STOP_WORDS = new Set(
  'bizum transferencia transfer pago payment recibido received para from with por con del los las una the and'.split(
    ' ',
  ),
)
const wordsOf = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 2 && !STOP_WORDS.has(w)),
  )

/** Cuántos días antes (y después: hay quien paga por adelantado) del ingreso se busca el gasto. */
export const REFUND_LOOKBACK_DAYS = 60
export const REFUND_LOOKAHEAD_DAYS = 14

/**
 * Gastos que puede devolver un ingreso, el más probable primero: por palabras comunes del concepto, porque el importe
 * quepa en lo que queda por devolver y por cercanía de fecha. Solo sugiere: enlaza la persona.
 */
export function rankRefunds(
  income: Pick<Transaction, 'amount' | 'date' | 'concept'>,
  candidates: RefundSuggestion[],
): RefundSuggestion[] {
  const words = wordsOf(income.concept)
  const score = ({ expense, remaining }: RefundSuggestion) => {
    const common = [...wordsOf(expense.concept)].filter((w) => words.has(w)).length
    const days = Math.abs(daysBetween(expense.date, income.date))
    return (
      Math.min(common, 2) * 2 +
      (income.amount <= remaining ? 1 : 0) +
      Math.max(0, 1 - days / REFUND_LOOKBACK_DAYS) -
      // Lo normal es que te devuelvan algo ya pagado.
      (expense.date > income.date ? 0.5 : 0)
    )
  }
  return candidates
    .filter((c) => c.remaining > 0)
    .map((c) => ({ c, s: score(c) }))
    .sort((a, b) => b.s - a.s || (a.c.expense.date < b.c.expense.date ? 1 : -1))
    .map(({ c }) => c)
}

// ─── Guardar el plan ─────────────────────────────────────────────────────────

export type PlanGroupWithCategories = FinanceGroup & { categoryIds: string[] }

export function createFinancePlan(
  { store, nowIso, parse, log, dataLocale = async () => 'en' }: FinanceContext,
  listCategories: (opts: { includeArchived?: boolean }) => Promise<FinanceCategory[]>,
) {
  /** Los grupos en su orden, con sus categorías (también las archivadas: guardar el plan no las suelta). */
  async function get(): Promise<PlanGroupWithCategories[]> {
    const [groups, categories] = await Promise.all([
      store.financeGroups.list({}),
      listCategories({ includeArchived: true }),
    ])
    return groups.map((g) => ({
      ...g,
      categoryIds: categories.filter((c) => c.groupId === g.id).map((c) => c.id),
    }))
  }

  const asInput = (groups: PlanGroupWithCategories[]): SavePlanInput => ({
    groups: groups.map((g) => ({
      id: g.id,
      name: g.name,
      color: financeColor.safeParse(g.color).data,
      targetPct: g.targetPct,
      categoryIds: g.categoryIds,
    })),
  })

  /**
   * Deja el plan como se pide. `previous` es el de antes, listo para volver a guardarlo: así «Deshacer» recupera los
   * grupos archivados con su mismo id.
   */
  async function save(input: SavePlanInput) {
    const { groups } = parse(savePlanInput, input)
    const total = groups.reduce((s, g) => s + g.targetPct, 0)
    if (total > 100) throw new ValidationError(`Los objetivos suman ${total} %: como mucho, 100`)
    const [all, categories] = await Promise.all([
      store.financeGroups.list({ includeArchived: true }),
      listCategories({ includeArchived: true }),
    ])
    const byId = new Map(all.map((g) => [g.id, g]))
    const categoryById = new Map(categories.map((c) => [c.id, c]))
    const seenGroups = new Set<string>()
    const seen = new Set<string>()
    for (const g of groups) {
      if (g.id) {
        if (!byId.has(g.id)) throw new NotFoundError('Grupo', g.id)
        if (seenGroups.has(g.id)) throw new ValidationError(`«${g.name}» está repetido en el plan`)
        seenGroups.add(g.id)
      }
      for (const cid of g.categoryIds ?? []) {
        const c = categoryById.get(cid)
        if (!c) throw new NotFoundError('Categoría', cid)
        if (c.kind !== 'expense') {
          throw new ValidationError(`«${c.name}» es una categoría de ingresos: no va en un grupo`)
        }
        if (seen.has(cid)) throw new ValidationError(`«${c.name}» está en dos grupos`)
        seen.add(cid)
      }
    }
    const previous = asInput(await get())

    const positions = positionsFor(groups.length)
    const groupOf = new Map<string, string>()
    for (const [i, g] of groups.entries()) {
      const before = g.id ? byId.get(g.id) : undefined
      const row = {
        name: g.name,
        color: g.color ?? before?.color ?? 'gray',
        targetPct: g.targetPct,
        position: positions[i] as string,
        archivedAt: null,
      }
      let id = g.id
      if (!id || !before) {
        id = (await store.financeGroups.insert(row)).id
        await log('finance_group', id, 'created', null, { name: g.name, targetPct: g.targetPct })
      } else if ((Object.keys(row) as (keyof typeof row)[]).some((k) => row[k] !== before[k])) {
        await store.financeGroups.update(id, row)
        await log('finance_group', id, before.archivedAt ? 'restored' : 'updated', null, {
          name: g.name,
          targetPct: g.targetPct,
        })
      }
      for (const cid of g.categoryIds ?? []) groupOf.set(cid, id)
    }
    for (const c of categories) {
      const next = groupOf.get(c.id) ?? null
      if (c.kind === 'expense' && c.groupId !== next) {
        await store.financeCategories.update(c.id, { groupId: next })
      }
    }
    for (const g of all) {
      if (g.archivedAt || seenGroups.has(g.id)) continue
      await store.financeGroups.update(g.id, { archivedAt: nowIso() })
      await log('finance_group', g.id, 'archived', null, { name: g.name })
    }
    return { groups: await get(), previous }
  }

  /** Aplica una plantilla en el idioma de la cuenta. */
  async function applyTemplate(key: PlanTemplateKey) {
    const [categories, locale] = await Promise.all([listCategories({}), dataLocale()])
    return save({ groups: planTemplate(key, categories, locale) })
  }

  return { get, save, applyTemplate }
}
