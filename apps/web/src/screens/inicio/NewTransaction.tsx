import { Dialog, DialogContent, SheetContent } from '@muninn/ui'
import { useTranslation } from 'react-i18next'
import { useMuninn } from '../../lib/muninn'
import { useIsDesktop } from '../../lib/use-media'
import { TransactionForm } from '../finanzas/TransactionForm'
import { useFinanceBase } from '../finanzas/use-finance'

/** «Nuevo movimiento» desde Inicio: el mismo formulario que en Finanzas. Se carga al abrirlo. */
export function NewTransaction({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('finance')
  const m = useMuninn()
  const desktop = useIsDesktop()
  const { accounts, categories } = useFinanceBase()
  const form =
    open && accounts && categories ? (
      <TransactionForm
        accounts={accounts}
        categories={categories}
        today={m.today()}
        large={!desktop}
        onDone={() => onOpenChange(false)}
      />
    ) : null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {desktop ? (
        <DialogContent title={t('newTransaction')}>{form}</DialogContent>
      ) : (
        <SheetContent side="bottom" title={t('newTransaction')}>
          {form}
        </SheetContent>
      )}
    </Dialog>
  )
}
