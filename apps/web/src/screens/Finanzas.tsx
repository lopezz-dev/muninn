import type { AccountWithBalance, Transaction } from '@muninn/core'
import {
  Button,
  Card,
  cn,
  Dialog,
  DialogContent,
  Icon,
  IconButton,
  icons,
  MonthPicker,
  SegmentedControl,
  SheetContent,
} from '@muninn/ui'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState, Ghost, Page, PageHeader } from '../components/Page'
import { monthLabel, monthShort, shiftMonth } from '../lib/finance'
import { useMuninn } from '../lib/muninn'
import { useIsDesktop } from '../lib/use-media'
import type { FinanceView } from '../router'
import { AccountDialog, Accounts } from './finanzas/Accounts'
import { Investments } from './finanzas/Investments'
import { Movements } from './finanzas/Movements'
import { Overview } from './finanzas/Overview'
import { SubscriptionsView } from './finanzas/Subscriptions'
import { TransactionForm } from './finanzas/TransactionForm'
import { useFinanceBase } from './finanzas/use-finance'

const route = getRouteApi('/_app/finance')

// Los valores van en la URL y no se traducen; las etiquetas, al pintar.
const VIEWS: FinanceView[] = [
  'overview',
  'investments',
  'transactions',
  'subscriptions',
  'accounts',
]

/**
 * Finanzas (Finanzas.dc.html, Movimientos.dc.html y sus versiones móviles; ADR-0037): cuentas con su saldo,
 * movimientos del mes con filtros, alta rápida y cuentas y categorías editables. La vista va en la URL.
 */
