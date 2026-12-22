import {
  type AccountWithBalance,
  accountKind,
  type CategoryKind,
  categoryKind,
  centsFromEuros,
  type FinanceCategory,
  financeColor,
  formatEuros,
  incomeRole,
  incomeRoleOf,
  type Muninn,
  monthlyCost,
  PLAN_TEMPLATES,
  type PlanGroupWithCategories,
  type PlanTemplateKey,
  type Subscription,
  subscriptionFrequency,
  type Transaction,
  transactionKind,
  ValidationError,
} from '@muninn/core'
import { z } from 'zod'
import { type AnyTool, defineTool, pickByName, say } from './define'
import { isoDate, limit } from './shapes'

const euros = z
  .union([z.string().min(1), z.number()])
  .describe('Importe en euros, positivo: 24.9, "24,90" o "1.284,30"')
const signedEuros = z
  .union([z.string().min(1), z.number()])
  .describe('Euros; puede ser negativo (una cuenta que empieza en descubierto)')
const accountRef = z
  .string()
  .min(1)
  .describe('Id de la cuenta o su nombre (no distingue mayúsculas)')
const categoryRef = z.string().min(1).describe('Id de la categoría o su nombre')
const subscriptionRef = z.string().min(1).describe('Id o nombre de la suscripción')
const refundRef = z
  .uuid()
  .describe(
    'Id del gasto que devuelve este ingreso (un Bizum por una cena a medias); solo en ingresos',
  )
const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .describe('Mes AAAA-MM')

const finance = { kind: 'finance' as const }

/** Euros con signo → céntimos (`centsFromEuros` solo admite positivos). */
function signedCents(value: string | number) {
  const text = String(value).trim()
  const negative = text.startsWith('-') || text.startsWith('−')
  const abs = text.replace(/^[-−]/, '')
  if (/^0+([.,]0+)?$/.test(abs)) return 0
  const cents = centsFromEuros(typeof value === 'number' ? Math.abs(value) : abs)
  return negative ? -cents : cents
}

/**
 * Cuentas y categorías de una llamada, leídas como mucho una vez cada una: resolver la cuenta, la de destino y la
 * categoría y luego nombrarlas en la salida eran hasta cinco lecturas seguidas (cada una, un viaje de red con Supabase).
 * Se crea uno por llamada a una herramienta, justo antes de escribir: no guarda nada entre llamadas.
 */
function financeLookup(app: Muninn) {
  let accounts: Promise<AccountWithBalance[]> | undefined
  let categories: Promise<FinanceCategory[]> | undefined
  const allAccounts = () => {
    if (!accounts) accounts = app.finance.accounts.list({ includeArchived: true })
    return accounts
  }
  const allCategories = () => {
    if (!categories) categories = app.finance.categories.list({ includeArchived: true })
    return categories
  }

  async function account(ref: string) {
    const all = await allAccounts()
    return pickByName(
      all,
      ref,
      () =>
        `No hay ninguna cuenta "${ref}". Cuentas: ${all.map((a) => `${a.name} (${a.kind})`).join(', ') || '(ninguna: créala con create_finance_account)'}`,
    )
  }

  /** La cuenta indicada o, sin ella, la de por defecto de un gasto o ingreso: la primera corriente sin archivar. */
  async function accountOrDefault(ref: string | undefined) {
    if (ref) return account(ref)
    const open = (await allAccounts()).filter((a) => !a.archivedAt)
    const found = open.find((a) => a.kind === 'checking') ?? open[0]
    if (!found) throw new ValidationError('No hay cuentas: crea una con create_finance_account')
    return found
  }

  /** Con `kind`, gana una categoría de ese tipo si hay dos con el mismo nombre. */
  async function category(ref: string, kind?: CategoryKind) {
    const all = await allCategories()
    const ordered = kind
      ? [...all.filter((c) => c.kind === kind), ...all.filter((c) => c.kind !== kind)]
      : all
    return pickByName(ordered, ref, () => {
      const options = all.filter((c) => !c.archivedAt && (!kind || c.kind === kind))
      return `No hay ninguna categoría "${ref}". Categorías: ${options.map((c) => c.name).join(', ')}`
    })
  }

  /** Movimientos con los nombres de cuenta y categoría, para que el modelo no tenga que cruzarlos. */
  async function out(rows: Transaction[]) {
    const [accountRows, categoryRows] = await Promise.all([allAccounts(), allCategories()])
    const accountName = new Map(accountRows.map((a) => [a.id, a.name]))
    const categoryName = new Map(categoryRows.map((c) => [c.id, c.name]))
    return rows.map((t) => ({
      ...t,
      amountText: formatEuros(t.amount),
      account: accountName.get(t.accountId) ?? null,
      toAccount: t.toAccountId ? (accountName.get(t.toAccountId) ?? null) : null,
      category: t.categoryId ? (categoryName.get(t.categoryId) ?? null) : null,
    }))
  }

  return { account, accountOrDefault, category, out }
}

