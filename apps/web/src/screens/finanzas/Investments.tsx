import type { AccountWithBalance, InvestTrade, Portfolio, Position } from '@muninn/core'
import { exposureSplit, fxShock } from '@muninn/core'
import {
  Button,
  Card,
  CardHeader,
  Chip,
  Dialog,
  DialogContent,
  Icon,
  IconButton,
  icons,
  projectColor,
  SegmentedControl,
  SheetContent,
  TextField,
} from '@muninn/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState, Ghost } from '../../components/Page'
import { intlLocale } from '../../i18n'
import { amountText, shiftMonth } from '../../lib/finance'
import {
  fxEffectQuery,
  instrumentsQuery,
  portfolioQuery,
  tradesQuery,
} from '../../lib/finance-queries'
import {
  currencyName,
  moneyIn,
  pctText,
  priceDateText,
  priceText,
  quantityText,
  SERIES_COLORS,
  signedPct,
  toneOf,
} from '../../lib/invest'
import { archiveTrade, setPrice } from '../../lib/invest-actions'
import { useMuninn } from '../../lib/muninn'
import { useIsDesktop } from '../../lib/use-media'
import { parseDecimal, TradeForm } from './TradeForm'
import { type Range, ValueChart } from './ValueChart'

const ALL = '__all__'

/** Color de una divisa de exposición: el dólar siempre azul, el euro verde azulado y el resto por orden. */
function currencyColor(code: string, index: number) {
  if (code === 'USD') return projectColor('blue')
  if (code === 'EUR') return projectColor('teal')
  return projectColor(SERIES_COLORS[(index % (SERIES_COLORS.length - 2)) + 2] ?? 'gray')
}

const badgeColor = (index: number) =>
  projectColor(SERIES_COLORS[index % SERIES_COLORS.length] ?? 'gray')

interface Props {
  accounts: AccountWithBalance[]
  today: string
  onNewAccount: () => void
}

/**
 * Finanzas › Inversiones (lienzo «Muninn — Inversiones»; ADR-0086): lo que vale la cartera, lo aportado y la ganancia,
 * las posiciones como el Portfolio de IBKR y cuánto se mueve con cada divisa. Todo lo calcula el core.
 */
