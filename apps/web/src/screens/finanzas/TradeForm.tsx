import {
  type AccountWithBalance,
  type AssetClass,
  type InvestInstrument,
  millionthsFromDecimal,
  type TradeKind,
} from '@muninn/core'
import {
  AmountField,
  Button,
  DateField,
  formatAmount,
  projectColor,
  SegmentedControl,
  TextField,
} from '@muninn/ui'
import { useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SelectMenu } from '../../components/SelectMenu'
import { intlLocale } from '../../i18n'
import { moneyIn, quantityText } from '../../lib/invest'
import { createInstrument, recordTrade } from '../../lib/invest-actions'
import { useMuninn } from '../../lib/muninn'

const KINDS: TradeKind[] = ['buy', 'sell', 'opening']
const CLASSES: AssetClass[] = ['etf', 'stock', 'fund', 'bond', 'crypto', 'other']
/** El valor del selector que abre el alta de un instrumento nuevo. */
const NEW = '__new__'

/** Texto decimal de una persona («1,2345», «0.5») → millonésimas; `null` si no es un número positivo. */
export function parseDecimal(text: string): number | null {
  const clean = text.trim().replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(\.\d+)?$/.test(clean)) return null
  try {
    const n = millionthsFromDecimal(clean)
    return n > 0 ? n : null
  } catch {
    return null
  }
}

interface Props {
  accounts: AccountWithBalance[]
  instruments: InvestInstrument[]
  today: string
  /** Cuenta y operación con las que empieza (desde una posición: «Apuntar venta»). */
  initial?: { accountId?: string; instrumentId?: string; kind?: TradeKind }
  onDone?: () => void
  large?: boolean
}

/**
 * Alta de una compra, una venta o una posición que ya tenías (lienzo «Muninn — Inversiones», Operacion.dc.html).
 * Muninn solo lo apunta: no envía órdenes. Si el instrumento no está, se da de alta aquí mismo.
 */
