import type { CategorySpend, MonthPlan, MonthReport, PlanGroup } from '@muninn/core'
import { Button, Card, cn, Icon, icons, projectColor } from '@muninn/ui'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { amountText, monthLabel, monthShort, percentText } from '../../lib/finance'
import {
  byUrgency,
  eurosText,
  meterMax,
  monthInText,
  type OverviewSize,
  planSegments,
  points,
  shareText,
} from '../../lib/finance-plan'
import { useFit } from '../../lib/use-fit'

/*
 * El reparto de la nómina (lienzo «Muninn — Resumen en una pantalla»; ADR-0091 y ADR-0092). Lo calcula todo el core
 * (`report.plan`); aquí solo se pinta. Las barras conservan el color de su grupo: pasarse lo dice el texto en rojo.
 */

const colorOf = (c: string | null) => (c === null ? 'var(--color-accent)' : projectColor(c))

/** Lo que te quedas de la nómina: la cifra de la pantalla. Sin nómina conocida, lo gastado y cómo tener porcentajes. */
export function KeepHero({
  report,
  size,
  onAddIncome,
}: {
  report: MonthReport
  size: OverviewSize
  onAddIncome: () => void
}) {
  const { t } = useTranslation('finance')
  const { plan, month } = report
  const { keep, base } = plan
  const big =
    'text-[52px] leading-none font-semibold tracking-tight whitespace-nowrap tabular md:text-[60px]'
  const label = 'text-base font-medium text-fg-muted'
  const body = 'flex min-w-0 flex-1 flex-col justify-between gap-2.5 md:gap-3'
  const history = size === 'phone' ? null : <KeepHistory report={report} />
  if (!keep || !base) {
    return (
      <Card className="@container flex shrink-0 gap-8 px-4 pt-3 pb-3.5 md:px-5 md:py-5">
        <div className={body}>
          <h2 className={label}>{t('plan.spentIn', { month: monthInText(month) })}</h2>
          <span className={big}>{eurosText(plan.cost)}</span>
          <p className="max-w-prose text-sm text-fg-muted">{t('plan.noSalary')}</p>
          <Button onClick={onAddIncome} className="self-start max-md:h-11">
            <Icon name="plus" />
            {t('plan.addSalary')}
          </Button>
        </div>
        {history}
      </Card>
    )
  }
  const over = keep.amount < 0
  const diff = keep.target === null ? null : points(keep.share) - keep.target
  const min = percentText((keep.target ?? 0) / 100)
  const segments = planSegments(plan)
  const names = new Map(plan.groups.map((g) => [g.groupId ?? 'none', g]))
  const nameOf = (key: string) =>
    key === 'keep'
      ? t('plan.keepShort')
      : key === 'none'
        ? t('plan.ungrouped')
        : (names.get(key)?.name ?? '')
  return (
    <Card className="@container flex shrink-0 gap-8 px-4 pt-3 pb-3.5 md:px-5 md:py-5">
      <div className={body}>
        <h2 className={label}>{over ? t('plan.overspent') : t('plan.keep')}</h2>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className={cn(big, over && 'text-danger')}>
            {over ? percentText(Math.abs(keep.share)) : shareText(keep.share)}
          </span>
          <span className="text-md text-fg-muted tabular">
            {t(over ? 'plan.overspentOf' : 'plan.keepOf', {
              amount: eurosText(keep.amount),
              base: eurosText(base),
            })}
          </span>
        </div>
        {diff !== null ? (
          <p
            className={cn(
              'flex items-center gap-1.5 text-sm font-medium',
              diff >= 0 ? 'text-success' : 'text-danger',
            )}
          >
            <Icon name={diff >= 0 ? 'check' : 'warning'} size={14} className="shrink-0" />
            <span className="truncate">
              {diff === 0
                ? t('plan.atMinimum', { pct: min })
                : t(diff > 0 ? 'plan.aboveMinimum' : 'plan.belowMinimum', {
                    count: Math.abs(diff),
                    pct: min,
                  })}
            </span>
          </p>
        ) : null}
        <div
          role="img"
          aria-label={segments.map((s) => `${nameOf(s.key)} ${percentText(s.part)}`).join(', ')}
          className="flex h-3.5 shrink-0 gap-[3px]"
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
          <p className="text-xs text-fg-subtle">
            {t('plan.estimated', { month: monthInText(plan.baseMonth) })}
          </p>
        ) : null}
      </div>
      {history}
    </Card>
  )
}