export function Finanzas() {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const desktop = useIsDesktop()
  const navigate = useNavigate()
  const view = route.useSearch().view ?? 'overview'
  const today = m.today()
  const [month, setMonth] = useState(today.slice(0, 7))
  const { accounts, categories, accountById, categoryById, loading, error } = useFinanceBase()
  // Alta (`editing` vacío) o edición de un movimiento en un diálogo (o una hoja, en móvil).
  const [txDialog, setTxDialog] = useState<{
    open: boolean
    editing?: Transaction
    /** Alta de la nómina desde el Resumen: ya con su tipo y su categoría. */
    salary?: boolean
  }>({ open: false })
  const [accountDialog, setAccountDialog] = useState<{
    open: boolean
    editing?: AccountWithBalance
  }>({ open: false })

  // Al llegar a Movimientos desde un grupo del plan, ya filtrados por su categoría.
  const [categoryId, setCategoryId] = useState<string | null>(null)

  const setView = (next: FinanceView) =>
    navigate({ to: '/finance', search: next === 'overview' ? {} : { view: next }, replace: true })
  const openTx = (tx?: Transaction) => setTxDialog({ open: true, editing: tx })

  const hasAccounts = Boolean(accounts?.some((a) => !a.archivedAt))
  const hasMonth = view === 'transactions' || view === 'overview'
  // En escritorio, la vista Movimientos lleva el alta fija a la derecha (como el diseño).
  const inlineForm = desktop && view === 'transactions'

  const monthButton = (
    <MonthPicker value={month} onChange={setMonth} current={today.slice(0, 7)}>
      <button
        type="button"
        aria-label={t('month.pick', { month: monthLabel(month) })}
        className="inline-flex h-11 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 text-sm font-medium outline-none hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent data-[state=open]:bg-surface-hover"
      >
        <span aria-live="polite">{`${monthShort(month)} ${month.slice(0, 4)}`}</span>
        <icons.chevronDown size={12} className="text-fg-subtle" />
      </button>
    </MonthPicker>
  )
  const monthNav = (
    <div className="flex items-center gap-1">
      <IconButton
        aria-label={t('month.previous')}
        icon={<icons.chevronLeft />}
        variant="secondary"
        onClick={() => setMonth((mo) => shiftMonth(mo, -1))}
        className="size-8"
      />
      <MonthPicker value={month} onChange={setMonth} current={today.slice(0, 7)}>
        <button
          type="button"
          aria-label={t('month.pick', { month: monthLabel(month) })}
          className="inline-flex h-8 min-w-[120px] cursor-pointer items-center justify-center gap-1.5 rounded-full px-3 text-sm font-medium outline-none transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent data-[state=open]:bg-surface-hover"
        >
          <span aria-live="polite">{monthLabel(month)}</span>
          <icons.chevronDown size={12} className="text-fg-subtle" />
        </button>
      </MonthPicker>
      <IconButton
        aria-label={t('month.next')}
        icon={<icons.chevronRight />}
        variant="secondary"
        onClick={() => setMonth((mo) => shiftMonth(mo, 1))}
        className="size-8"
      />
    </div>
  )

  const form =
    accounts && categories ? (
      <TransactionForm
        key={txDialog.editing?.id ?? 'new'}
        accounts={accounts}
        categories={categories}
        today={today}
        editing={txDialog.editing}
        salary={txDialog.salary}
        large={!desktop}
        onDone={() => setTxDialog({ open: false })}
      />
    ) : null

  let body: ReactNode
  if (loading) {
    body = (
      <div className="flex flex-col gap-3" aria-hidden="true">
        <Ghost className="h-24" />
        <Ghost className="h-48 opacity-60" />
      </div>
    )
  } else if (error || !accounts || !categories) {
    body = (
      <EmptyState icon="warning" title={t('loadFailed')}>
        {t('loadFailedHint')}
      </EmptyState>
    )
  } else if (!hasAccounts) {
    body = (
      <EmptyState
        icon="finance"
        title={t('empty.title')}
        actions={
          <Button variant="primary" onClick={() => setAccountDialog({ open: true })}>
            <Icon name="plus" />
            {t('empty.action')}
          </Button>
        }
      >
        {t('empty.text')}
      </EmptyState>
    )
  } else if (view === 'investments') {
    body = (
      <Investments
        accounts={accounts}
        today={today}
        onNewAccount={() => setAccountDialog({ open: true })}
      />
    )
  } else if (view === 'subscriptions') {
    body = <SubscriptionsView accounts={accounts} categories={categories} today={today} />
  } else if (view === 'accounts') {
    body = (
      <Accounts
        accounts={accounts}
        categories={categories}
        onNewAccount={() => setAccountDialog({ open: true })}
        onEditAccount={(a) => setAccountDialog({ open: true, editing: a })}
      />
    )
  } else if (view === 'transactions') {
    const list = (
      <Movements
        month={month}
        today={today}
        accounts={accounts}
        categories={categories}
        accountById={accountById}
        categoryById={categoryById}
        initialCategoryId={categoryId}
        onOpen={openTx}
      />
    )
    body = inlineForm ? (
      // lg: la pantalla mide lo que la ventana (ADR-0050); la lista hace scroll dentro de su tarjeta y el
      // formulario se queda a la vista.
      <div className="grid grid-cols-1 items-start gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[minmax(0,1fr)]">
        {list}
        <Card
          aria-label={t('newTransaction')}
          className="flex flex-col gap-3 p-4 lg:max-h-full lg:overflow-y-auto"
        >
          <h2 className="text-md font-semibold">{t('newTransaction')}</h2>
          <TransactionForm accounts={accounts} categories={categories} today={today} />
        </Card>
      </div>
    ) : (
      list
    )
  } else {
    body = (
      <Overview
        month={month}
        categories={categories}
        categoryById={categoryById}
        onAddIncome={() => setTxDialog({ open: true, salary: true })}
        onSubscriptions={() => void setView('subscriptions')}
        onTransactions={(id) => {
          setCategoryId(id ?? null)
          void setView('transactions')
        }}
      />
    )
  }

  const title = txDialog.editing ? t('editTransaction') : t('newTransaction')

  return (
    <Page className={cn('max-md:gap-2.5', (inlineForm || view === 'overview') && 'lg:min-h-0')}>
      {/* Cabecera y pestañas fijas en todas las vistas: al cambiar de pestaña no se mueve nada de arriba. */}
      <PageHeader
        title={t('title')}
        description={desktop ? t('description') : undefined}
        inlineActions
        actions={
          hasAccounts && !inlineForm ? (
            desktop ? (
              <Button
                variant={view === 'investments' ? 'secondary' : 'primary'}
                onClick={() => openTx()}
              >
                <Icon name="plus" />
                {t('transactionButton')}
              </Button>
            ) : (
              // En el teléfono, el mes y el + junto al título, como en Proyectos y Notas: no gastan una fila.
              <>
                {hasMonth ? monthButton : null}
                <IconButton
                  aria-label={t('newTransaction')}
                  icon={<icons.plus />}
                  variant={view === 'investments' ? 'secondary' : 'primary'}
                  onClick={() => openTx()}
                  className="size-11"
                />
              </>
            )
          ) : null
        }
      />
      {hasAccounts ? (
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          {/* Cinco pestañas no caben en un teléfono: la tira se desliza de lado sin mover la página. */}
          <div className="-mx-4 overflow-x-auto pl-4 pr-16 [mask-image:linear-gradient(to_right,black_85%,transparent)] [scrollbar-width:none] md:mx-0 md:overflow-visible md:px-0 md:[mask-image:none]">
            <SegmentedControl
              aria-label={t('sectionNav')}
              value={view}
              onValueChange={(next) => {
                setCategoryId(null)
                void setView(next)
              }}
              options={VIEWS.map((v) => ({ value: v, label: t(`views.${v}`) }))}
              size={desktop ? 'md' : 'lg'}
              className="w-max"
            />
          </div>
          {desktop && hasMonth ? monthNav : null}
        </div>
      ) : null}
      {body}

      <Dialog open={txDialog.open} onOpenChange={(open) => setTxDialog((d) => ({ ...d, open }))}>
        {desktop ? (
          <DialogContent title={title}>{txDialog.open ? form : null}</DialogContent>
        ) : (
          <SheetContent side="bottom" title={title}>
            {txDialog.open ? form : null}
          </SheetContent>
        )}
      </Dialog>
      <AccountDialog
        open={accountDialog.open}
        editing={accountDialog.editing}
        onOpenChange={(open) => setAccountDialog((d) => ({ ...d, open }))}
      />
    </Page>
  )
}