async function resolveSubscription(app: Muninn, ref: string) {
  const all = await app.finance.subscriptions.list({ includeArchived: true })
  return pickByName(
    all,
    ref,
    () =>
      `No hay ninguna suscripción "${ref}". Suscripciones: ${all.map((x) => x.name).join(', ') || '(ninguna)'}`,
  )
}

const accountOut = (a: AccountWithBalance) => ({
  ...a,
  balanceText: formatEuros(a.balance),
  valueText: formatEuros(a.value),
  initialBalanceText: formatEuros(a.initialBalance),
  ...(a.investment
    ? {
        contributedText: formatEuros(a.investment.contributed),
        gainText: formatEuros(a.investment.gain),
      }
    : {}),
})

const subscriptionOut = (x: Subscription) => ({
  ...x,
  amountText: formatEuros(x.amount),
  monthlyCostText: formatEuros(monthlyCost(x)),
})

const percent = (share: number | null) => (share === null ? null : `${Math.round(share * 100)} %`)

const planOut = (groups: PlanGroupWithCategories[], categories: FinanceCategory[]) => {
  const names = new Map(categories.map((c) => [c.id, c.name]))
  return {
    groups: groups.map((g) => ({
      id: g.id,
      name: g.name,
      color: g.color,
      targetPct: g.targetPct,
      categories: g.categoryIds.map((id) => names.get(id) ?? id),
    })),
    keepTargetPct: groups.length ? 100 - groups.reduce((s, g) => s + g.targetPct, 0) : null,
    ungrouped: categories
      .filter((c) => c.kind === 'expense' && !c.archivedAt && !c.groupId)
      .map((c) => c.name),
  }
}

const kindName = {
  es: { expense: 'Gasto', income: 'Ingreso', transfer: 'Traspaso' },
  en: { expense: 'Expense', income: 'Income', transfer: 'Transfer' },
} as const

/**
 * Finanzas (ADR-0037, ADR-0038, ADR-0039, ADR-0091). Los importes entran en euros y salen en céntimos (`amount`, `balance`) y con
 * texto (`amountText`, `balanceText`). No hay borrados: como mucho, archivar.
 */
