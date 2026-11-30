import type {
  CreateInstrumentInput,
  CreateTradeInput,
  InvestInstrument,
  InvestTrade,
  Muninn,
  PriceInput,
} from '@muninn/core'
import type { QueryClient } from '@tanstack/react-query'
import { t } from '../i18n'
import { fail, notifyUndo } from './feedback'
import { FINANCE_QUEUE, settleFinance } from './finance-actions'
import { serial } from './mutations'

/**
 * Acciones de Inversiones (ADR-0086) con aviso y «Deshacer». La cartera se calcula en el core, así que no hay
 * escritura optimista: se escribe en la cola de Finanzas y se refresca `['finance']` (cuentas incluidas, que cambian
 * de valor). «Deshacer» archiva o restaura; nunca se borra.
 */

const run = <T>(fn: () => Promise<T>) => serial(FINANCE_QUEUE, fn)

/** Apunta una operación; `false` si falla (ya avisó). */
export async function recordTrade(
  m: Muninn,
  qc: QueryClient,
  input: CreateTradeInput,
  instrument: Pick<InvestInstrument, 'symbol'>,
): Promise<InvestTrade | false> {
  try {
    const trade = await run(() => m.invest.trades.create(input))
    settleFinance(qc)
    notifyUndo(
      t(`invest.toast.saved.${trade.kind}`, { ns: 'finance', symbol: instrument.symbol }),
      {
        undo: () => archiveTrade(m, qc, trade, { undoing: true }),
      },
    )
    return trade
  } catch (err) {
    fail(t('invest.toast.saveFailed', { ns: 'finance' }), err)
    return false
  }
}

export async function archiveTrade(
  m: Muninn,
  qc: QueryClient,
  trade: InvestTrade,
  { undoing = false }: { undoing?: boolean } = {},
) {
  try {
    await run(() => m.invest.trades.archive(trade.id))
    settleFinance(qc)
    if (!undoing) {
      notifyUndo(t('invest.toast.archived', { ns: 'finance' }), {
        undo: () => restoreTrade(m, qc, trade),
      })
    }
    return true
  } catch (err) {
    fail(t('invest.toast.archiveFailed', { ns: 'finance' }), err)
    return false
  }
}

async function restoreTrade(m: Muninn, qc: QueryClient, trade: InvestTrade) {
  try {
    await run(() => m.invest.trades.restore(trade.id))
    settleFinance(qc)
    return true
  } catch (err) {
    fail(t('invest.toast.restoreFailed', { ns: 'finance' }), err)
    return false
  }
}

/** Crea un instrumento; con «Deshacer» (lo archiva). */
export async function createInstrument(m: Muninn, qc: QueryClient, input: CreateInstrumentInput) {
  try {
    const row = await run(() => m.invest.instruments.create(input))
    settleFinance(qc)
    notifyUndo(t('invest.toast.instrumentCreated', { ns: 'finance', symbol: row.symbol }), {
      undo: async () => {
        await run(() => m.invest.instruments.archive(row.id))
        settleFinance(qc)
      },
    })
    return row
  } catch (err) {
    fail(t('invest.toast.instrumentFailed', { ns: 'finance' }), err)
    return false
  }
}

/**
 * Pone el cierre de un día. Es un dato de mercado: no deja actividad, y «Deshacer» vuelve a poner el que había ese día
 * (si no había ninguno, el aviso sale sin «Deshacer»: los precios no se archivan).
 */
export async function setPrice(
  m: Muninn,
  qc: QueryClient,
  input: PriceInput,
  previous: number | null,
  symbol: string,
) {
  try {
    await run(() => m.invest.prices.set([input]))
    settleFinance(qc)
    notifyUndo(t('invest.toast.priceSaved', { ns: 'finance', symbol }), {
      undo:
        previous === null
          ? null
          : async () => {
              await run(() => m.invest.prices.set([{ ...input, price: previous }]))
              settleFinance(qc)
            },
    })
    return true
  } catch (err) {
    fail(t('invest.toast.priceFailed', { ns: 'finance' }), err)
    return false
  }
}