export function Investments({ accounts, today, onNewAccount }: Props) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const desktop = useIsDesktop()
  const investAccounts = accounts.filter((a) => a.kind === 'investment' && !a.archivedAt)
  const [selected, setSelected] = useState(ALL)
  const accountId =
    selected === ALL || !investAccounts.some((a) => a.id === selected) ? null : selected
  const portfolio = useQuery({
    ...portfolioQuery(m, accountId),
    enabled: investAccounts.length > 0,
  })
  const instruments = useQuery(instrumentsQuery(m))
  const [tradeDialog, setTradeDialog] = useState<{
    open: boolean
    initial?: { accountId?: string; instrumentId?: string; kind?: 'buy' | 'sell' }
  }>({ open: false })
  const [position, setPosition] = useState<Position | null>(null)
  const [fxOpen, setFxOpen] = useState(false)
  const [range, setRange] = useState<Range>('1m')

  if (investAccounts.length === 0) {
    return (
      <EmptyState
        icon="finance"
        title={t('invest.empty.title')}
        actions={
          <Button variant="primary" onClick={onNewAccount}>
            <Icon name="plus" />
            {t('invest.empty.action')}
          </Button>
        }
      >
        {t('invest.empty.text')}
      </EmptyState>
    )
  }

  const p = portfolio.data
  const openTrade = (initial?: {
    accountId?: string
    instrumentId?: string
    kind?: 'buy' | 'sell'
  }) => setTradeDialog({ open: true, initial: initial ?? (accountId ? { accountId } : undefined) })

  const tradeForm =
    tradeDialog.open && instruments.data ? (
      <TradeForm
        accounts={accounts}
        instruments={instruments.data}
        today={today}
        initial={tradeDialog.initial}
        large={!desktop}
        onDone={() => setTradeDialog({ open: false })}
      />
    ) : null

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {investAccounts.length > 1 ? (
          <SegmentedControl
            aria-label={t('invest.accountPicker')}
            value={accountId ?? ALL}
            onValueChange={setSelected}
            options={[
              { value: ALL, label: t('invest.allAccounts') },
              ...investAccounts.map((a) => ({ value: a.id, label: a.name })),
            ]}
            size={desktop ? 'md' : 'lg'}
          />
        ) : (
          <span className="text-sm text-fg-muted">{investAccounts[0]?.name}</span>
        )}
        <Button variant="primary" size={desktop ? 'md' : 'lg'} onClick={() => openTrade()}>
          <Icon name="plus" />
          {t('invest.recordTrade')}
        </Button>
      </div>

      {!p ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3" aria-hidden="true">
          <Ghost className="h-48 lg:col-span-2" />
          <Ghost className="h-48" />
          <Ghost className="h-64 lg:col-span-3" />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <ValueCard
              portfolio={p}
              accountId={accountId}
              today={today}
              range={range}
              onRangeChange={setRange}
              className="lg:col-span-2"
            />
            <CurrencyCard portfolio={p} onOpen={() => setFxOpen(true)} />
          </div>
          <PositionsCard
            portfolio={p}
            desktop={desktop}
            showAccount={accountId === null && investAccounts.length > 1}
            onOpen={setPosition}
            onRecord={() => openTrade({ accountId: accountId ?? undefined })}
          />
        </>
      )}

      <Dialog
        open={tradeDialog.open}
        onOpenChange={(open) => setTradeDialog((d) => ({ ...d, open }))}
      >
        {desktop ? (
          <DialogContent title={t('invest.recordTrade')}>{tradeForm}</DialogContent>
        ) : (
          <SheetContent side="bottom" title={t('invest.recordTrade')}>
            {tradeForm}
          </SheetContent>
        )}
      </Dialog>
      <Dialog open={position !== null} onOpenChange={(open) => (open ? null : setPosition(null))}>
        {position ? (
          <Overlay desktop={desktop} title={position.symbol}>
            <PositionDetail
              position={position}
              today={today}
              onTrade={(kind) => {
                setPosition(null)
                openTrade({
                  accountId: position.accountId,
                  instrumentId: position.instrumentId,
                  kind,
                })
              }}
            />
          </Overlay>
        ) : null}
      </Dialog>
      <Dialog open={fxOpen} onOpenChange={setFxOpen}>
        {fxOpen && p ? (
          <Overlay desktop={desktop} title={t('invest.fx.title')}>
            <CurrencyPanel portfolio={p} accountId={accountId} today={today} />
          </Overlay>
        ) : null}
      </Dialog>
    </div>
  )
}

function Overlay({
  desktop,
  title,
  children,
}: {
  desktop: boolean
  title: string
  children: ReactNode
}) {
  return desktop ? (
    <DialogContent title={title}>{children}</DialogContent>
  ) : (
    <SheetContent side="bottom" title={title}>
      {children}
    </SheetContent>
  )
}

function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string
  value: string
  sub?: string
  tone?: string
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs text-fg-subtle">{label}</span>
      <span className={`font-mono text-sm font-semibold tabular md:text-md ${tone ?? ''}`}>
        {value}
      </span>
      {sub ? (
        <span className={`font-mono text-xs tabular ${tone ?? 'text-fg-subtle'}`}>{sub}</span>
      ) : null}
    </div>
  )
}

