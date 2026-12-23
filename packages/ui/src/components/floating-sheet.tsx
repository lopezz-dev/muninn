import type { ReactNode } from 'react'
import { SheetHandle } from './sheet-handle'

/*
 * Un menú o un popover que en el teléfono (menos de 768 px) sale como hoja inferior (ADR-0093). Sigue siendo la misma
 * primitiva de Radix, con su teclado y su foco: solo cambia dónde y cómo se pinta. La posición que calcula Radix va en
 * línea en su envoltorio, así que quien la anula es `theme.css`, por este atributo.
 */
export const floatingSheet = { 'data-floating-sheet': '' }

/** Las clases del contenido en el teléfono. Van después de las del menú y ganan a las de quien lo usa (`w-80`, `max-h-72`). */
export const floatingSheetClass =
  'max-md:flex max-md:max-h-[75dvh] max-md:w-full max-md:min-w-0 max-md:max-w-none max-md:flex-col max-md:overflow-hidden max-md:rounded-t-xl max-md:rounded-b-none max-md:border-x-0 max-md:border-b-0 max-md:px-0 max-md:pt-0 max-md:pb-[env(safe-area-inset-bottom)] max-md:data-[state=open]:animate-slide-in-up'

/** Escape cierra solo la capa de arriba, sea menú o popover: el asa hace lo mismo que la tecla. */
const closeTop = () =>
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

/** El asa, el título y la zona con scroll de la hoja. En pantallas anchas no pinta nada: solo el contenido. */
export function FloatingSheetBody({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <>
      <SheetHandle onClose={closeTop} className="md:hidden" />
      {title ? (
        // El nombre ya lo da el botón que lo abre: aquí es para verlo, porque la hoja puede taparlo.
        <p
          aria-hidden="true"
          className="shrink-0 px-5 pt-1 pb-2 text-sm font-medium text-fg-muted md:hidden"
        >
          {title}
        </p>
      ) : null}
      <div className="contents max-md:block max-md:min-h-0 max-md:flex-1 max-md:overflow-y-auto max-md:overscroll-contain max-md:px-2 max-md:pt-1 max-md:pb-3">
        {children}
      </div>
    </>
  )
}