export function TradeForm({ accounts, instruments, today, initial, onDone, large }: Props) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const qc = useQueryClient()
  const investAccounts = accounts.filter((a) => a.kind === 'investment' && !a.archivedAt)
  const active = instruments.filter((i) => !i.archivedAt)

  const [kind, setKind] = useState<TradeKind>(initial?.kind ?? 'buy')
  const [accountId, setAccountId] = useState(initial?.accountId ?? investAccounts[0]?.id ?? '')
  const [instrumentId, setInstrumentId] = useState(initial?.instrumentId ?? active[0]?.id ?? NEW)
  const [quantity, setQuantity] = useState('')
  const [amount, setAmount] = useState<number | null>(null)
  const [fee, setFee] = useState<number | null>(null)
  const [date, setDate] = useState(today)
  // Alta de instrumento.
  const [symbol, setSymbol] = useState('')
  const [name, setName] = useState('')
  const [assetClass, setAssetClass] = useState<AssetClass>('etf')
  const [currency, setCurrency] = useState('EUR')
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)

  const creating = instrumentId === NEW
  const instrument = active.find((i) => i.id === instrumentId)
  const cur = creating ? currency.trim().toUpperCase() || 'EUR' : (instrument?.currency ?? 'EUR')
  const qty = parseDecimal(quantity)
  const cashDelta = amount ? (kind === 'sell' ? amount - (fee ?? 0) : amount + (fee ?? 0)) : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!accountId) return setError(t('invest.form.needAccount'))
    if (!qty) return setError(t('invest.form.quantityRequired'))
    if (!amount) return setError(t('invest.form.amountRequired'))
    if (creating && (!symbol.trim() || !name.trim()))
      return setError(t('invest.form.instrumentRequired'))
    if (creating && !/^[A-Z]{3}$/.test(cur)) return setError(t('invest.form.currencyInvalid'))
    setSaving(true)
    let target = instrument
    if (creating) {
      const made = await createInstrument(m, qc, {
        symbol: symbol.trim(),
        name: name.trim(),
        assetClass,
        currency: cur,
      })
      if (!made) return setSaving(false)
      target = made
      setInstrumentId(made.id)
    }
    if (!target) return setSaving(false)
    const ok = await recordTrade(
      m,
      qc,
      {
        accountId,
        instrumentId: target.id,
        kind,
        date: date || today,
        quantity: qty,
        amount,
        fee: kind === 'opening' ? 0 : (fee ?? 0),
      },
      target,
    )
    setSaving(false)
    if (ok) onDone?.()
  }

  if (investAccounts.length === 0) {
    return <p className="text-sm text-fg-muted">{t('invest.form.noAccounts')}</p>
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <SegmentedControl
        aria-label={t('invest.form.kind')}
        fill
        size="lg"
        value={kind}
        onValueChange={(v) => {
          setKind(v)
          setError(undefined)
        }}
        options={KINDS.map((k) => ({ value: k, label: t(`invest.kind.${k}`) }))}
      />
      <div className="grid grid-cols-2 gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-xs font-medium text-fg-muted">{t('invest.form.instrument')}</span>
          <SelectMenu
            label={t('invest.form.instrument')}
            large={large}
            value={instrumentId}
            onChange={setInstrumentId}
            options={[
              ...active.map((i) => ({ value: i.id, label: i.symbol, hint: i.currency })),
              { value: NEW, label: t('invest.form.newInstrument') },
            ]}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="text-xs font-medium text-fg-muted">{t('account')}</span>
          <SelectMenu
            label={t('account')}
            large={large}
            value={accountId}
            onChange={setAccountId}
            options={investAccounts.map((a) => ({
              value: a.id,
              label: a.name,
              dot: projectColor(a.color),
            }))}
          />
        </div>
      </div>
      {creating ? (
        <fieldset className="flex flex-col gap-3 rounded-lg bg-surface-raised p-3">
          <legend className="sr-only">{t('invest.form.newInstrument')}</legend>
          <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-3">
            <TextField
              label={t('invest.form.symbol')}
              size={large ? 'lg' : 'md'}
              value={symbol}
              maxLength={24}
              onChange={(e) => setSymbol(e.target.value.toUpperCase())}
              placeholder="VWCE"
              autoComplete="off"
            />
            <TextField
              label={t('invest.form.currency')}
              size={large ? 'lg' : 'md'}
              value={currency}
              maxLength={3}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              autoComplete="off"
            />
          </div>
          <TextField
            label={t('invest.form.name')}
            size={large ? 'lg' : 'md'}
            value={name}
            maxLength={120}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('invest.form.namePlaceholder')}
            autoComplete="off"
          />
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-xs font-medium text-fg-muted">{t('invest.form.class')}</span>
            <SelectMenu
              label={t('invest.form.class')}
              large={large}
              value={assetClass}
              onChange={setAssetClass}
              options={CLASSES.map((c) => ({ value: c, label: t(`invest.class.${c}`) }))}
            />
          </div>
        </fieldset>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label={t('invest.form.quantity')}
          size={large ? 'lg' : 'md'}
          inputMode="decimal"
          value={quantity}
          onChange={(e) => {
            setQuantity(e.target.value)
            setError(undefined)
          }}
          placeholder={quantityText(1_234_500)}
          className="[&_input]:font-mono"
          autoComplete="off"
        />
        <AmountField
          locale={intlLocale()}
          label={t('invest.form.amount')}
          size={large ? 'lg' : 'md'}
          currency={cur === 'EUR' ? '€' : cur}
          valueCents={amount}
          onValueChange={(v) => {
            setAmount(v)
            setError(undefined)
          }}
          placeholder={formatAmount(0, intlLocale())}
          className="[&_input]:font-mono"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        {kind === 'opening' ? null : (
          <AmountField
            locale={intlLocale()}
            label={t('invest.form.fee')}
            size={large ? 'lg' : 'md'}
            currency={cur === 'EUR' ? '€' : cur}
            valueCents={fee}
            onValueChange={setFee}
            placeholder={formatAmount(0, intlLocale())}
            className="[&_input]:font-mono"
          />
        )}
        <DateField
          label={t('form.date')}
          size={large ? 'lg' : 'md'}
          value={date}
          onChange={setDate}
          today={today}
        />
      </div>
      {qty && amount ? (
        <dl className="flex flex-col gap-1.5 rounded-lg bg-surface-raised p-3 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-fg-muted">{t('invest.form.unitPrice')}</dt>
            <dd className="font-mono tabular">
              {moneyIn(Math.round((amount * 1_000_000) / qty), cur)}
            </dd>
          </div>
          {cashDelta !== null && kind !== 'opening' ? (
            <div className="flex justify-between gap-3">
              <dt className="text-fg-muted">
                {kind === 'sell' ? t('invest.form.cashIn') : t('invest.form.cashOut')}
              </dt>
              <dd className="font-mono tabular">{moneyIn(cashDelta, cur)}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" variant="primary" size={large ? 'lg' : 'md'} disabled={saving}>
        {t(`invest.form.save.${kind}`)}
      </Button>
      <p className="text-xs leading-relaxed text-fg-subtle">{t('invest.form.noOrders')}</p>
    </form>
  )
}