/** La parte de la nómina que te quedaste cada mes, en %, junto a la cifra. Solo si su tarjeta es ancha. */
function KeepHistory({ report }: { report: MonthReport }) {
  const { t } = useTranslation('finance')
  const max = Math.max(0.01, ...report.history.map((h) => h.savingsRate ?? 0))
  const text = (rate: number | null) => (rate === null ? '—' : shareText(rate))
  return (
    <div className="hidden w-60 shrink-0 flex-col gap-2 @xl:flex">
      <h3 className="text-sm font-medium text-fg-muted">{t('plan.historyShort')}</h3>
      <div aria-hidden="true" className="flex min-h-28 flex-1 items-end gap-2">
        {report.history.map((h) => {
          const current = h.month === report.month
          const rate = h.savingsRate
          return (
            <div
              key={h.month}
              className="flex min-w-0 flex-1 flex-col items-center gap-1 text-xs tabular"
            >
              <span
                className={cn(
                  'whitespace-nowrap',
                  rate !== null && rate < 0 ? 'text-danger' : current ? 'text-fg' : 'text-fg-muted',
                )}
              >
                {text(rate)}
              </span>
              <span
                className={cn('w-full rounded-xs', current ? 'bg-accent' : 'bg-border-strong')}
                style={{ height: rate && rate > 0 ? Math.max(2, (rate / max) * 64) : 0 }}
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
    </div>
  )
}

export function Meter({
  group,
  max,
  className,
}: {
  group: PlanGroup
  max: number
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn('relative block h-1.5 shrink-0 rounded-xs bg-border lg:h-2', className)}
    >
      <span
        className="absolute inset-y-0 left-0 rounded-xs"
        style={{
          width: `${Math.min(100, ((group.share ?? 0) / max) * 100)}%`,
          background: projectColor(group.color),
        }}
      />
      {group.target === null ? null : (
        <span
          className="absolute -inset-y-1 w-0.5 rounded-full bg-fg"
          style={{ left: `${(group.target / 100 / max) * 100}%` }}
        />
      )}
    </span>
  )
}

/** «Te pasas 40 €», «Quedan 100 €»… y si hay que decirlo en rojo. */
export function useLeftText() {
  const { t } = useTranslation('finance')
  return (g: PlanGroup) => {
    const over = g.left !== null && g.left < 0
    const text =
      g.left === null
        ? g.groupId === null
          ? t('plan.outside')
          : t('plan.targetPct', { pct: percentText((g.target ?? 0) / 100) })
        : g.left === 0
          ? t('plan.onTarget')
          : t(over ? 'plan.over' : 'plan.left', { amount: eurosText(g.left) })
    return { over, text }
  }
}

/** Alto mínimo de una fila en el ordenador; si sobra sitio, se lo reparten. */
const ROW = 50
const rowClass = 'h-11 md:h-13 lg:h-auto lg:max-h-19 lg:min-h-0 lg:flex-1'

/** Tarjeta con filas que no crece con los datos: enseña `rows` o, sin `rows`, las que quepan. */
function RowsCard({
  title,
  items,
  rows,
  onSeeAll,
  seeAll,
  action,
  footer,
}: {
  title: string
  items: ReactNode[]
  rows?: number
  onSeeAll: () => void
  /** El enlace cuando no caben todas: «Ver los 7». */
  seeAll: string
  action?: ReactNode
  footer?: ReactNode
}) {
  const { ref, fit } = useFit(rows === undefined, items.length, ROW)
  const shown = items.slice(0, rows ?? fit)
  return (
    <Card className="@container flex min-w-0 flex-col overflow-hidden pb-1 lg:min-h-0 lg:flex-1">
      <div className="flex h-10 shrink-0 items-center gap-4 px-4 pt-1 md:px-5">
        <h2 className="mr-auto truncate text-md font-semibold">{title}</h2>
        {shown.length < items.length ? <LinkButton onClick={onSeeAll}>{seeAll}</LinkButton> : null}
        {action}
      </div>
      <ul ref={ref} className="flex flex-col lg:min-h-0 lg:flex-1">
        {shown}
      </ul>
      {footer}
    </Card>
  )
}

export function LinkButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="relative shrink-0 cursor-pointer text-sm text-accent after:absolute after:-inset-2.5 hover:text-accent-hover"
    >
      {children}
    </button>
  )
}

export function GroupRow({
  group: g,
  max,
  onOpen,
}: {
  group: PlanGroup
  max: number
  onOpen: () => void
}) {
  const { t } = useTranslation('finance')
  const { over, text } = useLeftText()(g)
  return (
    <li className={cn('flex border-t border-border-subtle', rowClass)}>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-4 px-4 text-left outline-none transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent md:px-5"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-2">
          <span className="flex items-baseline gap-2 leading-tight">
            <span className="truncate text-base font-medium">
              {g.groupId === null ? t('plan.ungrouped') : g.name}
            </span>
            {g.share === null ? null : (
              <span className="shrink-0 text-xs text-fg-subtle tabular lg:order-last lg:min-w-20 lg:text-right">
                <span className="lg:text-md lg:font-semibold lg:text-fg">
                  {g.target === null ? shareText(g.share) : points(g.share)}
                </span>
                {g.target === null
                  ? null
                  : ` ${t('plan.ofTarget', { pct: percentText(g.target / 100) })}`}
              </span>
            )}
            <span
              className={cn(
                'shrink-0 text-sm text-fg-subtle tabular',
                g.share !== null && 'max-lg:hidden @max-md:hidden',
              )}
            >
              {eurosText(g.amount)}
            </span>
            <span
              className={cn(
                'ml-auto shrink-0 text-sm tabular',
                over ? 'font-medium text-danger' : 'text-fg-muted',
              )}
            >
              {text}
            </span>
          </span>
          <Meter group={g} max={max} />
        </span>
        <icons.chevronRight
          size={15}
          aria-hidden="true"
          className="shrink-0 text-fg-subtle max-lg:hidden"
        />
      </button>
    </li>
  )
}

/** «Tu plan»: cada grupo con su parte de la nómina frente al objetivo, y primero los que se pasan. */
export function PlanGroups({
  plan,
  rows,
  onOpen,
  onSeeAll,
  onEdit,
}: {
  plan: MonthPlan
  rows?: number
  onOpen: (group: PlanGroup) => void
  onSeeAll: () => void
  onEdit: () => void
}) {
  const { t } = useTranslation('finance')
  const max = meterMax(plan.groups)
  return (
    <RowsCard
      title={t('plan.title')}
      rows={rows}
      onSeeAll={onSeeAll}
      seeAll={t('plan.seeAllGroups', { count: plan.groups.length })}
      action={<LinkButton onClick={onEdit}>{t('plan.change')}</LinkButton>}
      items={byUrgency(plan.groups).map((g) => (
        <GroupRow key={g.groupId ?? 'none'} group={g} max={max} onOpen={() => onOpen(g)} />
      ))}
    />
  )
}

export function SpendRow({ spend: c, max }: { spend: CategorySpend; max: number }) {
  const { t } = useTranslation('finance')
  return (
    <li
      className={cn(
        'flex flex-col justify-center gap-2 border-t border-border-subtle px-4 md:px-5',
        rowClass,
      )}
    >
      <span className="flex items-baseline gap-2 leading-tight tabular">
        <span className="mr-auto truncate text-base font-medium">
          {c.categoryId === null ? t('noCategory') : c.name}
        </span>
        <span className="shrink-0 text-sm text-fg-subtle">{eurosText(c.amount)}</span>
        {c.share === null ? null : (
          <span className="min-w-10 shrink-0 text-right font-semibold">{shareText(c.share)}</span>
        )}
      </span>
      <span aria-hidden="true" className="h-1.5 shrink-0 rounded-xs bg-border lg:h-2">
        <span
          className="block h-full rounded-xs"
          style={{
            width: `${Math.max(1, (c.amount / max) * 100)}%`,
            background: projectColor(c.color),
          }}
        />
      </span>
    </li>
  )
}

/** Sin plan: en qué se va la nómina, por categoría, y la invitación a ponerle objetivos. */
export function SpendWithoutPlan({
  report,
  rows,
  onSeeAll,
  onCreate,
}: {
  report: MonthReport
  rows?: number
  onSeeAll: () => void
  onCreate: () => void
}) {
  const { t } = useTranslation('finance')
  const list = report.byCategory.filter((c) => c.amount > 0)
  const max = Math.max(1, ...list.map((c) => c.amount))
  return (
    <>
      <RowsCard
        title={t(report.plan.base ? 'plan.whereSalaryGoes' : 'panel.whereMoneyGoes')}
        rows={rows}
        onSeeAll={onSeeAll}
        seeAll={t('plan.seeAllCategories', { count: list.length })}
        items={list.map((c) => <SpendRow key={c.categoryId ?? 'none'} spend={c} max={max} />)}
        footer={
          list.length === 0 ? (
            <p className="px-4 pb-3 text-sm text-fg-subtle md:px-5">{t('panel.noExpenses')}</p>
          ) : null
        }
      />
      <Card className="flex shrink-0 items-center gap-3 py-2 pr-2 pl-4 md:py-2.5 md:pr-2.5 md:pl-5">
        <p className="min-w-0 flex-1 text-sm text-fg-muted">{t('plan.inviteShort')}</p>
        <Button variant="primary" className="shrink-0 max-md:h-11" onClick={onCreate}>
          {t('plan.create')}
        </Button>
      </Card>
    </>
  )
}

const movementRows = (report: MonthReport) =>
  [
    ['panel.income', amountText(report.income, 'none')],
    ['panel.expenses', amountText(report.expenses, 'none')],
    ['plan.toSavings', amountText(report.savings)],
    ['plan.invested', amountText(report.investment)],
    ['plan.dayToDay', amountText(report.free)],
  ] as const

/** El movimiento de las cuentas (ADR-0089): todo lo que entró y salió, sin descontar devoluciones. */
export function AccountsMovement({ report }: { report: MonthReport }) {
  const { t } = useTranslation('finance')
  return (
    <Card className="flex max-h-100 min-h-0 flex-1 flex-col overflow-hidden pb-1">
      <div className="shrink-0 px-5 pt-3.5 pb-2.5">
        <h2 className="text-md font-semibold">{t('plan.movement')}</h2>
        <p className="mt-0.5 text-xs text-fg-subtle">{t('plan.movementHint')}</p>
      </div>
      <MovementList report={report} className="min-h-0 flex-1 px-5 text-base" />
    </Card>
  )
}

export function MovementList({ report, className }: { report: MonthReport; className?: string }) {
  const { t } = useTranslation('finance')
  return (
    <dl className={cn('flex flex-col', className)}>
      {movementRows(report).map(([label, value]) => (
        <div
          key={label}
          className="-mx-5 flex min-h-8.5 flex-1 items-center justify-between gap-3 border-t border-border-subtle px-5"
        >
          <dt className="truncate text-fg-muted">{t(label)}</dt>
          <dd className="shrink-0 font-medium tabular">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Lo mismo en una línea, para el teléfono y la tableta: tres cifras, y al tocarlas, todas. */
export function MovementStrip({ report, onOpen }: { report: MonthReport; onOpen: () => void }) {
  const { t } = useTranslation('finance')
  const euros = (cents: number) => `${cents > 0 ? '+' : cents < 0 ? '−' : ''}${eurosText(cents)}`
  const cells = [
    [t('plan.moneyIn'), eurosText(report.income)],
    [t('plan.moneyOut'), eurosText(report.expenses)],
    [t('plan.dayToDay'), euros(report.free)],
  ]
  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        aria-label={`${t('plan.movement')}: ${cells.map((c) => c.join(' ')).join(', ')}`}
        onClick={onOpen}
        className="flex h-14 w-full md:h-15 cursor-pointer items-center gap-2 pr-3 pl-4 text-left outline-none hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent md:pl-5"
      >
        {cells.map(([label, value]) => (
          <span key={label} className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-xs text-fg-subtle">{label}</span>
            <span className="truncate text-base font-semibold tabular">{value}</span>
          </span>
        ))}
        <icons.chevronRight size={16} aria-hidden="true" className="shrink-0 text-fg-subtle" />
      </button>
    </Card>
  )
}
