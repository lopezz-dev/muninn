import { Dialog, DialogContent, SheetContent } from '@muninn/ui'
import type { ReactNode } from 'react'
import { useIsDesktop } from '../../lib/use-media'

/** Un diálogo en el ordenador y una hoja inferior en el teléfono, con el mismo contenido. */
export function FormSheet({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: ReactNode
}) {
  const desktop = useIsDesktop()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {desktop ? (
        <DialogContent title={title}>{open ? children : null}</DialogContent>
      ) : (
        <SheetContent side="bottom" title={title}>
          {open ? children : null}
        </SheetContent>
      )}
    </Dialog>
  )
}
