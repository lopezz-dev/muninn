import type { MonthPlan, Subscription } from '@muninn/core'
import { Button, Card, cn, icons } from '@muninn/ui'
import { useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { amountText, chargeLabel } from '../../lib/finance'
import type { OverviewSize } from '../../lib/finance-plan'
import { useMuninn } from '../../lib/muninn'
import { chargeSubscription } from '../../lib/subscription-actions'
import { LinkButton } from './PlanPanel'
import { Logo, tone } from './UpcomingCharges'

/** Cobros que se enseñan: uno en el teléfono y la tableta («y 2 cobros más»), y hasta tres filas en el ordenador. */
export const shownCharges = (size: OverviewSize, charges: number, review: boolean) =>
  Math.min(charges, size === 'desktop' ? (review ? 2 : 3) : 1)

/** Lo que pide algo de ti: los próximos cobros y los ingresos por revisar. «Saltar» está en Suscripciones. */
export function Pending({
  size,
  charges,
  review,
  today,
  onSubscriptions,
  onReview,
}: {
  size: OverviewSize
  charges: Subscription[]
  review: MonthPlan['review']
  today: string
  onSubscriptions: () => void
  onReview: () => void
}) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const qc = useQueryClient()
  const first = review.items[0]
  const count = review.items.length
  const shown = charges.slice(0, shownCharges(size, charges.length, Boolean(first)))
  const more = charges.length - shown.length
  if (!shown.length && !first) return null
  const row = (key: string, content: ReactNode) => (
    <li
      key={key}
      className="flex h-12 items-center gap-2.5 border-border-subtle px-3.5 not-first:border-t lg:h-12.5 lg:border-t lg:px-5"
    >
      {content}
    </li>
  )
  return (
    <Card aria-label={t('plan.pendingTitle')} role="region" className="shrink-0 overflow-hidden">
      <div className="hidden h-10 items-center justify-between px-5 pt-1 lg:flex">
        <h2 className="text-md font-semibold">{t('plan.pendingTitle')}</h2>
        {more > 0 ? (
          <LinkButton onClick={onSubscriptions}>
            {t('plan.moreCharges', { count: more })}
          </LinkButton>
        ) : null}
      </div>
      <ul>
        {shown.map((s) =>
          row(
            s.id,
            <>
              <Logo name={s.name} />
              <button
                type="button"
                onClick={onSubscriptions}
                className="flex min-w-0 flex-1 cursor-pointer flex-col text-left"
              >
                <span className="w-full truncate text-base">{s.name}</span>
                <span className={cn('w-full truncate text-xs', tone(s, today))}>
                  {chargeLabel(s, today)}
                  {size !== 'desktop' && more > 0
                    ? ` · ${t('plan.moreCharges', { count: more })}`
                    : null}
                </span>
              </button>
              <span className="shrink-0 text-sm tabular">{amountText(s.amount, 'none')}</span>
              <Button
                size="sm"
                variant="primary"
                className="max-md:h-9"
                aria-label={t('subs.log', { name: s.name })}
                onClick={() => chargeSubscription(m, qc, s)}
              >
                {t('subs.charge')}
              </Button>
            </>,
          ),
        )}
        {first
          ? row(
              'review',
              <>
                <span
                  aria-hidden="true"
                  className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-raised text-accent"
                >
                  <icons.link size={16} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-base">{t('refund.pending', { count })}</span>
                  <span className="truncate text-xs text-fg-subtle">
                    {[count === 1 ? first.concept.trim() : '', amountText(review.amount, 'none')]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <Button size="sm" className="max-md:h-9" onClick={onReview}>
                  {t('refund.review')}
                </Button>
              </>,
            )
          : null}
      </ul>
    </Card>
  )
}
