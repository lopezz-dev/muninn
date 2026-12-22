import type { FinanceCategory, Transaction } from '@muninn/core'
import { cn, TextField } from '@muninn/ui'
import { useQuery } from '@tanstack/react-query'
import { useDeferredValue, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Ghost } from '../../components/Page'
import { dueLabel } from '../../lib/dates'
import { amountText } from '../../lib/finance'
import {
  expenseSearchQuery,
  refundSuggestionsQuery,
  refundsOfQuery,
  transactionQuery,
} from '../../lib/finance-queries'
import { useMuninn } from '../../lib/muninn'

interface Props {
  income: { id?: string; amount: number; date: string; concept: string }
  categoryById: Map<string, FinanceCategory>
  /** El gasto elegido. */
  value: string | null
  onChange: (expense: Transaction) => void
}

/**
 * Elegir el gasto que devuelve un ingreso (lienzo «Enlazar un Bizum»; ADR-0091): los que propone el core, una búsqueda
 * por concepto para los demás y lo que habrá costado al final. Solo elige: guarda quien lo usa.
 */
export function RefundPicker({ income, categoryById, value, onChange }: Props) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const today = m.today()
  const [searching, setSearching] = useState(false)
  const [search, setSearch] = useState('')
  const text = useDeferredValue(search.trim())
  const suggested = useQuery(refundSuggestionsQuery(m, income))
  const found = useQuery(expenseSearchQuery(m, searching ? text : ''))
  const chosen = useQuery(transactionQuery(m, value)).data
  const refunds = useQuery(refundsOfQuery(m, value)).data

  const list = searching && text.length > 1 ? found.data : suggested.data?.map((s) => s.expense)
  // El elegido se ve siempre, aunque la búsqueda ya enseñe otros.
  const rows =
    list && chosen && !list.some((e) => e.id === chosen.id) ? [chosen, ...list] : (list ?? [])
  const returned = (refunds ?? []).reduce((s, r) => s + (r.id === income.id ? 0 : r.amount), 0)
  const net = chosen ? chosen.amount - returned - income.amount : 0

  return (
    <div className="flex flex-col gap-2.5">
      <h3 className="text-sm font-medium text-fg-muted">{t('refund.matches')}</h3>
      {!list && (suggested.isPending || (searching && found.isFetching)) ? (
        <Ghost className="h-16" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-fg-subtle">
          {searching && text.length > 1 ? t('refund.noResults') : t('refund.noMatches')}
        </p>
      ) : (
        rows.map((e) => {
          const cat = e.categoryId ? categoryById.get(e.categoryId)?.name : undefined
          return (
            <button
              key={e.id}
              type="button"
              aria-pressed={e.id === value}
              onClick={() => onChange(e)}
              className={cn(
                'flex min-h-16 cursor-pointer items-center gap-3 rounded-lg border-2 bg-surface-raised px-4 py-2.5 text-left outline-none transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent',
                e.id === value ? 'border-accent' : 'border-border-strong',
              )}
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-md font-medium">
                  {e.concept.trim() || cat || t('entry.expense')}
                </span>
                <span className="truncate text-sm text-fg-muted">
                  {[dueLabel(e.date, today), cat].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className="font-medium tabular">{amountText(e.amount, 'none')}</span>
            </button>
          )
        })
      )}
      {searching ? (
        <TextField
          label={t('refund.search')}
          size="lg"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          autoComplete="off"
          autoFocus
        />
      ) : (
        <button
          type="button"
          onClick={() => setSearching(true)}
          className="h-11 cursor-pointer self-start text-base font-medium text-accent hover:text-accent-hover"
        >
          {t('refund.searchOther')}
        </button>
      )}
      {chosen && refunds ? (
        <div
          aria-live="polite"
          className="flex items-center justify-between gap-3 rounded-lg bg-bg px-4 py-3"
        >
          <span className="flex flex-col">
            <span className="text-fg-muted">{t('refund.netCost')}</span>
            {net < 0 ? (
              <span className="text-xs text-fg-subtle">
                {t('refund.surplus', { amount: amountText(-net, 'none') })}
              </span>
            ) : null}
          </span>
          <span className="text-xl font-semibold tabular">
            {amountText(Math.max(0, net), 'none')}
          </span>
        </div>
      ) : null}
    </div>
  )
}
