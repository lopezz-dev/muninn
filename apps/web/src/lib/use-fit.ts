import { useCallback, useLayoutEffect, useRef, useState } from 'react'

/**
 * Cuántas filas enteras caben en una lista que llena su hueco (ADR-0092). Sin `rowHeight`, todas miden lo mismo y basta
 * con la primera; con él, es el alto mínimo de unas filas que después se reparten lo que sobre.
 */
export function useFit(enabled: boolean, total: number, rowHeight?: number) {
  const [fit, setFit] = useState(4)
  const ref = useRef<HTMLUListElement | null>(null)
  const measure = useCallback(() => {
    const list = ref.current
    const row = rowHeight ?? list?.firstElementChild?.getBoundingClientRect().height
    if (list && row) setFit(Math.max(1, Math.floor((list.clientHeight + 1) / row)))
  }, [rowHeight])
  // También al repintar: al cambiar lo que hay alrededor cambia el alto de la lista o el de sus filas.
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