export const financeTools: AnyTool[] = [
  // ─── Lectura ────────────────────────────────────────────────────────────────
  defineTool({
    name: 'list_finance_accounts',
    title: 'Cuentas y saldos',
    description:
      'Cuentas (corriente, ahorro, inversión, efectivo…) con su saldo (`balance`, derivado de los movimientos) y lo que valen (`value`). En una cuenta de inversión con operaciones, `balance` es lo aportado y `value` es efectivo + posiciones; suma `value` para "¿cuánto tengo?".',
    input: { includeArchived: z.boolean().optional() },
    access: 'read',
    module: 'finance',
    run: async ({ app }, { includeArchived }) =>
      (await app.finance.accounts.list({ includeArchived })).map(accountOut),
  }),
  defineTool({
    name: 'list_finance_categories',
    title: 'Categorías de gastos e ingresos',
    description:
      'Categorías disponibles para apuntar gastos (expense) e ingresos (income). En las de ingreso, `incomeRole` es su papel en el reparto: base (la nómina, el 100 %), other o review (por revisar). En las de gasto, `groupId` es su grupo del plan.',
    input: { kind: categoryKind.optional() },
    access: 'read',
    module: 'finance',
    run: async ({ app }, { kind }) =>
      (await app.finance.categories.list({ kind })).map((c) => ({
        ...c,
        incomeRole: c.kind === 'income' ? incomeRoleOf(c) : null,
      })),
  }),
  defineTool({
    name: 'list_transactions',
    title: 'Buscar movimientos',
    description:
      'Movimientos (gastos, ingresos y traspasos) del más reciente al más antiguo, con filtros. Los importes van en céntimos (amount) y como texto (amountText).',
    input: {
      account: accountRef
        .optional()
        .describe('Los de esta cuenta y los traspasos que llegan a ella'),
      category: categoryRef.optional(),
      kinds: z.array(transactionKind).optional(),
      month: month.optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      search: z.string().optional().describe('Palabras en el concepto, en cualquier orden'),
      limit: limit(500),
    },
    access: 'read',
    module: 'finance',
    detail: (a) => a.category ?? a.month ?? a.search,
    run: async ({ app }, { account, category, ...rest }) => {
      const lookup = financeLookup(app)
      const [from, cat] = await Promise.all([
        account ? lookup.account(account) : undefined,
        category ? lookup.category(category) : undefined,
      ])
      return lookup.out(
        await app.finance.transactions.list({
          ...rest,
          accountId: from?.id,
          categoryId: cat?.id,
          limit: rest.limit ?? 100,
        }),
      )
    },
  }),
  defineTool({
    name: 'finance_month_report',
    title: 'Panel mensual de finanzas',
    description:
      'Un mes en dos lecturas. `plan`: qué parte de la nómina costó cada grupo frente a su objetivo, lo que te quedas (`keep`), otros ingresos e ingresos por revisar (`review`); el coste es neto, sin lo que te devolvieron. El resto: entradas, salidas, ahorro, inversión y libre según las cuentas, con el mes anterior, el gasto por categoría y el histórico. La tasa de ahorro es (nómina − coste neto) / nómina. Úsalo para "¿cómo voy este mes?". Céntimos y texto.',
    input: {
      month: month.optional().describe('Mes AAAA-MM; por defecto, el actual'),
      months: z.number().int().min(2).max(24).optional().describe('Meses de histórico; 6'),
    },
    access: 'read',
    module: 'finance',
    detail: (a) => a.month,
    run: async ({ app }, { month: m, months }) => {
      const r = await app.finance.report.month(m ?? app.today().slice(0, 7), { months })
      const text = (n: number) => formatEuros(n)
      return {
        ...r,
        text: {
          income: text(r.income),
          expenses: text(r.expenses),
          savings: text(r.savings),
          investment: text(r.investment),
          free: text(r.free),
          savingsRate: percent(r.savingsRate),
        },
        plan: {
          ...r.plan,
          text: {
            base: r.plan.base === null ? null : text(r.plan.base),
            cost: text(r.plan.cost),
            otherIncome: text(r.plan.otherIncome),
          },
          groups: r.plan.groups.map((g) => ({
            ...g,
            amountText: text(g.amount),
            shareText: percent(g.share),
            leftText: g.left === null ? null : text(g.left),
          })),
          keep: r.plan.keep && {
            ...r.plan.keep,
            amountText: text(r.plan.keep.amount),
            shareText: percent(r.plan.keep.share),
          },
          review: {
            amount: r.plan.review.amount,
            items: await financeLookup(app).out(r.plan.review.items),
          },
        },
        byCategory: r.byCategory.map((c) => ({
          ...c,
          amountText: text(c.amount),
          shareText: percent(c.share),
        })),
      }
    },
  }),

  defineTool({
    name: 'get_finance_plan',
    title: 'Plan de la nómina',
    description:
      'Los grupos de gasto con su objetivo (% de la nómina, como mucho) y sus categorías, el mínimo que te quedas y las categorías sin grupo. Para ver cómo va el mes, finance_month_report.',
    input: {},
    access: 'read',
    module: 'finance',
    run: async ({ app }) => {
      const [groups, categories] = await Promise.all([
        app.finance.plan.get(),
        app.finance.categories.list({ includeArchived: true }),
      ])
      return planOut(groups, categories)
    },
  }),
  defineTool({
    name: 'suggest_refunds',
    title: 'Sugerir qué gasto devuelve un ingreso',
    description:
      'Para un ingreso que puede ser una devolución (un Bizum), los gastos que puede compensar, del más probable al menos, con lo que queda por devolver. No enlaza nada: enséñaselo al usuario y, si lo confirma, update_transaction con refundOf.',
    input: { transactionId: z.uuid().describe('Id del ingreso') },
    access: 'read',
    module: 'finance',
    run: async ({ app }, { transactionId }) => {
      const income = await app.finance.transactions.get(transactionId)
      if (income.kind !== 'income')
        throw new ValidationError('Solo un ingreso puede ser una devolución')
      const found = await app.finance.transactions.suggestRefunds(income)
      const rows = await financeLookup(app).out(found.map((s) => s.expense))
      return rows.map((row, i) => {
        const remaining = found[i]?.remaining ?? 0
        return { ...row, remaining, remainingText: formatEuros(remaining) }
      })
    },
  }),

  // ─── Escritura ──────────────────────────────────────────────────────────────
  defineTool({
    name: 'create_transaction',
    title: 'Apuntar movimiento',
    description:
      'Apunta un gasto, un ingreso o un traspaso entre cuentas. Ahorrar o invertir es un traspaso a la cuenta de ahorro o inversión. Sin cuenta, va a la primera cuenta corriente; sin fecha, hoy.',
    input: {
      kind: transactionKind.describe('expense (gasto), income (ingreso) o transfer (traspaso)'),
      amount: euros,
      account: accountRef
        .optional()
        .describe('Cuenta de la que sale (o a la que entra un ingreso)'),
      toAccount: accountRef.optional().describe('Solo en traspasos: cuenta de destino'),
      category: categoryRef.optional().describe('Solo en gastos e ingresos'),
      date: isoDate.optional(),
      concept: z.string().max(200).optional(),
      note: z.string().max(2000).optional(),
      refundOf: refundRef.optional(),
    },
    access: 'write',
    module: 'finance',
    detail: (a) => `${a.amount} €${a.concept ? ` · ${a.concept}` : ''}`,
    run: async (
      { app, changed, locale },
      { kind, amount, account, toAccount, category, ...rest },
    ) => {
      const lookup = financeLookup(app)
      const [from, to, cat] = await Promise.all([
        lookup.accountOrDefault(account),
        toAccount ? lookup.account(toAccount) : undefined,
        category && kind !== 'transfer' ? lookup.category(category, kind) : undefined,
      ])
      const tx = await app.finance.transactions.create({
        ...rest,
        kind,
        amount: centsFromEuros(amount),
        accountId: from.id,
        toAccountId: to?.id,
        categoryId: cat?.id,
      })
      const [out] = await lookup.out([tx])
      changed({
        summary: say(
          locale,
          `${kindName.es[kind]} de ${formatEuros(tx.amount)} apuntado${tx.concept ? ` («${tx.concept}»)` : ''} en ${from.name}`,
          `${kindName.en[kind]} of ${formatEuros(tx.amount, 'en')} recorded${tx.concept ? ` (“${tx.concept}”)` : ''} in ${from.name}`,
        ),
        undo: (m) => m.finance.transactions.archive(tx.id),
        target: finance,
      })
      return out
    },
  }),
  defineTool({
    name: 'update_transaction',
    title: 'Editar movimiento',
    description:
      'Cambia tipo, importe, cuentas, categoría, fecha, concepto o nota de un movimiento. category: null la quita. Con refundOf, un ingreso devuelve un gasto (pregunta antes de enlazar); refundOf: null lo desenlaza.',
    input: {
      transactionId: z.uuid(),
      kind: transactionKind.optional(),
      amount: euros.optional(),
      account: accountRef.optional(),
      toAccount: accountRef.optional(),
      category: categoryRef.nullable().optional(),
      date: isoDate.optional(),
      concept: z.string().max(200).optional(),
      note: z.string().max(2000).optional(),
      refundOf: refundRef.nullable().optional(),
    },
    access: 'write',
    module: 'finance',
    run: async (
      { app, changed, locale },
      { transactionId, amount, account, toAccount, category, ...rest },
    ) => {
      const lookup = financeLookup(app)
      const before = await app.finance.transactions.get(transactionId)
      const kind = rest.kind ?? before.kind
      const [from, to, cat] = await Promise.all([
        account ? lookup.account(account) : undefined,
        toAccount ? lookup.account(toAccount) : undefined,
        category && kind !== 'transfer' ? lookup.category(category, kind) : undefined,
      ])
      const tx = await app.finance.transactions.update(transactionId, {
        ...rest,
        amount: amount === undefined ? undefined : centsFromEuros(amount),
        accountId: from?.id,
        toAccountId: to?.id,
        categoryId: category === null ? null : cat?.id,
      })
      changed({
        summary: say(
          locale,
          `Movimiento de ${formatEuros(tx.amount)} editado`,
          `Transaction of ${formatEuros(tx.amount, 'en')} edited`,
        ),
        undo: (m) =>
          m.finance.transactions.update(transactionId, {
            kind: before.kind,
            amount: before.amount,
            accountId: before.accountId,
            toAccountId: before.toAccountId,
            categoryId: before.categoryId,
            date: before.date,
            concept: before.concept,
            note: before.note,
            refundOf: before.refundOf,
          }),
        target: finance,
      })
      return (await lookup.out([tx]))[0]
    },
  }),
  defineTool({
    name: 'archive_transaction',
    title: 'Archivar movimiento',
    description: 'Archiva un movimiento: deja de contar en saldos e informes. No se borra.',
    input: { transactionId: z.uuid() },
    access: 'write',
    idempotent: true,
    module: 'finance',
    run: async ({ app, changed, locale }, { transactionId }) => {
      const tx = await app.finance.transactions.archive(transactionId)
      changed({
        summary: say(
          locale,
          `Movimiento de ${formatEuros(tx.amount)} archivado`,
          `Transaction of ${formatEuros(tx.amount, 'en')} archived`,
        ),
        undo: (m) => m.finance.transactions.restore(transactionId),
        target: finance,
      })
      return tx
    },
  }),
  defineTool({
    name: 'create_finance_account',
    title: 'Crear cuenta',
    description:
      'Crea una cuenta: checking (corriente), savings (ahorro, hucha), investment (inversión), cash (efectivo) u other.',
    input: {
      name: z.string().min(1).max(80),
      kind: accountKind,
      initialBalance: signedEuros.optional().describe('Saldo con el que empieza, en euros'),
      goal: euros.optional().describe('Objetivo de una hucha, en euros'),
      color: financeColor.optional(),
    },
    access: 'write',
    module: 'finance',
    detail: (a) => a.name,
    run: async ({ app, changed, locale }, { initialBalance, goal, ...rest }) => {
      const a = await app.finance.accounts.create({
        ...rest,
        initialBalance: initialBalance === undefined ? undefined : signedCents(initialBalance),
        goal: goal === undefined ? undefined : centsFromEuros(goal),
      })
      changed({
        summary: say(locale, `Cuenta «${a.name}» creada`, `Account “${a.name}” created`),
        undo: (m) => m.finance.accounts.archive(a.id),
        target: finance,
      })
      return accountOut(a)
    },
  }),
  defineTool({
    name: 'update_finance_account',
    title: 'Editar cuenta',
    description:
      'Cambia nombre, tipo, saldo inicial, objetivo o color de una cuenta. goal: null lo quita.',
    input: {
      account: accountRef,
      name: z.string().min(1).max(80).optional(),
      kind: accountKind.optional(),
      initialBalance: signedEuros.optional(),
      goal: euros.nullable().optional(),
      color: financeColor.optional(),
    },
    access: 'write',
    module: 'finance',
    detail: (a) => a.account,
    run: async ({ app, changed, locale }, { account, initialBalance, goal, ...rest }) => {
      const before = await financeLookup(app).account(account)
      const a = await app.finance.accounts.update(before.id, {
        ...rest,
        initialBalance: initialBalance === undefined ? undefined : signedCents(initialBalance),
        goal: goal === undefined ? undefined : goal === null ? null : centsFromEuros(goal),
      })
      changed({
        summary: say(locale, `Cuenta «${a.name}» editada`, `Account “${a.name}” edited`),
        undo: (m) =>
          m.finance.accounts.update(before.id, {
            name: before.name,
            kind: before.kind,
            initialBalance: before.initialBalance,
            goal: before.goal,
            color: financeColor.safeParse(before.color).data,
          }),
        target: finance,
      })
      return accountOut(a)
    },
  }),
  defineTool({
    name: 'archive_finance_account',
    title: 'Archivar cuenta',
    description:
      'Archiva una cuenta: deja de verse, pero sus movimientos se conservan. No se borra.',
    input: { account: accountRef },
    access: 'write',
    idempotent: true,
    module: 'finance',
    detail: (a) => a.account,
    run: async ({ app, changed, locale }, { account }) => {
      const a = await app.finance.accounts.archive((await financeLookup(app).account(account)).id)
      changed({
        summary: say(locale, `Cuenta «${a.name}» archivada`, `Account “${a.name}” archived`),
        undo: (m) => m.finance.accounts.restore(a.id),
        target: finance,
      })
      return accountOut(a)
    },
  }),
  defineTool({
    name: 'create_finance_category',
    title: 'Crear categoría',
    description: 'Crea una categoría propia de gastos (expense) o de ingresos (income).',
    input: {
      name: z.string().min(1).max(60),
      kind: categoryKind,
      color: financeColor.optional(),
      incomeRole: incomeRole.optional().describe('Solo en las de ingreso; other por defecto'),
    },
    access: 'write',
    module: 'finance',
    detail: (a) => a.name,
    run: async ({ app, changed, locale }, input) => {
      const c = await app.finance.categories.create(input)
      changed({
        summary: say(locale, `Categoría «${c.name}» creada`, `Category “${c.name}” created`),
        undo: (m) => m.finance.categories.archive(c.id),
        target: finance,
      })
      return c
    },
  }),

  defineTool({
    name: 'update_finance_category',
    title: 'Editar categoría',
    description:
      'Cambia nombre, color o, en una de ingresos, su papel en el reparto: base (es el 100 %, como la nómina), other (aparte) o review (por revisar: para los Bizum que suelen ser devoluciones). Para moverla de grupo, set_finance_plan.',
    input: {
      category: categoryRef,
      name: z.string().min(1).max(60).optional(),
      color: financeColor.optional(),
      incomeRole: incomeRole.optional(),
    },
    access: 'write',
    module: 'finance',
    detail: (a) => a.category,
    run: async ({ app, changed, locale }, { category, ...patch }) => {
      const before = await financeLookup(app).category(category, patch.incomeRole && 'income')
      const c = await app.finance.categories.update(before.id, patch)
      changed({
        summary: say(locale, `Categoría «${c.name}» editada`, `Category “${c.name}” edited`),
        undo: (m) =>
          m.finance.categories.update(before.id, {
            name: before.name,
            color: financeColor.safeParse(before.color).data,
            ...(before.kind === 'income' ? { incomeRole: incomeRoleOf(before) } : {}),
          }),
        target: finance,
      })
      return c
    },
  }),
  defineTool({
    name: 'set_finance_plan',
    title: 'Guardar el plan de la nómina',
    description:
      'Deja el plan como digas: con `template` (goals: fijos 30, ocio 10, formación y regalos 10; fifty_thirty_twenty: necesidades 50, deseos 30; scratch: sin grupos) o con `groups`, la lista ENTERA de grupos en su orden. Los grupos que no vengan se archivan y las categorías que no estén en ninguno quedan sin grupo: mira antes get_finance_plan y conserva los ids. Los objetivos suman 100 como mucho; lo que falta es lo que te quedas.',
    input: {
      template: z.enum(PLAN_TEMPLATES as [PlanTemplateKey, ...PlanTemplateKey[]]).optional(),
      groups: z
        .array(
          z.object({
            id: z.uuid().optional().describe('El de un grupo que ya existe'),
            name: z.string().min(1).max(60),
            targetPct: z.number().int().min(0).max(100).describe('Como mucho, este % de la nómina'),
            color: financeColor.optional(),
            categories: z.array(categoryRef).optional(),
          }),
        )
        .max(12)
        .optional(),
    },
    access: 'write',
    module: 'finance',
    detail: (a) => a.template,
    run: async ({ app, changed, locale }, { template, groups }) => {
      if ((template === undefined) === (groups === undefined)) {
        throw new ValidationError('Indica template o groups, uno de los dos')
      }
      const lookup = financeLookup(app)
      const res = template
        ? await app.finance.plan.applyTemplate(template)
        : await app.finance.plan.save({
            groups: await Promise.all(
              (groups ?? []).map(async ({ categories, ...g }) => ({
                ...g,
                categoryIds: await Promise.all(
                  (categories ?? []).map(async (c) => (await lookup.category(c, 'expense')).id),
                ),
              })),
            ),
          })
      changed({
        summary: say(locale, 'Plan de la nómina guardado', 'Salary plan saved'),
        undo: (m) => m.finance.plan.save(res.previous),
        target: finance,
      })
      return planOut(res.groups, await app.finance.categories.list({ includeArchived: true }))
    },
  }),

  // ─── Suscripciones (ADR-0038) ───────────────────────────────────────────────
  defineTool({
    name: 'list_subscriptions',
    title: 'Suscripciones',
    description:
      'Suscripciones con su próximo cobro (nextDate) y lo que cuestan al mes. Con upcomingDays, solo las que vencen en esos días (y las ya vencidas). Muninn no cobra solo: avisa, y el cobro se apunta con record_subscription_charge.',
    input: {
      upcomingDays: z.number().int().min(0).max(366).optional(),
      includeArchived: z.boolean().optional(),
    },
    access: 'read',
    module: 'finance',
    detail: (a) => (a.upcomingDays === undefined ? undefined : `${a.upcomingDays} días`),
    run: async ({ app }, { upcomingDays, includeArchived }) =>
      (upcomingDays === undefined
        ? await app.finance.subscriptions.list({ includeArchived })
        : await app.finance.subscriptions.upcoming({ days: upcomingDays })
      ).map(subscriptionOut),
  }),
  defineTool({
    name: 'create_subscription',
    title: 'Crear suscripción',
    description:
      'Crea una suscripción recurrente (weekly, monthly, quarterly, yearly) con su próximo cobro. Sin cuenta, la primera cuenta corriente; sin categoría, Suscripciones.',
    input: {
      name: z.string().min(1).max(80),
      amount: euros,
      frequency: subscriptionFrequency,
      nextDate: isoDate.describe('Próximo cobro AAAA-MM-DD'),
      account: accountRef.optional(),
      category: categoryRef.optional(),
      remindDays: z
        .number()
        .int()
        .min(0)
        .max(30)
        .optional()
        .describe('Días de aviso; 3 por defecto'),
    },
    access: 'write',
    module: 'finance',
    detail: (a) => a.name,
    run: async ({ app, changed, locale }, { amount, account, category, ...rest }) => {
      const lookup = financeLookup(app)
      const [from, categoryId] = await Promise.all([
        lookup.accountOrDefault(account),
        category
          ? lookup.category(category, 'expense').then((c) => c.id)
          : app.finance.categories
              .list({ kind: 'expense' })
              .then((all) => all.find((c) => c.key === 'subscriptions')?.id),
      ])
      const sub = await app.finance.subscriptions.create({
        ...rest,
        amount: centsFromEuros(amount),
        accountId: from.id,
        categoryId,
      })
      changed({
        summary: say(
          locale,
          `Suscripción «${sub.name}» creada`,
          `Subscription “${sub.name}” created`,
        ),
        undo: (m) => m.finance.subscriptions.archive(sub.id),
        target: finance,
      })
      return subscriptionOut(sub)
    },
  }),
  defineTool({
    name: 'record_subscription_charge',
    title: 'Apuntar cobro de suscripción',
    description:
      'Apunta el próximo cobro de una suscripción como gasto (con su importe o el que digas) y adelanta la fecha un periodo. No apunta dos veces el mismo cobro.',
    input: {
      subscription: subscriptionRef,
      amount: euros.optional().describe('Si esta vez cobraron otra cantidad'),
    },
    access: 'write',
    module: 'finance',
    detail: (a) => a.subscription,
    run: async ({ app, changed, locale }, { subscription, amount }) => {
      const sub = await resolveSubscription(app, subscription)
      const res = await app.finance.subscriptions.charge(sub.id, {
        expected: sub.nextDate,
        amount: amount === undefined ? undefined : centsFromEuros(amount),
      })
      changed({
        summary: say(
          locale,
          `Cobro de «${sub.name}» apuntado (${formatEuros(res.transaction.amount)})`,
          `“${sub.name}” charge recorded (${formatEuros(res.transaction.amount, 'en')})`,
        ),
        undo: (m) =>
          m.finance.subscriptions.revert(sub.id, {
            previousDate: sub.nextDate,
            transactionId: res.transaction.id,
          }),
        target: finance,
      })
      return {
        transaction: (await financeLookup(app).out([res.transaction]))[0],
        subscription: subscriptionOut(res.subscription),
      }
    },
  }),
  defineTool({
    name: 'skip_subscription_charge',
    title: 'Saltar cobro de suscripción',
    description: 'Ese periodo no se cobró: adelanta el próximo cobro sin apuntar gasto.',
    input: { subscription: subscriptionRef },
    access: 'write',
    module: 'finance',
    detail: (a) => a.subscription,
    run: async ({ app, changed, locale }, { subscription }) => {
      const sub = await resolveSubscription(app, subscription)
      const res = await app.finance.subscriptions.skip(sub.id, { expected: sub.nextDate })
      changed({
        summary: say(locale, `Cobro de «${sub.name}» saltado`, `“${sub.name}” charge skipped`),
        undo: (m) => m.finance.subscriptions.revert(sub.id, { previousDate: sub.nextDate }),
        target: finance,
      })
      return subscriptionOut(res.subscription)
    },
  }),
  defineTool({
    name: 'archive_subscription',
    title: 'Archivar suscripción',
    description:
      'Archiva una suscripción (la cancelaste): deja de avisar. Sus cobros apuntados se conservan. No se borra.',
    input: { subscription: subscriptionRef },
    access: 'write',
    idempotent: true,
    module: 'finance',
    detail: (a) => a.subscription,
    run: async ({ app, changed, locale }, { subscription }) => {
      const sub = await app.finance.subscriptions.archive(
        (await resolveSubscription(app, subscription)).id,
      )
      changed({
        summary: say(
          locale,
          `Suscripción «${sub.name}» archivada`,
          `Subscription “${sub.name}” archived`,
        ),
        undo: (m) => m.finance.subscriptions.restore(sub.id),
        target: finance,
      })
      return subscriptionOut(sub)
    },
  }),
]
