import { type PointerEvent, useRef } from 'react'
import { cn } from '../cn'

/** Lo que hay que bajar el asa para que la hoja se cierre al soltar. */
const DRAG_CLOSE_PX = 120

/**
 * El asa de una hoja inferior: la hoja (su elemento padre) sigue al dedo y, al soltar, se cierra si bajó lo bastante o
 * vuelve a su sitio. Se mueve con `translate` en línea, sin transición mientras se arrastra.
 */
export function SheetHandle({ onClose, className }: { onClose: () => void; className?: string }) {
  const start = useRef<number | null>(null)
  const place = (e: PointerEvent<HTMLDivElement>, dy: number | null) => {
    const sheet = e.currentTarget.parentElement
    if (!sheet) return
    sheet.style.translate = dy ? `0 ${dy}px` : ''
    sheet.style.transition = dy === null ? 'translate 200ms var(--mn-motion-ease-out)' : 'none'
  }
  return (
    // Zona de agarre más grande que el asa que se ve, para el dedo.
    <div
      aria-hidden="true"
      data-sheet-handle=""
      className={cn(
        'flex shrink-0 cursor-grab touch-none justify-center pt-2 pb-1 active:cursor-grabbing',
        className,
      )}
      onPointerDown={(e) => {
        start.current = e.clientY
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (start.current !== null) place(e, Math.max(0, e.clientY - start.current))
      }}
      onPointerUp={(e) => {
        if (start.current === null) return
        const dy = e.clientY - start.current
        start.current = null
        place(e, null)
        if (dy > DRAG_CLOSE_PX) onClose()
      }}
      onPointerCancel={(e) => {
        start.current = null
        place(e, null)
      }}
    >
      <span className="h-1 w-9 rounded-full bg-border-strong" />
    </div>
  )
}
