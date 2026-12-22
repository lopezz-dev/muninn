import type { FinanceCategory, MonthPlan, MonthReport, PlanGroup } from '@muninn/core'
import { Button, Card, cn, Icon, icons, projectColor, screenIcons } from '@muninn/ui'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { amountText, monthLabel, monthShort, percentText } from '../../lib/finance'
import {
  eurosText,
  groupIcon,
  meterMax,
  monthInText,
  planSegments,
  points,
  shareText,
} from '../../lib/finance-plan'

/*
 * El reparto de la nómina (lienzo «Muninn — Reparto de la nómina»; ADR-0091). Lo calcula todo el core
 * (`report.plan`); aquí solo se pinta. Las barras conservan el color de su grupo: pasarse lo dice el texto en rojo.
 */

const ACCENT = 'var(--color-accent)'
const colorOf = (c: string | null) => (c === null ? ACCENT : projectColor(c))

function Circle({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-10 shrink-0 place-items-center rounded-full text-base font-semibold"
      style={{ color, background: `color-mix(in oklab, ${color} 14%, transparent)` }}
    >
      {children}
    </span>
  )
}

function Pill({ good, children }: { good: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 self-start rounded-full px-3 py-1 text-sm font-medium',
        good ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger',
      )}
    >
      <Icon name={good ? 'check' : 'warning'} size={14} />
      {children}
    </span>
  )
}

/** Lo que te quedas de la nómina: la cifra de la pantalla. Sin nómina conocida, lo gastado y cómo tener porcentajes. */
export function KeepHero({
  plan,
  month,
  onAddIncome,
}: {
  plan: MonthPlan
  month: string
  onAddIncome: () => void
}) {
  const { t } = useTranslation('finance')
  const { keep, base } = plan
  const card = 'flex flex-col gap-5 p-5 md:p-7'
  const big = 'text-[56px] leading-none font-semibold tracking-tight tabular md:text-[64px]'
  if (!keep || !base) {
    return (
      <Card className={card}>
        <div className="flex flex-col gap-2">
          <h2 className="text-base font-medium text-fg-muted">
            {t('plan.spentIn', { month: monthInText(month) })}
          </h2>
          <span className={big}>{eurosText(plan.cost)}</span>
        </div>
        <p className="max-w-prose text-fg-muted">{t('plan.noSalary')}</p>
        <Button onClick={onAddIncome} size="lg" className="self-start">
          <Icon name="plus" />
          {t('plan.addSalary')}
        </Button>
      </Card>
    )
  }
  const over = keep.amount < 0
  const diff = keep.target === null ? null : points(keep.share) - keep.target
  const segments = planSegments(plan)
  const names = new Map(plan.groups.map((g) => [g.groupId ?? 'none', g]))
  const nameOf = (key: string) =>
    key === 'keep'
      ? t('plan.keepShort')
      : key === 'none'
        ? t('plan.ungrouped')
        : (names.get(key)?.name ?? '')
  return (
    <Card className={card}>
      <div className="flex flex-col gap-2">
        <h2 className="text-base font-medium text-fg-muted">
          {over ? t('plan.overspent') : t('plan.keep')}
        </h2>
        <div className="flex flex-wrap items-baseline gap-x-3.5 gap-y-1">
          <span className={cn(big, over && 'text-danger')}>
            {over ? percentText(Math.abs(keep.share)) : shareText(keep.share)}
          </span>
          <span className="text-lg text-fg-muted tabular">
            {over
              ? t('plan.overspentOf', { amount: eurosText(keep.amount), base: eurosText(base) })
              : t('plan.keepOf', { amount: eurosText(keep.amount), base: eurosText(base) })}
          </span>
        </div>
      </div>
      {diff !== null ? (
        <Pill good={diff >= 0}>
          {diff === 0
            ? t('plan.atMinimum', { pct: percentText((keep.target ?? 0) / 100) })
            : t(diff > 0 ? 'plan.aboveMinimum' : 'plan.belowMinimum', {
                count: Math.abs(diff),
                pct: percentText((keep.target ?? 0) / 100),
              })}
        </Pill>
      ) : null}
      <div
        role="img"
        aria-label={segments.map((s) => `${nameOf(s.key)} ${percentText(s.part)}`).join(', ')}
        className="flex h-3.5 gap-[3px] md:h-4"
      >
        {segments.map((s) => (
          <span
            key={s.key}
            title={nameOf(s.key)}
            className="min-w-1 rounded-xs"
            style={{ flexGrow: s.part, flexBasis: 0, background: colorOf(s.color) }}
          />
        ))}
      </div>
      {plan.estimated && plan.baseMonth ? (
        <p className="text-sm text-fg-subtle">
          {t('plan.estimated', { month: monthInText(plan.baseMonth) })}
        </p>
      ) : null}
    </Card>
  )
}

