import type {
  FinanceCategory,
  FinancePreferences,
  Muninn,
  SavePlanInput,
  Transaction,
  UserSettings,
} from '@muninn/core'
import type { QueryClient } from '@tanstack/react-query'
import { t } from '../i18n'
import { fail, notifyUndo } from './feedback'
import { amountText } from './finance'
import { FINANCE_QUEUE, settleFinance, updateTransaction } from './finance-actions'
import { serial } from './mutations'
import { keys } from './queries'

/**
 * Acciones del reparto de la nómina (ADR-0091): guardar el plan y resolver las devoluciones. Van por la cola de Finanzas
 * y siempre con «Deshacer».
 */

/** Cambia el día de corte sobre lo último guardado (se relee dentro de la cola de ajustes). Devuelve el de antes. */
async function saveCutoff(m: Muninn, qc: QueryClient, salaryCutoffDay: number | null) {
  let before: unknown
  const saved = await serial('settings', async () => {
    const raw = (await m.settings.get()).preferences.finance as
      | Partial<FinancePreferences>
      | undefined
    before = raw
    return m.settings.update({ preferences: { finance: { ...raw, salaryCutoffDay } } })
  })
  qc.setQueryData<UserSettings>(keys.settings, (s) =>
    s ? { ...s, preferences: saved.preferences } : saved,
  )
  return before
}

/** Guarda el plan y, si cambia, el día de corte (`cutoff`). «Deshacer» devuelve los dos. */
export async function savePlan(
  m: Muninn,
  qc: QueryClient,
  input: SavePlanInput,
  cutoff?: { from: number | null; to: number | null },
): Promise<boolean> {
  const write = async (plan: SavePlanInput, day?: number | null) => {
    try {
      const { previous } = await serial(FINANCE_QUEUE, () => m.finance.plan.save(plan))
      if (day !== undefined) await saveCutoff(m, qc, day)
      return previous
    } finally {
      settleFinance(qc)
    }
  }
  const moved = cutoff && cutoff.from !== cutoff.to ? cutoff : undefined
  try {
    const previous = await write(input, moved?.to)
    notifyUndo(t('toast.planSaved', { ns: 'finance' }), {
      icon: 'check',
      id: 'finance-plan',
      undo: async () => {
        await write(previous, moved?.from)
      },
      undone: t('toast.planUndone', { ns: 'finance' }),
    })
    return true
  } catch (err) {
    fail(t('toast.planSaveFailed', { ns: 'finance' }), err)
    return false
  }
}

/** Enlaza un ingreso con el gasto que devuelve. */
export async function linkRefund(
  m: Muninn,
  qc: QueryClient,
  income: Transaction,
  expense: Pick<Transaction, 'id' | 'concept'>,
): Promise<boolean> {
  const saved = await updateTransaction(m, qc, income, { refundOf: expense.id }, { undoing: true })
  if (!saved) return false
  notifyUndo(t('toast.refundLinked', { ns: 'finance' }), {
    icon: 'link',
    description: [amountText(income.amount, 'none'), expense.concept.trim()]
      .filter(Boolean)
      .join(' → '),
    undo: async () =>
      (await updateTransaction(m, qc, saved, { refundOf: income.refundOf }, { undoing: true })) !==
      null,
  })
  return true
}

/** No era una devolución: pasa a «Otros ingresos» (o se queda sin categoría) y deja de estar por revisar. */
export async function keepAsIncome(
  m: Muninn,
  qc: QueryClient,
  income: Transaction,
  categories: FinanceCategory[],
): Promise<boolean> {
  const other = categories.find((c) => c.key === 'other_income' && !c.archivedAt)
  // Si la propia «Otros ingresos» es la que se revisa, no saldría de ahí.
  const categoryId = other && other.incomeRole !== 'review' ? other.id : null
  const saved = await updateTransaction(m, qc, income, { categoryId }, { undoing: true })
  if (!saved) return false
  notifyUndo(t('toast.refundDismissed', { ns: 'finance' }), {
    icon: 'income',
    description: categoryId && other ? other.name : t('noCategory', { ns: 'finance' }),
    undo: async () =>
      (await updateTransaction(
        m,
        qc,
        saved,
        { categoryId: income.categoryId },
        { undoing: true },
      )) !== null,
  })
  return true
}
