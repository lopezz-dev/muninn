import type { FinanceCategory, MonthReport, PlanGroup } from '@muninn/core'
import { financePrefs } from '@muninn/core'
import { Button, cn, icons } from '@muninn/ui'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FormSheet } from '../../components/FormSheet'
import { EmptyState, Ghost } from '../../components/Page'
import { amountText, percentText } from '../../lib/finance'
import { byUrgency, eurosText, meterMax, overviewRows, shareText } from '../../lib/finance-plan'
import { monthReportQuery, planQuery, upcomingChargesQuery } from '../../lib/finance-queries'
import { useMuninn } from '../../lib/muninn'
import { settingsQuery } from '../../lib/queries'
import { useIsDesktop, useMediaQuery } from '../../lib/use-media'
import { Pending, shownCharges } from './Pending'
import { PlanEditor } from './PlanEditor'
import {
  AccountsMovement,
  GroupRow,
  KeepHero,
  Meter,
  MovementList,
  MovementStrip,
  PlanGroups,
  SpendRow,
  SpendWithoutPlan,
  useLeftText,
} from './PlanPanel'
import { RefundReview } from './RefundReview'

/** Un grupo por dentro: su tope, las categorías en que se fue y el camino a sus movimientos. */
function GroupDetail({
  group: g,
  report,
  categoryById,
  onTransactions,
}: {
  group: PlanGroup
  report: MonthReport
  categoryById: Map<string, FinanceCategory>
  onTransactions: (categoryId?: string) => void
}) {
  const { t } = useTranslation('finance')
  const { over, text } = useLeftText()(g)
  const known = new Set(report.plan.groups.map((x) => x.groupId))
  const groupOf = (categoryId: string | null) => {
    const id = categoryId ? (categoryById.get(categoryId)?.groupId ?? null) : null
    return known.has(id) ? id : null
  }
  const spend = report.byCategory.filter((c) => c.amount > 0 && groupOf(c.categoryId) === g.groupId)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 tabular">
        <span className="text-[44px] leading-none font-semibold tracking-tight">
          {g.share === null ? eurosText(g.amount) : shareText(g.share)}
        </span>
        <span className="text-md text-fg-muted">
          {[
            g.share === null ? null : eurosText(g.amount),
            g.target === null ? null : t('plan.targetPct', { pct: percentText(g.target / 100) }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
      {g.share === null ? null : (
        <>
          <Meter group={g} max={meterMax([g])} className="h-2.5 lg:h-2.5" />
          <p className={cn('font-medium', over ? 'text-danger' : 'text-fg-muted')}>{text}</p>
        </>
      )}
      <ul>
        {spend.length === 0 ? (
          <li className="border-t border-border-subtle py-3 text-fg-subtle">{t('plan.noSpend')}</li>
        ) : (
          spend.map((c) => {
            const id = c.categoryId
            const line = (
              <>
                <span className="mr-auto truncate">{id === null ? t('noCategory') : c.name}</span>
                <span className="shrink-0 font-medium tabular">{amountText(c.amount, 'none')}</span>
              </>
            )
            const row = 'flex h-12 w-full items-center gap-3 text-left'
            return (
              <li key={id ?? 'none'} className="border-t border-border-subtle">
                {id === null ? (
                  <span className={row}>{line}</span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onTransactions(id)}
                    className={cn(row, 'cursor-pointer hover:text-accent')}
                  >
                    {line}
                    <icons.chevronRight size={15} className="shrink-0 text-fg-subtle" />
                  </button>
                )}
              </li>
            )
          })
        )}
      </ul>
      <Button size="lg" onClick={() => onTransactions()}>
        {t('plan.seeTransactions')}
      </Button>
    </div>
  )
}

/**
 * Vista «Resumen» (lienzo «Muninn — Resumen en una pantalla»; ADR-0091 y ADR-0092): lo pendiente, lo que te quedas de la
 * nómina, tu plan frente a lo gastado y el movimiento de las cuentas. Cabe entera: lo que no entra se abre en una hoja.
 */
export function Overview({
  month,
  categories,
  categoryById,
  onAddIncome,
  onSubscriptions,
  onTransactions,
}: {
  month: string
  categories: FinanceCategory[]
  categoryById: Map<string, FinanceCategory>
  onAddIncome: () => void
  onSubscriptions: () => void
  /** Los movimientos del mes, de una categoría o todos. */
  onTransactions: (categoryId?: string) => void
}) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const report = useQuery(monthReportQuery(m, month))
  const plan = useQuery(planQuery(m))
  const settings = useQuery(settingsQuery(m))
  const upcoming = useQuery(upcomingChargesQuery(m))
  const tablet = useIsDesktop()
  const wide = useMediaQuery('(min-width: 1024px)')
  const short = useMediaQuery('(max-height: 899px)')
  const size = wide ? 'desktop' : tablet ? 'tablet' : 'phone'
  const [editing, setEditing] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [detail, setDetail] = useState(false)
  // Qué enseña la hoja. Aparte de `detail`: al cerrarse no se queda vacía mientras sale.
  const [shown, setShown] = useState<'all' | 'movement' | { groupId: string | null }>('all')
  // Lo resuelto desde que se abrió la hoja: el informe tarda un momento en dejar de traerlo.
  const [resolved, setResolved] = useState<string[]>([])
  const open = (what: typeof shown) => {
    setShown(what)
    setDetail(true)
  }

  if (report.error && !report.data) {
    return (
      <EmptyState icon="warning" title={t('loadFailed')}>
        {t('loadFailedHint')}
      </EmptyState>
    )
  }
  const data = report.data
  // Los cobros también: si llegaran después, la lista perdería una fila a la vista.
  if (!data || upcoming.isPending) {
    return (
      <div aria-hidden="true" className="flex flex-col gap-4">
        <Ghost className="h-56" />
        <Ghost className="h-72 opacity-60" />
      </div>
    )
  }
  const pending = data.plan.review.items.filter((i) => !resolved.includes(i.id))
  const next = pending[0]
  const charges = upcoming.data ?? []
  const review = data.plan.review
  const hasReview = review.items.length > 0
  const { hasPlan, estimated, base, keep, groups } = data.plan
  const rows =
    size === 'desktop'
      ? undefined
      : overviewRows({
          size,
          notices: shownCharges(size, charges.length, hasReview) + Number(hasReview),
          hasPlan,
          estimated,
          overspent: keep !== null && keep.amount < 0,
          noSalary: base === null,
          short: size === 'phone' && short,
        })
  const group =
    typeof shown === 'object' ? groups.find((g) => g.groupId === shown.groupId) : undefined
  const spend = data.byCategory.filter((c) => c.amount > 0)
  const pendingCard = (
    <Pending
      size={size}
      charges={charges}
      review={review}
      today={m.today()}
      onSubscriptions={onSubscriptions}
      onReview={() => {
        setResolved([])
        setReviewing(true)
      }}
    />
  )
  return (
    // lg: mide lo que la ventana. En una más baja que `min-h` hace scroll la pantalla, y no se corta nada.
    <div className="flex flex-col gap-2.5 max-md:-mb-6 md:gap-4 lg:grid lg:min-h-125 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_300px] xl:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-2.5 md:gap-4 lg:min-h-0">
        {size === 'desktop' ? null : pendingCard}
        <KeepHero report={data} size={size} onAddIncome={onAddIncome} />
        {hasPlan ? (
          <PlanGroups
            plan={data.plan}
            rows={rows}
            onOpen={(g) => open({ groupId: g.groupId })}
            onSeeAll={() => open('all')}
            onEdit={() => setEditing(true)}
          />
        ) : (
          <SpendWithoutPlan
            report={data}
            rows={rows}
            onSeeAll={() => open('all')}
            onCreate={() => setEditing(true)}
          />
        )}
        {size === 'desktop' ? null : (
          <MovementStrip report={data} onOpen={() => open('movement')} />
        )}
      </div>
      {size === 'desktop' ? (
        <div className="flex min-h-0 min-w-0 flex-col gap-4">
          {pendingCard}
          <AccountsMovement report={data} />
        </div>
      ) : null}

      <FormSheet
        open={detail}
        onOpenChange={setDetail}
        title={
          shown === 'movement'
            ? t('plan.movement')
            : group
              ? group.groupId === null
                ? t('plan.ungrouped')
                : group.name
              : t(hasPlan ? 'plan.title' : base ? 'plan.whereSalaryGoes' : 'panel.whereMoneyGoes')
        }
        description={shown === 'movement' ? t('plan.movementHint') : undefined}
      >
        {shown === 'movement' ? (
          <MovementList report={data} className="overflow-hidden px-5 -mx-5 *:min-h-12" />
        ) : group ? (
          <GroupDetail
            group={group}
            report={data}
            categoryById={categoryById}
            onTransactions={onTransactions}
          />
        ) : (
          <ul className="-mx-5 flex flex-col">
            {hasPlan
              ? byUrgency(groups).map((g) => (
                  <GroupRow
                    key={g.groupId ?? 'none'}
                    group={g}
                    max={meterMax(groups)}
                    onOpen={() => open({ groupId: g.groupId })}
                  />
                ))
              : spend.map((c) => (
                  <SpendRow
                    key={c.categoryId ?? 'none'}
                    spend={c}
                    max={Math.max(1, ...spend.map((x) => x.amount))}
                  />
                ))}
          </ul>
        )}
      </FormSheet>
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