/** Cabecera: valor de la cartera, lo que ha cambiado en el último cierre, ganancia, aportado y efectivo. */
function ValueCard({
  portfolio: p,
  accountId,
  today,
  range,
  onRangeChange,
  className,
}: {
  portfolio: Portfolio
  accountId: string | null
  today: string
  range: Range
  onRangeChange: (range: Range) => void
  className?: string
}) {
  const { t } = useTranslation('finance')
  const { totals } = p
  const dayPct =
    totals.positionsValue - totals.dayChange > 0
      ? totals.dayChange / (totals.positionsValue - totals.dayChange)
      : null
  const latest =
    p.positions
      .map((x) => x.priceDate)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null
  return (
    <Card className={`flex flex-col gap-5 p-5 md:p-6 ${className ?? ''}`}>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm text-fg-muted">{t('invest.value')}</span>
        <span className="font-mono text-4xl font-semibold tracking-tight tabular">
          {amountText(totals.value, 'none')}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {p.positions.length > 0 ? (
            <Chip className={toneOf(totals.dayChange)}>
              {amountText(totals.dayChange)} · {signedPct(dayPct)}
            </Chip>
          ) : null}
          <span className="text-xs text-fg-subtle">{priceDateText(latest)}</span>
        </span>
      </div>
      <ValueChart accountId={accountId} today={today} range={range} onRangeChange={onRangeChange} />
      <div className="grid grid-cols-3 gap-3 rounded-lg bg-surface-raised p-4">
        <Stat
          label={t('invest.gain')}
          value={amountText(totals.gain)}
          sub={signedPct(totals.gainPct)}
          tone={toneOf(totals.gain)}
        />
        <Stat label={t('invest.contributed')} value={amountText(totals.contributed, 'none')} />
        <Stat
          label={t('invest.cash')}
          value={amountText(totals.cash)}
          tone={totals.cash < 0 ? 'text-danger' : undefined}
        />
      </div>
      {totals.cash < 0 ? <p className="text-xs text-fg-muted">{t('invest.negativeCash')}</p> : null}
      {p.oldestPriceDate && latest && p.oldestPriceDate < latest ? (
        <p className="text-xs text-fg-subtle">
          {t('invest.stalePrices', { date: priceDateText(p.oldestPriceDate) })}
        </p>
      ) : null}
    </Card>
  )
}

/** Divisas en corto: cuánto se mueve con la divisa principal, el reparto y el «si baja un 5 %». */
function CurrencyCard({ portfolio: p, onOpen }: { portfolio: Portfolio; onOpen: () => void }) {
  const { t } = useTranslation('finance')
  const top = p.byExposure.find((b) => b.key !== 'EUR')
  const shock = top ? fxShock(p, top.key, 0.05) : 0
  return (
    <Card className="flex flex-col gap-4 p-5 md:p-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-md font-semibold">{t('invest.fx.title')}</h2>
        <Chip>{t('invest.fx.estimate')}</Chip>
      </div>
      {p.positions.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('invest.fx.empty')}</p>
      ) : (
        <>
          {top ? (
            <div className="flex flex-col gap-1">
              <span className="font-mono text-3xl font-semibold tabular">
                {pctText(top.weight, 0)}
              </span>
              <span className="text-sm text-fg-muted">
                {t('invest.fx.movesWith', { currency: currencyName(top.key, { inline: true }) })}
              </span>
            </div>
          ) : (
            <p className="text-sm text-fg-muted">{t('invest.fx.allEuro')}</p>
          )}
          <ExposureBar rows={p.byExposure} />
          <ul className="flex flex-col gap-2">
            {p.byExposure.map((b, i) => (
              <li key={b.key} className="flex items-center gap-2.5 text-sm">
                <span
                  aria-hidden="true"
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ background: currencyColor(b.key, i) }}
                />
                <span className="min-w-0 flex-1 truncate">{currencyName(b.key)}</span>
                <span className="font-mono font-semibold tabular">{pctText(b.weight, 0)}</span>
              </li>
            ))}
          </ul>
          {top ? (
            <p className="border-t border-border-subtle pt-3 text-sm text-fg-muted">
              {t('invest.fx.shock', {
                currency: top.key,
                amount: amountText(Math.abs(shock), 'none'),
              })}
            </p>
          ) : null}
          <Button variant="secondary" onClick={onOpen} className="mt-auto self-start">
            {t('invest.fx.open')}
          </Button>
        </>
      )}
    </Card>
  )
}

function ExposureBar({ rows }: { rows: Portfolio['byExposure'] }) {
  return (
    <div aria-hidden="true" className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
      {rows.map((b, i) => (
        <span
          key={b.key}
          className="h-full rounded-full"
          style={{ flex: Math.max(b.weight, 0.005), background: currencyColor(b.key, i) }}
        />
      ))}
    </div>
  )
}

