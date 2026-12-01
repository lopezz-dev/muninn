import { useSyncExternalStore } from 'react'

/**
 * Estado visible de la cola de escribir sin conexión (ADR-0034), sin dependencias: lo leen el aviso del shell, las
 * tarjetas y las notas para pintar «pendiente». Lo escribe `offline-queue.ts`, que se carga en diferido.
 */

export type QueueOp =
  | 'tasks.create'
  | 'tasks.update'
  | 'tasks.move'
  | 'tasks.archive'
  | 'tasks.restore'
  | 'checklist.add'
  | 'checklist.update'
  | 'checklist.move'
  | 'checklist.delete'
  | 'notes.update'

/** Lo que se enseña de una entrada: qué, sobre qué y cuándo. */
export interface PendingView {
  id: string
  op: QueueOp
  title: string
  createdAt: string
}

export interface QueueState {
  pending: PendingView[]
  /** Ids (tareas, subtareas, notas) con cambios sin enviar, incluidas las tareas de sus subtareas. */
  ids: ReadonlySet<string>
  /** `sending`: enviando; `waiting`: falló la red o el servidor y se reintenta; `auth`: hay que volver a entrar. */
  status: 'idle' | 'sending' | 'waiting' | 'auth'
  /** Descarta una entrada (y las que dependen de ella). Sin cola cargada, no hace nada. */
  discard: (id: string) => void
  /** Intenta enviar ya. */
  retry: () => void
}

const EMPTY: QueueState = {
  pending: [],
  ids: new Set(),
  status: 'idle',
  discard: () => {},
  retry: () => {},
}

let state = EMPTY
const listeners = new Set<() => void>()

export function setQueueState(next: Partial<QueueState>) {
  state = { ...state, ...next }
  for (const l of listeners) l()
}

export const resetQueueState = () => setQueueState(EMPTY)

export const getQueueState = () => state

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export const useQueueState = () => useSyncExternalStore(subscribe, getQueueState, () => EMPTY)

/** ¿Tiene cambios sin enviar? (tarjeta, subtarea o nota). */
export const usePending = (id: string) =>
  useSyncExternalStore(
    subscribe,
    () => state.ids.has(id),
    () => false,
  )

/**
 * Lo que valía un elemento antes de su cambio optimista: la acción lo deja aquí justo antes de escribir y la cola lo
 * usa como `base` de la edición (la caché ya tiene el valor nuevo). Sin cola, se descarta al escribir.
 */
const bases = new Map<string, Record<string, unknown>>()

export const rememberBase = (id: string, values: object) =>
  bases.set(id, values as Record<string, unknown>)

export function takeBase(id: string) {
  const values = bases.get(id)
  bases.delete(id)
  return values
}
