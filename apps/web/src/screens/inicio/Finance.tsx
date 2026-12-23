import type { PlanGroup } from '@muninn/core'
import { Button, cn, Icon, IconButton, icons, projectColor } from '@muninn/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { Ghost } from '../../components/Page'
import { dueLabel } from '../../lib/dates'
import {
  amountText,
  chargeLabel,
  entryKindOf,
  entryLabel,
  percentText,
  signedAmount,
} from '../../lib/finance'
import { eurosText, planSegments, points, shareText } from '../../lib/finance-plan'
import {
  monthReportQuery,
  monthTransactionsQuery,
  upcomingChargesQuery,
} from '../../lib/finance-queries'
import { useMuninn } from '../../lib/muninn'
import { chargeSubscription } from '../../lib/subscription-actions'
import { Logo, tone } from '../finanzas/UpcomingCharges'
import { useFinanceBase } from '../finanzas/use-finance'
import { Block, BlockLink, ListBlock } from './Block'
import type { HomeSize, PlacedBlock } from './layout'

interface Props {
  block: PlacedBlock
  size: HomeSize
}

/** Los cobros que hay que avisar, con «Apuntar». «Saltar» está en la suscripción. */
export function Charges({ block, size }: Props) {
  const { t } = useTranslation('finance')
  const { t: th } = useTranslation('home')
  const m = useMuninn()
  const qc = useQueryClient()
  const today = m.today()
  const list = useQuery(upcomingChargesQuery(m)).data ?? []
  // En una celda estrecha de la rejilla el importe baja a la segunda línea y «Apuntar» se queda en su icono.
  const narrow = size === 'desktop' && block.cols === 1
  const line = block.rows === 1
  const items = list.map((s) => (
    <li
      key={s.id}
      className={cn(
        'flex h-[51px] items-center gap-2.5 px-3.5',
        line ? 'h-14' : 'border-t border-border-subtle',
      )}
    >
      {narrow ? null : <Logo name={s.name} />}
      <Link
        to="/finance"
        search={{ view: 'subscriptions' }}
        className="flex min-w-0 flex-1 flex-col"
      >
        <span className="truncate text-base">{s.name}</span>
        <span className={cn('truncate text-xs', tone(s, today))}>
          {chargeLabel(s, today)}
          {narrow ? ` · ${amountText(s.amount, 'none')}` : null}
          {line && list.length > 1 ? ` · ${th('charges.more', { count: list.length - 1 })}` : null}
        </span>
      </Link>
      {narrow ? (
        <IconButton
          variant="primary"
          aria-label={th('charges.log', { name: s.name })}
          title={t('subs.charge')}
          icon={<icons.check />}
          onClick={() => chargeSubscription(m, qc, s)}
        />
      ) : (
        <>
          <span className="shrink-0 text-base tabular">{amountText(s.amount, 'none')}</span>
          <Button
            size="sm"
            variant="primary"
            className="max-md:h-9"
            aria-label={th('charges.log', { name: s.name })}
            onClick={() => chargeSubscription(m, qc, s)}
          >
            {t('subs.charge')}
          </Button>
        </>
      )}
    </li>
  ))
  if (line) {
    return (
      <section
        aria-label={t('subs.upcoming')}
        className="glass overflow-hidden rounded-lg glass-on:border glass-on:border-border"
      >
        <ul>{items.slice(0, 1)}</ul>
      </section>
    )
  }
  return (
    <ListBlock
      title={t('subs.upcoming')}
      target={{ to: '/finance', view: 'subscriptions' }}
      actionLabel={narrow ? undefined : th('block.all')}
      seeAllLabel={th('block.seeAllM', { count: list.length })}
      rows={block.rows}
      items={items}
      empty={null}
    />
  )
}

