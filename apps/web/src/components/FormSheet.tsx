import { Dialog, DialogContent, SheetContent } from '@muninn/ui'
import { type ReactNode, useId } from 'react'
import { useIsDesktop } from '../lib/use-media'

/**
 * Un diálogo en el ordenador y una hoja inferior en el teléfono, con el mismo contenido. Es el contenedor de cualquier
 * formulario: un `DialogContent` suelto sale centrado también en el teléfono.
 */
export function FormSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
}) {
  const desktop = useIsDesktop()
  const descriptionId = useId()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {desktop ? (
        <DialogContent title={title} description={description}>
          {children}
        </DialogContent>
      ) : (
        <SheetContent
          side="bottom"
          title={title}
          aria-describedby={description ? descriptionId : undefined}
        >
          {description ? (
            <p id={descriptionId} className="mb-4 text-sm text-pretty text-fg-muted">
              {description}
            </p>
          ) : null}
          {children}
        </SheetContent>
      )}
    </Dialog>
  )
}
