import type { FinanceCategory, Transaction } from '@muninn/core'
import { Button } from '@muninn/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { dueLabel } from '../../lib/dates'
import { amountText } from '../../lib/finance'
import { keepAsIncome, linkRefund } from '../../lib/finance-plan-actions'
import { refundSuggestionsQuery } from '../../lib/finance-queries'
import { useMuninn } from '../../lib/muninn'
import { RefundPicker } from './RefundPicker'

/** Un ingreso por revisar: a qué gasto devuelve dinero, o «No es una devolución». Muninn propone; tú decides. */
export function RefundReview({
  income,
  categories,
  categoryById,
  left,
  onDone,
}: {
  income: Transaction
  categories: FinanceCategory[]
  categoryById: Map<string, FinanceCategory>
  /** Cuántos quedan después de este. */
  left: number
  onDone: () => void
}) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const qc = useQueryClient()
  const [picked, setPicked] = useState<Transaction | null>(null)
  const [saving, setSaving] = useState(false)
  const asked = { id: income.id, amount: income.amount, date: income.date, concept: income.concept }
  const first = useQuery(refundSuggestionsQuery(m, asked)).data?.[0]?.expense
  const expense = picked ?? first ?? null

  const act = async (fn: () => Promise<boolean>) => {
    setSaving(true)
    const ok = await fn()
    setSaving(false)
    if (ok) onDone()
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <span className="text-4xl leading-none font-semibold tracking-tight tabular">
          {amountText(income.amount, 'none')}
        </span>
        <p className="text-fg-muted">
          {[income.concept.trim(), dueLabel(income.date, m.today())].filter(Boolean).join(' · ')}
        </p>
      </div>
      <RefundPicker
        income={asked}
        categoryById={categoryById}
        value={expense?.id ?? null}
        onChange={setPicked}
      />
      <div className="flex flex-col gap-2">
        <Button
          variant="primary"
          size="lg"
          disabled={!expense || saving}
          onClick={() => expense && act(() => linkRefund(m, qc, income, expense))}
        >
          {t('refund.link')}
        </Button>
        <Button
          variant="ghost"
          size="lg"
          disabled={saving}
          onClick={() => act(() => keepAsIncome(m, qc, income, categories))}
        >
          {t('refund.notRefund')}
        </Button>
        {left > 0 ? (
          <p className="text-center text-xs text-fg-subtle">{t('refund.left', { count: left })}</p>
        ) : null}
      </div>
    </div>
  )
}