function Group({ group }: { group: PlanGroup }) {
  const { t } = useTranslation('finance')
  const over = group.left !== null && group.left < 0
  const used = group.targetAmount ? group.amount / group.targetAmount : 0
  return (
    <li className="flex flex-col gap-1.5">
      <span className="flex items-baseline gap-2 text-sm">
        <span className="truncate font-medium">{group.name}</span>
        {group.share === null ? null : (
          <span className="shrink-0 text-xs text-fg-subtle tabular">
            {points(group.share)}{' '}
            {t('plan.ofTarget', { pct: percentText((group.target ?? 0) / 100) })}
          </span>
        )}
        <span
          className={cn('ml-auto shrink-0 text-xs tabular', over ? 'text-danger' : 'text-fg-muted')}
        >
          {group.left === null
            ? eurosText(group.amount)
            : group.left === 0
              ? t('plan.onTarget')
              : t(over ? 'plan.over' : 'plan.left', { amount: eurosText(group.left) })}
        </span>
      </span>
      <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-border">
        <span
          className="block h-full rounded-full"
          style={{ width: `${Math.min(1, used) * 100}%`, background: projectColor(group.color) }}
        />
      </span>
    </li>
  )
}

/** «Este mes»: lo que te quedas de la nómina, del mismo informe que Finanzas › Resumen (ADR-0091). */
export function Month({ block, size }: Props) {
  const { t } = useTranslation('finance')
  const { t: th } = useTranslation('home')
  const m = useMuninn()
  const month = m.today().slice(0, 7)
  const { accounts } = useFinanceBase()
  const report = useQuery(monthReportQuery(m, month)).data
  const { lead } = block
  const title = th('month.title')
  const link = <BlockLink target={{ to: '/finance' }}>{th('month.summary')}</BlockLink>

  if (!report || !accounts) {
    return (
      <Block title={title}>
        <div aria-hidden="true" className="flex flex-col gap-3 px-3.5 pb-4">
          <Ghost className="h-10 w-1/2" />
          <Ghost className="h-3" />
        </div>
      </Block>
    )
  }
  if (!accounts.some((a) => !a.archivedAt)) {
    return (
      <Block title={t('empty.title')}>
        <div className="flex flex-col items-start gap-3 px-3.5 pb-3.5 text-sm text-fg-muted">
          <p className={cn(!lead && 'line-clamp-3')}>
            {lead ? t('empty.text') : th('month.start')}
          </p>
          <Button asChild size={lead ? 'md' : 'sm'} variant={lead ? 'primary' : 'secondary'}>
            <Link to="/finance">{th('month.open')}</Link>
          </Button>
        </div>
      </Block>
    )
  }

  const { plan } = report
  const { keep, base } = plan
  const over = keep !== null && keep.amount < 0
  // Los que se pasan, primero: es lo que hay que ver si no caben todos.
  const groups = plan.groups
    .filter((g) => g.groupId !== null)
    .sort((a, b) => Number((b.left ?? 0) < 0) - Number((a.left ?? 0) < 0))
  const worst = groups
    .filter((g) => (g.left ?? 0) < 0)
    .sort((a, b) => (a.left ?? 0) - (b.left ?? 0))[0]
  // Con menos alto (una fila de la rejilla), la cifra y los huecos encogen.
  const dense = size === 'desktop' && block.rows !== undefined
  const max = size === 'phone' || dense ? 3 : 4
  const segments = keep ? planSegments(plan) : []
  const nameOf = (key: string) =>
    key === 'keep'
      ? t('plan.keepShort')
      : (plan.groups.find((g) => g.groupId === key)?.name ?? t('plan.ungrouped'))

  return (
    <Block
      title={lead ? (keep ? t(over ? 'plan.overspent' : 'plan.keep') : title) : title}
      action={
        lead && groups.length > max ? (
          <BlockLink target={{ to: '/finance' }}>
            {th('block.seeAllM', { count: groups.length })}
          </BlockLink>
        ) : (
          link
        )
      }
    >
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col px-3.5 pb-3.5',
          'lg:justify-evenly',
          lead && !dense ? 'gap-3.5' : 'gap-2',
        )}
      >
        <div className={cn('flex flex-wrap items-baseline gap-x-3', !lead && 'flex-col gap-y-1')}>
          <span
            className={cn(
              'leading-none font-semibold tracking-tight tabular',
              lead ? cn('text-[46px]', !dense && 'lg:text-[64px]') : 'text-[38px]',
              over && 'text-danger',
            )}
          >
            {keep
              ? over
                ? percentText(Math.abs(points(keep.share)) / 100)
                : shareText(keep.share)
              : eurosText(plan.cost)}
          </span>
          <span className={cn('text-fg-muted tabular', lead ? 'text-base' : 'text-xs')}>
            {keep && base
              ? over
                ? th('month.over', { amount: eurosText(keep.amount) })
                : t('plan.keepOf', { amount: eurosText(keep.amount), base: eurosText(base) })
              : th('month.spent')}
          </span>
        </div>
        {segments.length ? (
          <div
            role="img"
            aria-label={segments.map((s) => `${nameOf(s.key)} ${percentText(s.part)}`).join(', ')}
            className={cn('flex shrink-0 gap-[3px]', lead ? 'h-2.5 lg:h-3.5' : 'h-2')}
          >
            {segments.map((s) => (
              <span
                key={s.key}
                title={nameOf(s.key)}
                className="min-w-1 rounded-xs"
                style={{
                  flexGrow: s.part,
                  flexBasis: 0,
                  background: s.color === null ? 'var(--color-accent)' : projectColor(s.color),
                }}
              />
            ))}
          </div>
        ) : null}
        {!lead ? (
          keep && plan.hasPlan ? (
            <p className={cn('truncate text-xs', worst ? 'text-danger' : 'text-success')}>
              {worst
                ? th('month.overIn', { amount: eurosText(worst.left ?? 0), group: worst.name })
                : th('month.onPlan')}
            </p>
          ) : null
        ) : !keep || !plan.hasPlan ? (
          <p className="max-w-prose text-sm text-fg-muted">
            {t(keep ? 'plan.invite' : 'plan.noSalary')}
          </p>
        ) : (
          <ul className="flex flex-col gap-3 lg:contents">
            {groups.slice(0, max).map((g) => (
              <Group key={g.groupId} group={g} />
            ))}
          </ul>
        )}
      </div>
    </Block>
  )
}