function Meter({ group, max }: { group: PlanGroup; max: number }) {
  return (
    <span aria-hidden="true" className="relative block h-2 rounded-xs bg-border">
      <span
        className="absolute inset-y-0 left-0 rounded-xs"
        style={{
          width: `${Math.min(100, ((group.share ?? 0) / max) * 100)}%`,
          background: projectColor(group.color),
        }}
      />
      {group.target === null ? null : (
        <span
          className="absolute -top-[5px] h-[18px] w-0.5 rounded-full bg-fg"
          style={{ left: `${(group.target / 100 / max) * 100}%` }}
        />
      )}
    </span>
  )
}

/** «Tu plan»: cada grupo con su parte de la nómina frente al objetivo. Al tocarlo, las categorías que lo forman. */
export function PlanGroups({
  report,
  categoryById,
  onEdit,
}: {
  report: MonthReport
  categoryById: Map<string, FinanceCategory>
  onEdit: () => void
}) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState<string | null>(null)
  const { plan } = report
  const max = meterMax(plan.groups)
  const known = new Set(plan.groups.map((g) => g.groupId))
  const groupOf = (categoryId: string | null) => {
    const g = categoryId ? (categoryById.get(categoryId)?.groupId ?? null) : null
    return known.has(g) ? g : null
  }
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between py-1.5 pr-3 pl-5 md:pr-5 md:pl-7">
        <h2 className="text-md font-semibold">{t('plan.title')}</h2>
        <button
          type="button"
          onClick={onEdit}
          className="h-11 cursor-pointer px-2 text-sm text-accent hover:text-accent-hover"
        >
          {t('plan.change')}
        </button>
      </div>
      <ul>
        {plan.groups.map((g) => {
          const key = g.groupId ?? 'none'
          const expanded = open === key
          const spend = report.byCategory.filter(
            (c) => c.amount > 0 && groupOf(c.categoryId) === g.groupId,
          )
          const icon = groupIcon(
            [...categoryById.values()].filter((c) => g.groupId && c.groupId === g.groupId),
          )
          const name = g.groupId === null ? t('plan.ungrouped') : g.name
          const over = g.left !== null && g.left < 0
          return (
            <li key={key} className="border-t border-border-subtle">
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : key)}
                className="flex min-h-[84px] w-full cursor-pointer items-center gap-3.5 px-5 py-3 text-left outline-none transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent md:px-7"
              >
                <Circle color={projectColor(g.color)}>
                  {icon === 'home' ? (
                    <icons.home size={20} />
                  ) : icon === 'leisure' ? (
                    <screenIcons.leisure size={20} />
                  ) : g.groupId === null ? (
                    '?'
                  ) : (
                    name.trim().charAt(0).toUpperCase()
                  )}
                </Circle>
                <span className="flex min-w-0 flex-1 flex-col gap-2">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-md font-medium">{name}</span>
                    {g.share === null ? null : (
                      <span className="shrink-0 tabular">
                        <span className="text-lg font-semibold">{shareText(g.share)}</span>
                        {g.target === null ? null : (
                          <span className="text-sm text-fg-subtle">
                            {' '}
                            {t('plan.ofTarget', { pct: g.target })}
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  <Meter group={g} max={max} />
                  <span className="flex justify-between gap-3 text-sm tabular">
                    <span className="text-fg-subtle">{eurosText(g.amount)}</span>
                    <span className={cn('font-medium', over ? 'text-danger' : 'text-fg-muted')}>
                      {g.left === null
                        ? g.groupId === null
                          ? t('plan.outside')
                          : t('plan.targetPct', { pct: percentText((g.target ?? 0) / 100) })
                        : g.left === 0
                          ? t('plan.onTarget')
                          : t(over ? 'plan.over' : 'plan.left', { amount: eurosText(g.left) })}
                    </span>
                  </span>
                </span>
              </button>
              {expanded ? (
                <ul className="flex flex-col gap-2 pr-5 pb-4 pl-[74px] text-sm md:pr-7 md:pl-[82px]">
                  {spend.length === 0 ? (
                    <li className="text-fg-subtle">{t('plan.noSpend')}</li>
                  ) : (
                    spend.map((c) => (
                      <li key={c.categoryId ?? 'none'} className="flex justify-between gap-3">
                        <span className="truncate text-fg-muted">
                          {c.categoryId === null ? t('noCategory') : c.name}
                        </span>
                        <span className="shrink-0 tabular">{amountText(c.amount, 'none')}</span>
                      </li>
                    ))
                  )}
                </ul>
              ) : null}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

/** Sin plan: en qué se va la nómina, por categoría, y la invitación a ponerle objetivos. */
export function SpendWithoutPlan({
  report,
  onCreate,
}: {
  report: MonthReport
  onCreate: () => void
}) {
  const { t } = useTranslation('finance')
  const rows = report.byCategory.filter((c) => c.amount > 0)
  const max = Math.max(1, ...rows.map((c) => c.amount))
  return (
    <Card className="flex flex-col">
      <h2 className="px-5 pt-4 pb-3 text-md font-semibold md:px-7">
        {t(report.plan.base ? 'plan.whereSalaryGoes' : 'panel.whereMoneyGoes')}
      </h2>
      {rows.length === 0 ? (
        <p className="px-5 pb-4 text-sm text-fg-subtle md:px-7">{t('panel.noExpenses')}</p>
      ) : (
        <ul className="flex flex-col gap-3.5 px-5 pb-5 md:px-7">
          {rows.map((c) => (
            <li key={c.categoryId ?? 'none'} className="flex flex-col gap-1.5">
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate">{c.categoryId === null ? t('noCategory') : c.name}</span>
                <span className="shrink-0 tabular">
                  {c.share === null ? null : (
                    <span className="text-md font-semibold">{shareText(c.share)} </span>
                  )}
                  <span className={c.share === null ? 'font-medium' : 'text-sm text-fg-subtle'}>
                    {eurosText(c.amount)}
                  </span>
                </span>
              </span>
              <span aria-hidden="true" className="h-2 rounded-xs bg-border">
                <span
                  className="block h-full rounded-xs"
                  style={{
                    width: `${Math.max(1, (c.amount / max) * 100)}%`,
                    background: projectColor(c.color),
                  }}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col items-start gap-3 border-t border-border-subtle px-5 py-5 md:px-7">
        <p className="max-w-prose text-fg-muted">{t('plan.invite')}</p>
        <Button variant="primary" size="lg" onClick={onCreate}>
          {t('plan.create')}
        </Button>
      </div>
    </Card>
  )
}

/** La parte de la nómina que te quedaste cada mes, en %. Solo en pantallas anchas. */
export function KeepHistory({ report }: { report: MonthReport }) {
  const { t } = useTranslation('finance')
  const max = Math.max(0.01, ...report.history.map((h) => h.savingsRate ?? 0))
  const text = (rate: number | null) => (rate === null ? '—' : shareText(rate))
  return (
    <Card className="hidden flex-col gap-4 px-7 py-5 md:flex">
      <h2 className="text-md font-semibold">{t('plan.history')}</h2>
      <div aria-hidden="true" className="flex h-36 gap-3">
        {report.history.map((h) => {
          const current = h.month === report.month
          const rate = h.savingsRate
          return (
            <div
              key={h.month}
              className="flex flex-1 flex-col items-center justify-end gap-1.5 text-xs tabular"
            >
              <span
                className={
                  rate !== null && rate < 0 ? 'text-danger' : current ? 'text-fg' : 'text-fg-muted'
                }
              >
                {text(rate)}
              </span>
              <span
                className={cn(
                  'w-full max-w-11 rounded-xs',
                  current ? 'bg-accent' : 'bg-border-strong',
                )}
                style={{ height: rate && rate > 0 ? Math.max(2, (rate / max) * 96) : 0 }}
              />
              <span className={current ? 'font-semibold text-fg' : 'text-fg-subtle'}>
                {monthShort(h.month)}
              </span>
            </div>
          )
        })}
      </div>
      <table className="sr-only">
        <caption>{t('plan.history')}</caption>
        <thead>
          <tr>
            <th scope="col">{t('panel.monthCol')}</th>
            <th scope="col">{t('plan.keepShort')}</th>
          </tr>
        </thead>
        <tbody>
          {report.history.map((h) => (
            <tr key={h.month}>
              <th scope="row">{monthLabel(h.month)}</th>
              <td>{text(h.savingsRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

/** Ingresos que pueden ser la devolución de un gasto. No pinta nada si no hay. */
export function ReviewCard({
  review,
  onReview,
}: {
  review: MonthPlan['review']
  onReview: () => void
}) {
  const { t } = useTranslation('finance')
  const first = review.items[0]
  if (!first) return null
  const count = review.items.length
  return (
    <Card className="flex flex-col gap-3.5 p-5">
      <div className="flex items-center gap-3.5">
        <Circle color={ACCENT}>
          <icons.link size={20} />
        </Circle>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h2 className="text-md font-semibold">{t('refund.pending', { count })}</h2>
          <p className="text-sm text-fg-muted">
            {t('refund.pendingHint', {
              count,
              what: [amountText(review.amount, 'none'), count === 1 ? first.concept.trim() : '']
                .filter(Boolean)
                .join(' · '),
            })}
          </p>
        </div>
      </div>
      <Button size="lg" onClick={onReview}>
        {t('refund.review')}
      </Button>
    </Card>
  )
}

/** El movimiento de las cuentas (ADR-0089): todo lo que entró y salió, sin descontar devoluciones. */
export function AccountsMovement({ report }: { report: MonthReport }) {
  const { t } = useTranslation('finance')
  const rows: [string, string][] = [
    [t('panel.income'), amountText(report.income, 'none')],
    [t('panel.expenses'), amountText(report.expenses, 'none')],
    [t('plan.toSavings'), amountText(report.savings)],
    [t('plan.invested'), amountText(report.investment)],
    [t('plan.dayToDay'), amountText(report.free)],
  ]
  return (
    <Card className="flex flex-col p-5">
      <h2 className="text-md font-semibold">{t('plan.movement')}</h2>
      <p className="mt-0.5 mb-3 text-sm text-fg-subtle">{t('plan.movementHint')}</p>
      <dl>
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex justify-between gap-3 border-t border-border-subtle py-2.5"
          >
            <dt className="text-fg-muted">{label}</dt>
            <dd className="font-medium tabular">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}
