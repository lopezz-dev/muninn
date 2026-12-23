import { Popover as RPopover } from 'radix-ui'
import type { ComponentProps } from 'react'
import { cn } from '../cn'
import { FloatingSheetBody, floatingSheet, floatingSheetClass } from './floating-sheet'

// Módulo propio, como el de fechas: Popover solo viaja en los chunks que lo usan.

export const Popover = RPopover.Root
export const PopoverTrigger = RPopover.Trigger
export const PopoverAnchor = RPopover.Anchor
export const PopoverClose = RPopover.Close

/**
 * Panel flotante con cristal, junto a su disparador: crece desde él con la animación de entrada. En el teléfono es una hoja
 * inferior (ADR-0093), salvo con `anchored`.
 */
export function PopoverContent({
  className,
  sideOffset = 6,
  collisionPadding = 12,
  anchored,
  children,
  ...props
}: ComponentProps<typeof RPopover.Content> & {
  /** También en el teléfono junto a su disparador: cuando lo que importa es a qué se refiere. */
  anchored?: boolean
}) {
  return (
    <RPopover.Portal>
      <RPopover.Content
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'glass-floating z-50 origin-(--radix-popover-content-transform-origin) rounded-md border border-border-strong p-1.5 shadow-popover outline-none data-[state=open]:animate-pop-in',
          !anchored && floatingSheetClass,
          className,
        )}
        {...(anchored ? {} : floatingSheet)}
        {...props}
      >
        {anchored ? children : <FloatingSheetBody>{children}</FloatingSheetBody>}
      </RPopover.Content>
    </RPopover.Portal>
  )
}