export function LastTransactions({ block }: Props) {
  const { t } = useTranslation('home')
  const m = useMuninn()
  const today = m.today()
  const { accountById, categoryById } = useFinanceBase()
  const list = useQuery(monthTransactionsQuery(m, today.slice(0, 7))).data ?? []
  return (
    <ListBlock
      title={t('transactions.title')}
      target={{ to: '/finance', view: 'transactions' }}
      actionLabel={t('block.all')}
      seeAllLabel={t('block.seeAllM', { count: list.length })}
      rows={block.rows}
      items={list.map((tx) => {
        const entry = entryKindOf(tx, accountById)
        const signed = signedAmount(tx)
        const category = tx.categoryId ? categoryById.get(tx.categoryId) : undefined
        return (
          <li
            key={tx.id}
            className="flex h-[42px] items-center gap-3 border-t border-border-subtle px-3.5 text-base"
          >
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <span className="truncate">
                {tx.concept.trim() || category?.name || entryLabel(entry)}
              </span>
              {tx.subscriptionId ? (
                <Icon name="recurring" size={13} className="shrink-0 text-fg-subtle" />
              ) : null}
            </span>
            <span className="shrink-0 text-xs text-fg-subtle">{dueLabel(tx.date, today)}</span>
            <span
              className={cn('min-w-20 shrink-0 text-right tabular', signed > 0 && 'text-success')}
            >
              {amountText(signed || tx.amount, signed ? 'auto' : 'none')}
            </span>
          </li>
        )
      })}
      empty={t('transactions.empty')}
    />
  )
}
