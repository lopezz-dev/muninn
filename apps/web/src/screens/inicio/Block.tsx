import { Card, cn } from '@muninn/ui'
import { Link } from '@tanstack/react-router'
import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FinanceView } from '../../router'

/** A dónde lleva la acción de un bloque: su sección. */
export type BlockTarget =
  | { to: '/projects' | '/notes' | '/news' }
  | { to: '/finance'; view?: FinanceView }

export function BlockLink({
  target,
  className,
  children,
}: {
  target: BlockTarget
  className?: string
  children: ReactNode
}) {
  return (
    <Link
      to={target.to}
      search={'view' in target && target.view ? { view: target.view } : {}}
      className={cn(
        'relative shrink-0 text-sm text-accent after:absolute after:-inset-2.5 hover:text-accent-hover',
        className,
      )}
    >
      {children}
    </Link>
  )
}

/** Tarjeta de Inicio: título, un dato al lado y el enlace a su sección. */
export function Block({
  title,
  note,
  action,
  className,
  children,
}: {
  title: string
  note?: ReactNode
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <Card
      aria-label={title}
      role="region"
      className={cn('flex h-full min-w-0 flex-col overflow-hidden', className)}
    >
      <div className="flex min-h-10 shrink-0 items-center gap-2 px-3.5 pt-1">
        <h2 className="truncate text-md font-semibold">{title}</h2>
        {note ? <span className="truncate text-xs text-fg-subtle">{note}</span> : null}
        {action ? <span className="ml-auto flex shrink-0">{action}</span> : null}
      </div>
      {children}
    </Card>
  )
}

/** Cuántas filas enteras caben en la lista. Todas miden lo mismo: basta con la primera. */
function useFit(enabled: boolean, total: number) {
  const [fit, setFit] = useState(4)
  const ref = useRef<HTMLUListElement | null>(null)
  const measure = useCallback(() => {
    const list = ref.current
    const row = list?.firstElementChild?.getBoundingClientRect().height
    if (list && row) setFit(Math.max(1, Math.floor((list.clientHeight + 1) / row)))
  }, [])
  // También al repintar: al cambiar los módulos cambia el alto del bloque o el de sus filas.
  useLayoutEffect(() => {
    if (enabled) measure()
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: con la primera fila (`total` deja de ser 0) hay que observar.
  useLayoutEffect(() => {
    const list = ref.current
    if (!enabled || !list) return
    const ro = new ResizeObserver(measure)
    ro.observe(list)
    return () => ro.disconnect()
  }, [enabled, measure, total > 0])
  return { ref, fit }
}

/**
 * Un bloque con filas. No crece con los datos ni hace scroll: enseña `rows` filas o, sin `rows`, las que quepan, y si
 * deja alguna fuera el enlace dice cuántas hay (ADR-0092).
 */
export function ListBlock({
  title,
  note,
  target,
  actionLabel,
  seeAllLabel,
  items,
  rows,
  empty,
  className,
}: {
  title: string
  note?: ReactNode
  target: BlockTarget
  /** Texto del enlace cuando se ve todo. Sin él, solo sale si falta algo. */
  actionLabel?: string
  /** Texto si falta algo por ver. Sin él, «Ver las 5». */
  seeAllLabel?: string
  /** Las filas (`<li>`), lo más urgente primero. */
  items: ReactNode[]
  rows?: number
  empty: ReactNode
  className?: string
}) {
  const { t } = useTranslation('home')
  const { ref, fit } = useFit(rows === undefined, items.length)
  const shown = items.slice(0, rows ?? fit)
  const label =
    shown.length < items.length
      ? (seeAllLabel ?? t('block.seeAll', { count: items.length }))
      : actionLabel
  return (
    <Block
      title={title}
      note={note}
      action={label ? <BlockLink target={target}>{label}</BlockLink> : null}
      className={className}
    >
      {items.length === 0 ? (
        <div className="border-t border-border-subtle px-3.5 py-3 text-sm text-fg-muted">
          {empty}
        </div>
      ) : (
        <ul ref={ref} className={cn(rows === undefined && 'min-h-0 flex-1 overflow-hidden')}>
          {shown}
        </ul>
      )}
    </Block>
  )
}

/** Fila de una línea de los bloques pequeños. */
export const smallRow =
  'flex h-10 items-center gap-2.5 border-t border-border-subtle px-3.5 text-base lg:h-9 lg:text-sm'