/** Posiciones: tabla como la de IBKR en el ordenador y lista en el teléfono. */
function PositionsCard({
  portfolio: p,
  desktop,
  showAccount,
  onOpen,
  onRecord,
}: {
  portfolio: Portfolio
  desktop: boolean
  showAccount: boolean
  onOpen: (p: Position) => void
  onRecord: () => void
}) {
  const { t } = useTranslation('finance')
  const names = new Map(p.accounts.map((a) => [a.accountId, a.name]))
  const order = new Map(
    [...new Set(p.positions.map((x) => x.instrumentId))].map((id, i) => [id, i] as const),
  )
  if (p.positions.length === 0) {
    return (
      <Card className="flex flex-col items-start gap-3 p-5 md:p-6">
        <h2 className="text-md font-semibold">{t('invest.positions')}</h2>
        <p className="max-w-prose text-sm text-fg-muted">{t('invest.noPositions')}</p>
        <Button variant="secondary" onClick={onRecord}>
          <Icon name="plus" />
          {t('invest.recordOpening')}
        </Button>
      </Card>
    )
  }
  const badge = (x: Position) => (
    <span
      aria-hidden="true"
      className="grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold text-bg"
      style={{ background: badgeColor(order.get(x.instrumentId) ?? 0) }}
    >
      {x.symbol.slice(0, 2)}
    </span>
  )
  const dayPct = (x: Position) =>
    x.previousPrice && x.lastPrice ? x.lastPrice / x.previousPrice - 1 : null

  if (!desktop) {
    return (
      <Card className="flex flex-col">
        <CardHeader title={t('invest.positions')} />
        <ul className="flex flex-col pb-1.5">
          {p.positions.map((x) => (
            <li key={`${x.accountId}|${x.instrumentId}`} className="border-t border-border-subtle">
              <button
                type="button"
                onClick={() => onOpen(x)}
                className="flex min-h-[68px] w-full cursor-pointer items-center gap-3 px-4 text-left outline-none focus-visible:bg-surface-hover"
              >
                {badge(x)}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="font-semibold">{x.symbol}</span>
                  <span className="truncate text-xs text-fg-subtle">
                    {quantityText(x.quantity)} · {showAccount ? names.get(x.accountId) : x.name}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5">
                  <span className="font-mono font-semibold tabular">
                    {amountText(x.valueEur, 'none')}
                  </span>
                  <span className={`font-mono text-xs tabular ${toneOf(x.unrealized)}`}>
                    {amountText(x.unrealized)} · {signedPct(x.unrealizedPct)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
    )
  }

  const thBase = 'h-11 px-3 text-xs font-medium text-fg-subtle whitespace-nowrap'
  const th = `${thBase} text-right`
  const thLeft = `${thBase} text-left`
  const td = 'h-[60px] px-3 text-right font-mono tabular whitespace-nowrap'
  return (
    <Card className="flex flex-col overflow-hidden">
      <CardHeader title={t('invest.positions')} />
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th scope="col" className={`${thLeft} pl-4`}>
                {t('invest.col.instrument')}
              </th>
              <th scope="col" className={th}>
                {t('invest.col.quantity')}
              </th>
              <th scope="col" className={th}>
                {t('invest.col.last')}
              </th>
              <th scope="col" className={th}>
                {t('invest.col.day')}
              </th>
              <th scope="col" className={th}>
                {t('invest.col.value')}
              </th>
              <th scope="col" className={th}>
                {t('invest.col.average')}
              </th>
              <th scope="col" className={th}>
                {t('invest.col.cost')}
              </th>
              <th scope="col" className={th}>
                {t('invest.col.gain')}
              </th>
              <th scope="col" className={`${th} pr-4`}>
                {t('invest.col.weight')}
              </th>
            </tr>
          </thead>
          <tbody>
            {p.positions.map((x) => (
              <tr
                key={`${x.accountId}|${x.instrumentId}`}
                className="cursor-pointer border-t border-border-subtle hover:bg-surface-hover"
                onClick={() => onOpen(x)}
              >
                <td className="h-[60px] pl-4">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      onOpen(x)
                    }}
                    className="flex cursor-pointer items-center gap-3 text-left outline-none focus-visible:underline"
                  >
                    {badge(x)}
                    <span className="flex min-w-0 flex-col">
                      <span className="font-semibold">{x.symbol}</span>
                      <span className="max-w-56 truncate text-xs text-fg-subtle">
                        {showAccount ? `${names.get(x.accountId)} · ${x.name}` : x.name}
                      </span>
                    </span>
                  </button>
                </td>
                <td className={td}>{quantityText(x.quantity)}</td>
                <td className={td}>
                  {x.lastPrice === null ? '—' : priceText(x.lastPrice, x.currency)}
                </td>
                <td className={`${td} ${toneOf(dayPct(x) ?? 0)}`}>{signedPct(dayPct(x))}</td>
                <td className={`${td} font-semibold`}>{amountText(x.valueEur, 'none')}</td>
                <td className={td}>{priceText(x.averagePrice, x.currency)}</td>
                <td className={td}>{amountText(x.costEur, 'none')}</td>
                <td className={`${td} font-semibold ${toneOf(x.unrealized)}`}>
                  {amountText(x.unrealized)} · {signedPct(x.unrealizedPct)}
                </td>
                <td className={`${td} pr-4`}>{pctText(x.weight, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {p.positions.some((x) => !x.priced) ? (
        <p className="border-t border-border-subtle px-4 py-3 text-xs text-fg-subtle">
          {t('invest.unpricedHint')}
        </p>
      ) : null}
    </Card>
  )
}

/** Detalle de una posición: precio, tu posición, la divisa por dentro, sus operaciones y poner el cierre de hoy. */
function PositionDetail({
  position: x,
  today,
  onTrade,
}: {
  position: Position
  today: string
  onTrade: (kind: 'buy' | 'sell') => void
}) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const qc = useQueryClient()
  const trades = useQuery(tradesQuery(m, x.accountId))
  const own = (trades.data ?? []).filter((tr) => tr.instrumentId === x.instrumentId)
  const exposure = exposureSplit(x.valueEur, x.exposure, x.currency).filter(([, v]) => v > 0)
  const usdPart = exposure.find(([c]) => c !== 'EUR')
  const [price, setPriceText] = useState('')
  const [saving, setSaving] = useState(false)

  const savePrice = async (e: FormEvent) => {
    e.preventDefault()
    const value = parseDecimal(price)
    if (!value) return
    setSaving(true)
    const previous = x.priceDate === today ? x.lastPrice : null
    if (
      await setPrice(
        m,
        qc,
        { instrumentId: x.instrumentId, date: today, price: value },
        previous,
        x.symbol,
      )
    ) {
      setPriceText('')
    }
    setSaving(false)
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <span className="text-sm text-fg-muted">
          {x.name} · {t(`invest.class.${x.assetClass}`)}
        </span>
        <span className="font-mono text-3xl font-semibold tabular">
          {x.lastPrice === null ? '—' : priceText(x.lastPrice, x.currency)}
        </span>
        <span className="text-xs text-fg-subtle">{priceDateText(x.priceDate)}</span>
      </div>

      <section aria-labelledby="pos-mine" className="flex flex-col gap-2">
        <h3 id="pos-mine" className="text-md font-semibold">
          {t('invest.detail.yours')}
        </h3>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg bg-surface-raised p-4">
          <Detail label={t('invest.col.value')} value={amountText(x.valueEur, 'none')} />
          <Detail
            label={t('invest.gain')}
            value={`${amountText(x.unrealized)} · ${signedPct(x.unrealizedPct)}`}
            tone={toneOf(x.unrealized)}
          />
          <Detail label={t('invest.col.quantity')} value={quantityText(x.quantity)} />
          <Detail label={t('invest.col.average')} value={priceText(x.averagePrice, x.currency)} />
          <Detail label={t('invest.col.cost')} value={amountText(x.costEur, 'none')} />
          <Detail label={t('invest.detail.weight')} value={pctText(x.weight, 1)} />
        </dl>
      </section>

      <section aria-labelledby="pos-fx" className="flex flex-col gap-2">
        <h3 id="pos-fx" className="text-md font-semibold">
          {t('invest.detail.currency')}
        </h3>
        <div className="flex flex-col gap-3 rounded-lg bg-surface-raised p-4 text-sm">
          <div className="flex justify-between gap-3">
            <span>
              <span className="block text-xs text-fg-subtle">{t('invest.detail.quotedIn')}</span>
              <span className="font-semibold">{x.currency}</span>
            </span>
            <span className="text-right">
              <span className="block text-xs text-fg-subtle">{t('invest.detail.inside')}</span>
              <span className="font-semibold">
                {exposure
                  .map(([c, v]) => `${c} ${pctText(x.valueEur ? v / x.valueEur : 0, 0)}`)
                  .join(' · ')}
              </span>
            </span>
          </div>
          {usdPart ? (
            <p className="text-fg-muted">
              {t('invest.detail.shock', {
                currency: usdPart[0],
                amount: amountText(Math.round(usdPart[1] * 0.01), 'none'),
              })}
            </p>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="pos-trades" className="flex flex-col gap-2">
        <h3 id="pos-trades" className="text-md font-semibold">
          {t('invest.detail.trades')}
        </h3>
        <ul className="flex flex-col rounded-lg bg-surface-raised">
          {own.map((tr, i) => (
            <TradeRow key={tr.id} trade={tr} currency={x.currency} first={i === 0} />
          ))}
          {trades.isPending ? <Ghost className="h-14" /> : null}
        </ul>
      </section>

      <form onSubmit={savePrice} className="flex items-end gap-2">
        <TextField
          label={t('invest.detail.setPrice', { currency: x.currency })}
          inputMode="decimal"
          value={price}
          onChange={(e) => setPriceText(e.target.value)}
          placeholder={x.lastPrice === null ? '' : quantityText(x.lastPrice)}
          className="flex-1 [&_input]:font-mono"
          autoComplete="off"
        />
        <Button type="submit" variant="secondary" disabled={saving || !parseDecimal(price)}>
          {t('invest.detail.savePrice')}
        </Button>
      </form>

      <div className="grid grid-cols-2 gap-3">
        <Button variant="secondary" size="lg" onClick={() => onTrade('sell')}>
          {t('invest.detail.sell')}
        </Button>
        <Button variant="primary" size="lg" onClick={() => onTrade('buy')}>
          {t('invest.detail.buy')}
        </Button>
      </div>
    </div>
  )
}

function Detail({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-fg-subtle">{label}</dt>
      <dd className={`font-mono font-semibold tabular ${tone ?? ''}`}>{value}</dd>
    </div>
  )
}

function TradeRow({
  trade,
  currency,
  first,
}: {
  trade: InvestTrade
  currency: string
  first: boolean
}) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const qc = useQueryClient()
  const date = new Intl.DateTimeFormat(intlLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${trade.date}T00:00:00Z`))
  return (
    <li
      className={`flex min-h-14 items-center gap-3 px-3 ${first ? '' : 'border-t border-border-subtle'}`}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{t(`invest.kind.${trade.kind}`)}</span>
        <span className="text-xs text-fg-subtle">
          {date} · {quantityText(trade.quantity)}
        </span>
      </span>
      <span className="font-mono font-semibold tabular">
        {moneyIn(trade.amount + (trade.kind === 'sell' ? -trade.fee : trade.fee), currency)}
      </span>
      <IconButton
        aria-label={t('invest.detail.archiveTrade')}
        icon={<icons.archive />}
        onClick={() => archiveTrade(m, qc, trade)}
        className="size-11 md:size-8"
      />
    </li>
  )
}

const PERIODS = ['week', 'month', 'year'] as const
type Period = (typeof PERIODS)[number]

function periodStart(today: string, period: Period) {
  if (period === 'month')
    return `${shiftMonth(today.slice(0, 7), -1)}${today.slice(7)}`.slice(0, 10)
  if (period === 'year') return `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`
  return new Date(Date.parse(`${today}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10)
}

/** Panel de divisas: exposición, por qué se ha movido (mercado frente a divisa) y el simulador. */
function CurrencyPanel({
  portfolio: p,
  accountId,
  today,
}: {
  portfolio: Portfolio
  accountId: string | null
  today: string
}) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const [period, setPeriod] = useState<Period>('month')
  const from = periodStart(today, period)
  const effect = useQuery(fxEffectQuery(m, accountId, from))
  const top = p.byExposure.find((b) => b.key !== 'EUR')
  const [shockPct, setShockPct] = useState(-5)
  const impact = top ? Math.round((top.valueEur * shockPct) / 100) : 0
  const e = effect.data

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="fx-exp" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <h3 id="fx-exp" className="text-md font-semibold">
            {t('invest.fx.exposure')}
          </h3>
          <Chip>{t('invest.fx.estimate')}</Chip>
        </div>
        <ExposureBar rows={p.byExposure} />
        <ul className="flex flex-col gap-2">
          {p.byExposure.map((b, i) => (
            <li key={b.key} className="flex items-center gap-2.5 text-sm">
              <span
                aria-hidden="true"
                className="size-2.5 shrink-0 rounded-full"
                style={{ background: currencyColor(b.key, i) }}
              />
              <span className="min-w-0 flex-1 truncate">{currencyName(b.key)}</span>
              <span className="font-mono text-fg-muted tabular">
                {amountText(b.valueEur, 'none')}
              </span>
              <span className="w-12 text-right font-mono font-semibold tabular">
                {pctText(b.weight, 0)}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="fx-why" className="flex flex-col gap-3">
        <h3 id="fx-why" className="text-md font-semibold">
          {t('invest.fx.why')}
        </h3>
        <SegmentedControl
          aria-label={t('invest.fx.period')}
          value={period}
          onValueChange={setPeriod}
          options={PERIODS.map((x) => ({ value: x, label: t(`invest.fx.periods.${x}`) }))}
          fill
        />
        {e ? (
          <>
            <div className="grid grid-cols-3 gap-3 rounded-lg bg-surface-raised p-4">
              <Stat
                label={t('invest.fx.market')}
                value={amountText(e.marketEffect)}
                tone={toneOf(e.marketEffect)}
              />
              <Stat
                label={t('invest.fx.currency')}
                value={amountText(e.fxEffect)}
                tone={toneOf(e.fxEffect)}
              />
              <Stat
                label={t('invest.fx.total')}
                value={amountText(e.marketEffect + e.fxEffect)}
                tone={toneOf(e.marketEffect + e.fxEffect)}
              />
            </div>
            <p className="text-sm text-fg-muted">
              {e.netInvested !== 0
                ? t('invest.fx.netInvested', { amount: amountText(e.netInvested) })
                : null}{' '}
              {e.byCurrency
                .filter((c) => c.currency !== 'EUR' && c.change !== null)
                .map((c) =>
                  t('invest.fx.changeLine', { currency: c.currency, pct: signedPct(c.change) }),
                )
                .join(' ')}
            </p>
            {e.missing.length > 0 ? (
              <p className="flex items-start gap-2 rounded-lg bg-surface-raised p-3 text-xs text-fg-muted">
                <Icon name="warning" className="mt-px shrink-0 text-fg-subtle" />
                <span>
                  {t('invest.fx.missing', {
                    count: e.missing.length,
                    currencies: new Intl.ListFormat(intlLocale(), {
                      type: 'conjunction',
                    }).format(e.missing.map((c) => c.currency)),
                    amount: amountText(
                      e.missing.reduce((s, c) => s + c.exposureEur, 0),
                      'none',
                    ),
                  })}
                </span>
              </p>
            ) : null}
          </>
        ) : (
          <Ghost className="h-24" />
        )}
      </section>

      {top ? (
        <section aria-labelledby="fx-sim" className="flex flex-col gap-3">
          <h3 id="fx-sim" className="text-md font-semibold">
            {t('invest.fx.simulator')}
          </h3>
          <label htmlFor="fx-shock" className="text-sm">
            {t(
              shockPct < 0
                ? 'invest.fx.ifDown'
                : shockPct > 0
                  ? 'invest.fx.ifUp'
                  : 'invest.fx.ifFlat',
              {
                currency: top.key,
                pct: Math.abs(shockPct),
              },
            )}
          </label>
          <input
            id="fx-shock"
            type="range"
            min={-10}
            max={10}
            step={1}
            value={shockPct}
            onChange={(ev) => setShockPct(Number(ev.target.value))}
            className="h-11 w-full accent-accent"
          />
          <div className="grid grid-cols-2 gap-3 rounded-lg bg-surface-raised p-4">
            <Stat
              label={t('invest.fx.yourPortfolio')}
              value={amountText(impact)}
              tone={toneOf(impact)}
            />
            <Stat
              label={t('invest.fx.wouldBe')}
              value={amountText(p.totals.value + impact, 'none')}
            />
          </div>
        </section>
      ) : null}

      <p className="text-xs leading-relaxed text-fg-subtle">{t('invest.fx.footnote')}</p>
    </div>
  )
}
