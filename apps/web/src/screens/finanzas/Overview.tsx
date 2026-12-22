import type { FinanceCategory } from '@muninn/core'
import { financePrefs } from '@muninn/core'
import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormSheet } from '../../components/FormSheet'
import { EmptyState, Ghost } from '../../components/Page'
import { monthReportQuery, planQuery } from '../../lib/finance-queries'
import { useMuninn } from '../../lib/muninn'
import { settingsQuery } from '../../lib/queries'
import { PlanEditor } from './PlanEditor'
import {
  AccountsMovement,
  KeepHero,
  KeepHistory,
  PlanGroups,
  ReviewCard,
  SpendWithoutPlan,
} from './PlanPanel'
import { RefundReview } from './RefundReview'

/**
 * Vista «Resumen» (lienzo «Muninn — Reparto de la nómina»; ADR-0091): lo que te quedas de la nómina, tu plan frente a
 * lo gastado y, al lado, lo que pide algo de ti (cobros, ingresos por revisar) y el movimiento de las cuentas.
 */
export function Overview({
  month,
  categories,
  categoryById,
  onAddIncome,
  notices,
}: {
  month: string
  categories: FinanceCategory[]
  categoryById: Map<string, FinanceCategory>
  onAddIncome: () => void
  /** Los cobros a punto de llegar. */
  notices?: ReactNode
}) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const report = useQuery(monthReportQuery(m, month))
  const plan = useQuery(planQuery(m))
  const settings = useQuery(settingsQuery(m))
  const [editing, setEditing] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  // Lo resuelto desde que se abrió la hoja: el informe tarda un momento en dejar de traerlo.
  const [resolved, setResolved] = useState<string[]>([])

  if (report.error && !report.data) {
    return (
      <EmptyState icon="warning" title={t('loadFailed')}>
        {t('loadFailedHint')}
      </EmptyState>
    )
  }
  const data = report.data
  if (!data) {
    return (
      <div aria-hidden="true" className="flex flex-col gap-4">
        <Ghost className="h-56" />
        <Ghost className="h-72 opacity-60" />
      </div>
    )
  }
  const pending = data.plan.review.items.filter((i) => !resolved.includes(i.id))
  const next = pending[0]
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-5">
      <div className="flex min-w-0 flex-col gap-4 lg:gap-5">
        <KeepHero plan={data.plan} month={month} onAddIncome={onAddIncome} />
        {data.plan.hasPlan ? (
          <PlanGroups report={data} categoryById={categoryById} onEdit={() => setEditing(true)} />
        ) : (
          <SpendWithoutPlan report={data} onCreate={() => setEditing(true)} />
        )}
        <KeepHistory report={data} />
      </div>
      <div className="flex min-w-0 flex-col gap-4 lg:gap-5">
        {notices}
        <ReviewCard
          review={data.plan.review}
          onReview={() => {
            setResolved([])
            setReviewing(true)
          }}
        />
        <AccountsMovement report={data} />
      </div>

      <FormSheet open={editing} onOpenChange={setEditing} title={t('plan.title')}>
        {plan.data && settings.data ? (
          <PlanEditor
            saved={plan.data}
            categories={categories}
            base={data.plan.base}
            cutoffDay={financePrefs(settings.data.preferences).salaryCutoffDay}
            onDone={() => setEditing(false)}
          />
        ) : (
          <Ghost className="h-72" />
        )}
      </FormSheet>
      <FormSheet
        open={reviewing && next !== undefined}
        onOpenChange={setReviewing}
        title={t('refund.question')}
      >
        {next ? (
          <RefundReview
            key={next.id}
            income={next}
            categories={categories}
            categoryById={categoryById}
            left={pending.length - 1}
            onDone={() => {
              setResolved((ids) => [...ids, next.id])
              if (pending.length <= 1) setReviewing(false)
            }}
          />
        ) : null}
      </FormSheet>
    </div>
  )
}
