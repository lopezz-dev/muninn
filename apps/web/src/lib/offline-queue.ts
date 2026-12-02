import type {
  ChecklistItem,
  CreateTaskInput,
  MoveTaskInput,
  Muninn,
  Note,
  Task,
  UpdateNoteInput,
  UpdateTaskInput,
} from '@muninn/core'
import { extendMuninn } from '@muninn/core'
import { notify } from '@muninn/ui'
import type { QueryClient } from '@tanstack/react-query'
import { createStore, del, entries as idbEntries, set, type UseStore } from 'idb-keyval'
import { i18n, t } from '../i18n'
import type { BoardData } from './board'
import { fail, setQueuedBusy } from './mutations'
import { noteKeys } from './notes-queries'
import { keys } from './queries'
import {
  type PendingView,
  type QueueOp,
  resetQueueState,
  setQueueState,
  takeBase,
} from './queue-state'

/**
 * Escribir sin conexión, paso 1 (ADR-0034). Envuelve el `Muninn` de la app: las escrituras de tareas, subtareas y del
 * título y el texto de las notas, si no hay red (o ya hay algo en cola), no van al core: se guardan como **llamadas
 * al core** en una cola persistente y devuelven al momento lo que devolvería el core, para que las acciones sigan
 * siendo optimistas igual que con red. Al volver la red se reproducen en orden y por la misma API (`createMuninn`).
 *
 * - Ids del cliente: las creaciones llevan su UUID; reenviarlas cuenta como hechas (el core lo comprueba).
 * - Mover guarda el ancla («detrás de X»), no el índice: el core coloca con los vecinos del momento.
 * - Las ediciones seguidas de lo mismo se funden en una entrada; si vuelven a como estaban, la entrada desaparece.
 * - «Deshacer» sobre algo pendiente lo quita de la cola (archivar lo creado sin red, quitar una subtarea sin enviar).
 * - Conflictos por los valores de `base`: gana lo de aquí con un «Deshacer» al valor del servidor; si chocó el texto
 *   de una nota, lo de aquí va a una nota nueva justo después.
 */

// ─── La cola, en puro (con tests) ───────────────────────────────────────────

export interface QueueEntry {
  id: string
  op: QueueOp
  args: unknown[]
  /** Lo que cambia: `task:<id>`, `item:<id>` o `note:<id>`. */
  entity: string
  /** Lo que tiene que existir antes (una subtarea depende de su tarea). */
  deps: string[]
  /** Clave de `serial`/`isBusy` que protege del tiempo real: el proyecto o `note:<id>`. */
  scope: string
  /** En las ediciones: el valor de cada campo cuando se editó. */
  base?: Record<string, unknown>
  /** Para enseñarla y para resolver conflictos: título y, en subtareas, su tarea. */
  meta: { title: string; taskId?: string }
  createdAt: string
}

const isCreate = (op: QueueOp) => op === 'tasks.create' || op === 'checklist.add'
const isUpdate = (op: QueueOp) =>
  op === 'tasks.update' || op === 'checklist.update' || op === 'notes.update'
const isMove = (op: QueueOp) => op === 'tasks.move' || op === 'checklist.move'

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Quita una entidad y todo lo que depende de ella. */
function without(queue: QueueEntry[], entity: string) {
  return queue.filter((e) => e.entity !== entity && !e.deps.includes(entity))
}

/**
 * Añade una entrada a la cola, compactando: «Deshacer» de algo sin enviar lo quita, dos ediciones seguidas de lo mismo
 * se funden y dos movimientos de lo mismo dejan solo el último. `locked` es la que se está enviando: no se toca.
 */
export function addEntry(queue: QueueEntry[], entry: QueueEntry, locked?: string): QueueEntry[] {
  const free = (e: QueueEntry) => e.id !== locked
  const mine = queue.filter((e) => e.entity === entry.entity && free(e))
  const last = mine.at(-1)

  // Archivar lo creado sin red, o quitar una subtarea sin enviar: como si no hubiera existido.
  if (
    (entry.op === 'tasks.archive' || entry.op === 'checklist.delete') &&
    mine.some((e) => isCreate(e.op)) &&
    !queue.some((e) => e.entity === entry.entity && !free(e))
  ) {
    return without(queue, entry.entity)
  }
  // Restaurar lo que se archivó sin red: se quita el archivado.
  if (entry.op === 'tasks.restore' && last?.op === 'tasks.archive') {
    return queue.filter((e) => e !== last)
  }
  // Ediciones seguidas: una sola entrada con el `base` de la primera. Si todo vuelve a su `base`, fuera.
  if (isUpdate(entry.op) && last && last.op === entry.op) {
    const patch = { ...(last.args[1] as object), ...(entry.args[1] as object) } as Record<
      string,
      unknown
    >
    const base = { ...(entry.base ?? {}), ...(last.base ?? {}) }
    const back = Object.keys(patch).every((k) => k in base && same(patch[k], base[k]))
    const rest = queue.filter((e) => e !== last)
    if (back) return rest
    return [...rest, { ...last, args: [last.args[0], patch], base }]
  }
  // Mover otra vez lo mismo: manda el último movimiento.
  if (isMove(entry.op)) {
    const before = mine.filter((e) => e.op === entry.op)
    return [...queue.filter((e) => !before.includes(e)), entry]
  }
  return [...queue, entry]
}

/** Campos en conflicto: el servidor ya no tiene el valor de `base` ni el que se quiere poner. */
export function conflictsOf(
  current: Record<string, unknown>,
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): string[] {
  return Object.keys(patch).filter(
    (k) => k in base && !same(current[k], base[k]) && !same(current[k], patch[k]),
  )
}

/** Un fallo de red (no de una regla del core): la escritura se puede reintentar. */
export function isNetworkError(err: unknown) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true
  if (!(err instanceof Error)) return false
  if (['ValidationError', 'NotFoundError', 'DuplicateError'].includes(err.name)) return false
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed/i.test(
    err.message,
  )
}

/** Lo que el core rechaza por una regla o porque ya no existe: no se reintenta. */
const isRejection = (err: unknown) =>
  err instanceof Error && ['ValidationError', 'NotFoundError'].includes(err.name)

/** La sesión caducó o pide el segundo factor (ADR-0062): la cola espera a que vuelvas a entrar. */
const isAuthError = (err: unknown) =>
  err instanceof Error && /jwt|401|not authenticated|aal2|session/i.test(err.message)

// ─── Dónde se guarda ────────────────────────────────────────────────────────

export interface QueueStorage {
  load(): Promise<QueueEntry[]>
  save(entries: QueueEntry[]): Promise<void>
}

export const memoryStorage = (): QueueStorage => {
  let saved: QueueEntry[] = []
  return {
    load: async () => saved,
    save: async (e) => {
      saved = e
    },
  }
}

let db: UseStore | undefined
const queueDb = () => {
  db ??= createStore('muninn-queue', 'entries')
  return db
}

/**
 * IndexedDB, una clave por pestaña (`queue:<usuario>:<pestaña>`) para que dos pestañas no se pisen. Al arrancar, la
 * pestaña se queda con lo que dejaron las anteriores de ese usuario (cerradas o no: reenviar es idempotente).
 */
export function idbStorage(userId: string): QueueStorage {
  const prefix = `queue:${userId}:`
  const key = `${prefix}${crypto.randomUUID()}`
  return {
    async load() {
      try {
        const all = (await idbEntries<string, QueueEntry[]>(queueDb())).filter(([k]) =>
          String(k).startsWith(prefix),
        )
        for (const [k] of all) await del(k, queueDb())
        const merged = all
          .flatMap(([, v]) => v)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        if (merged.length) await set(key, merged, queueDb())
        return merged
      } catch {
        return []
      }
    },
    async save(entries) {
      try {
        if (entries.length) await set(key, entries, queueDb())
        else await del(key, queueDb())
      } catch {
        // Sin IndexedDB, la cola vive en memoria hasta cerrar.
      }
    },
  }
}

/** Borra todas las colas guardadas (al cerrar sesión o cambiar de usuario: `forgetUserData`). */
export async function clearOfflineQueue() {
  try {
    const { clear } = await import('idb-keyval')
    await clear(queueDb())
  } catch {
    // Nada que borrar.
  }
}

/** Una entrada caduca a los 7 días, como la caché sin conexión (ADR-0034, punto 9). */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

// ─── Lo que hay en caché (para `base` y para devolver lo que devolvería el core) ─

const boards = (qc: QueryClient) =>
  qc
    .getQueriesData<BoardData>({
      predicate: (q) => q.queryKey[0] === 'projects' && q.queryKey[2] === 'board',
    })
    .flatMap(([, d]) => (d ? [d] : []))

const cachedTask = (qc: QueryClient, id: string) => {
  for (const b of boards(qc)) {
    const task = b.tasks.find((x) => x.id === id)
    if (task) return { task, board: b }
  }
  return undefined
}

const cachedItem = (qc: QueryClient, id: string) => {
  for (const [key, items] of qc.getQueriesData<ChecklistItem[]>({
    predicate: (q) => q.queryKey[0] === 'tasks' && q.queryKey[2] === 'checklist',
  })) {
    const item = items?.find((i) => i.id === id)
    if (item) return { item, taskId: String(key[1]) }
  }
  return undefined
}

const cachedNote = (qc: QueryClient, id: string) =>
  qc.getQueryData<Note>(noteKeys.one(id)) ??
  qc.getQueryData<Note[]>(noteKeys.list)?.find((n) => n.id === id)

const pick = (obj: object | undefined, fields: string[]) =>
  Object.fromEntries(fields.map((f) => [f, (obj as Record<string, unknown> | undefined)?.[f]]))

const projectOfTask = (qc: QueryClient, taskId: string) =>
  cachedTask(qc, taskId)?.task.projectId ?? 'boards'

// ─── La cola en marcha ──────────────────────────────────────────────────────

export interface OfflineQueue {
  muninn: Muninn
  flush: () => Promise<void>
  dispose: () => void
}

export interface QueueOptions {
  core: Muninn
  qc: QueryClient
  storage: QueueStorage
  /** Para los tests; por defecto, `navigator.onLine`. */
  online?: () => boolean
  now?: () => Date
  /** Escuchar `online`, el foco y el reintento cada 30 s. En los tests, no. */
  listen?: boolean
}

export async function createOfflineQueue(o: QueueOptions): Promise<OfflineQueue> {
  const { core, qc, storage } = o
  const online = o.online ?? (() => navigator.onLine)
  const now = () => (o.now ? o.now() : new Date())
  let queue: QueueEntry[] = []
  let locked: string | undefined
  let flushing: Promise<void> | undefined
  let status: 'idle' | 'sending' | 'waiting' | 'auth' = 'idle'
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let failures = 0
  let disposed = false

  const publish = () => {
    const ids = new Set<string>()
    for (const e of queue) {
      ids.add(e.entity.slice(e.entity.indexOf(':') + 1))
      for (const d of e.deps) ids.add(d.slice(d.indexOf(':') + 1))
    }
    const pending: PendingView[] = queue.map((e) => ({
      id: e.id,
      op: e.op,
      title: e.meta.title,
      createdAt: e.createdAt,
    }))
    setQueueState({ pending, ids, status: queue.length ? status : 'idle', discard, retry })
  }

  const busy = (key?: string) =>
    queue.length > 0 && (key === undefined || queue.some((e) => e.scope === key))
  setQueuedBusy(busy)

  const persist = () => storage.save(queue)

  const change = (next: QueueEntry[]) => {
    queue = next
    void persist()
    publish()
  }

  function push(entry: Omit<QueueEntry, 'id' | 'createdAt'>) {
    change(
      addEntry(
        queue,
        { ...entry, id: crypto.randomUUID(), createdAt: now().toISOString() },
        locked,
      ),
    )
  }

  function discard(id: string) {
    const entry = queue.find((e) => e.id === id)
    if (!entry || entry.id === locked) return
    const rest = queue.filter((e) => e !== entry)
    change(isCreate(entry.op) ? without(rest, entry.entity) : rest)
    // Lo creado sin red sale ya de la pantalla; lo demás vuelve a lo que diga el servidor (sin red, al volver).
    const target = entry.entity.slice(entry.entity.indexOf(':') + 1)
    if (entry.op === 'tasks.create') {
      qc.setQueriesData<BoardData>(
        { predicate: (q) => q.queryKey[0] === 'projects' && q.queryKey[2] === 'board' },
        (b) => (b ? { ...b, tasks: b.tasks.filter((x) => x.id !== target) } : b),
      )
    } else if (entry.op === 'checklist.add') {
      qc.setQueriesData<ChecklistItem[]>(
        { predicate: (q) => q.queryKey[0] === 'tasks' && q.queryKey[2] === 'checklist' },
        (items) => items?.filter((i) => i.id !== target),
      )
    }
    void qc.invalidateQueries()
  }

  function retry() {
    failures = 0
    void flush()
  }

  /** ¿Va a la cola? Sin red, o si ya hay algo esperando (para no adelantarlo). */
  const queuing = () => !online() || queue.length > 0

  /** Con red y sin nada en cola, al core; si falla la red a medias, a la cola. */
  async function run<T>(
    direct: () => Promise<T>,
    entry: () => Omit<QueueEntry, 'id' | 'createdAt'>,
    result: () => T,
  ): Promise<T> {
    if (!queuing()) {
      try {
        return await direct()
      } catch (err) {
        if (!isNetworkError(err)) throw err
      }
    }
    const e = entry()
    const value = result()
    push(e)
    schedule()
    return value
  }

  // ─── Tareas ───

  const tasks = {
    ...core.tasks,
    create: (input: CreateTaskInput) => {
      const data = { ...input, id: input.id ?? crypto.randomUUID() }
      return run(
        () => core.tasks.create(data),
        () => ({
          op: 'tasks.create' as const,
          args: [data],
          entity: `task:${data.id}`,
          deps: [],
          scope: data.projectId,
          meta: { title: data.title },
        }),
        (): Task => {
          const board = qc.getQueryData<BoardData>(keys.board(data.projectId))
          const column =
            board?.columns.find((c) => c.id === data.columnId) ??
            board?.columns.find((c) => c.kind === 'todo') ??
            board?.columns[0]
          const ts = now().toISOString()
          return {
            id: data.id,
            projectId: data.projectId,
            columnId: column?.id ?? data.columnId ?? '',
            title: data.title,
            description: data.description ?? '',
            priority: data.priority ?? 'none',
            labels: data.labels ?? [],
            dueDate: data.dueDate ?? null,
            position: '',
            source: data.source ?? 'manual',
            externalId: data.externalId ?? null,
            externalUrl: data.externalUrl ?? null,
            completedAt: column?.kind === 'done' ? ts : null,
            archivedAt: null,
            createdAt: ts,
            updatedAt: ts,
          }
        },
      )
    },
    update: (id: string, patch: UpdateTaskInput) => {
      const found = cachedTask(qc, id)
      const base = baseOf(id, Object.keys(patch))
      return run(
        () => core.tasks.update(id, patch),
        () => ({
          op: 'tasks.update' as const,
          args: [id, patch],
          entity: `task:${id}`,
          deps: [],
          scope: found?.task.projectId ?? 'boards',
          base,
          meta: { title: patch.title ?? found?.task.title ?? '' },
        }),
        () => ({ ...(found?.task as Task), ...patch, updatedAt: now().toISOString() }) as Task,
      )
    },
    move: (id: string, input: MoveTaskInput) => {
      const found = cachedTask(qc, id)
      // Ancla: la tarea de antes en la columna destino (la caché ya tiene el movimiento optimista).
      let anchored: MoveTaskInput = input
      if (found && input.index !== undefined) {
        const column = found.board.tasks.filter((x) => x.columnId === input.columnId && x.id !== id)
        anchored = {
          columnId: input.columnId,
          after: input.index === 0 ? null : (column[input.index - 1]?.id ?? null),
        }
      }
      return run(
        () => core.tasks.move(id, input),
        () => ({
          op: 'tasks.move' as const,
          args: [id, anchored],
          entity: `task:${id}`,
          deps: [],
          scope: found?.task.projectId ?? 'boards',
          meta: { title: found?.task.title ?? '' },
        }),
        () => ({ ...(found?.task as Task), columnId: input.columnId }) as Task,
      )
    },
    archive: (id: string) => {
      const found = cachedTask(qc, id)
      return run(
        () => core.tasks.archive(id),
        () => ({
          op: 'tasks.archive' as const,
          args: [id],
          entity: `task:${id}`,
          deps: [],
          scope: found?.task.projectId ?? 'boards',
          meta: { title: found?.task.title ?? '' },
        }),
        () => ({ ...(found?.task as Task), archivedAt: now().toISOString() }) as Task,
      )
    },
    restore: (id: string) => {
      const found = cachedTask(qc, id)
      return run(
        () => core.tasks.restore(id),
        () => ({
          op: 'tasks.restore' as const,
          args: [id],
          entity: `task:${id}`,
          deps: [],
          scope: found?.task.projectId ?? 'boards',
          meta: { title: found?.task.title ?? '' },
        }),
        () => ({ ...(found?.task as Task), archivedAt: null }) as Task,
      )
    },
  } as Muninn['tasks']

  /** `base` de una edición: lo que dejó la acción antes de su cambio optimista (`rememberBase`) o, si no, la caché. */
  function baseOf(id: string, fields: string[]) {
    const remembered = takeBase(id)
    if (remembered) return pick(remembered, fields)
    return pick(cachedTask(qc, id)?.task ?? cachedItem(qc, id)?.item ?? cachedNote(qc, id), fields)
  }

  // ─── Subtareas ───

  const checklist = {
    ...core.checklist,
    add: (
      taskId: string,
      title: string,
      opts: { done?: boolean; index?: number; id?: string } = {},
    ) => {
      const withId = { ...opts, id: opts.id ?? crypto.randomUUID() }
      return run(
        () => core.checklist.add(taskId, title, withId),
        () => ({
          op: 'checklist.add' as const,
          args: [taskId, title, withId],
          entity: `item:${withId.id}`,
          deps: [`task:${taskId}`],
          scope: projectOfTask(qc, taskId),
          meta: { title, taskId },
        }),
        (): ChecklistItem => {
          const ts = now().toISOString()
          return {
            id: withId.id,
            taskId,
            title: title.trim(),
            done: withId.done ?? false,
            position: '',
            createdAt: ts,
            updatedAt: ts,
          }
        },
      )
    },
    update: (id: string, patch: Partial<Pick<ChecklistItem, 'title' | 'done'>>) => {
      const found = cachedItem(qc, id)
      const base = baseOf(id, Object.keys(patch))
      return run(
        () => core.checklist.update(id, patch),
        () => ({
          op: 'checklist.update' as const,
          args: [id, patch],
          entity: `item:${id}`,
          deps: found ? [`task:${found.taskId}`] : [],
          scope: found ? projectOfTask(qc, found.taskId) : 'boards',
          base,
          meta: { title: patch.title ?? found?.item.title ?? '', taskId: found?.taskId },
        }),
        () => ({ ...(found?.item as ChecklistItem), ...patch }) as ChecklistItem,
      )
    },
    move: (id: string, index: number) => {
      const found = cachedItem(qc, id)
      return run(
        () => core.checklist.move(id, index),
        () => ({
          op: 'checklist.move' as const,
          args: [id, index],
          entity: `item:${id}`,
          deps: found ? [`task:${found.taskId}`] : [],
          scope: found ? projectOfTask(qc, found.taskId) : 'boards',
          meta: { title: found?.item.title ?? '', taskId: found?.taskId },
        }),
        () => found?.item as ChecklistItem,
      )
    },
    delete: (id: string) => {
      const found = cachedItem(qc, id)
      return run(
        () => core.checklist.delete(id),
        () => ({
          op: 'checklist.delete' as const,
          args: [id],
          entity: `item:${id}`,
          deps: found ? [`task:${found.taskId}`] : [],
          scope: found ? projectOfTask(qc, found.taskId) : 'boards',
          meta: { title: found?.item.title ?? '', taskId: found?.taskId },
        }),
        () => undefined,
      )
    },
  } as Muninn['checklist']

  // ─── Notas: solo título y texto en este paso ───

  const notes = {
    ...core.notes,
    update: (id: string, patch: UpdateNoteInput) => {
      const textOnly = Object.keys(patch).every((k) => k === 'title' || k === 'content')
      // Lo demás (fijar, mover de espacio…) es del paso 2: va al core como siempre y, sin red, falla y avisa.
      if (!textOnly) return core.notes.update(id, patch)
      const note = cachedNote(qc, id)
      const base = baseOf(id, Object.keys(patch))
      return run(
        () => core.notes.update(id, patch),
        () => ({
          op: 'notes.update' as const,
          args: [id, patch],
          entity: `note:${id}`,
          deps: [],
          scope: `note:${id}`,
          base,
          meta: { title: patch.title ?? note?.title ?? '' },
        }),
        () => ({ ...(note as Note), ...patch, updatedAt: now().toISOString() }) as Note,
      )
    },
  } as Muninn['notes']

  // Con extendMuninn y no `{ ...core }`: el asistente necesita `withActor` sobre este objeto.
  const muninn = extendMuninn(core, { tasks, checklist, notes })

  // ─── Reproducir ───

  interface Conflict {
    op: QueueOp
    id: string
    server: Record<string, unknown>
  }

  async function current(e: QueueEntry): Promise<Record<string, unknown>> {
    const id = e.args[0] as string
    if (e.op === 'tasks.update')
      return (await core.tasks.get(id)) as unknown as Record<string, unknown>
    if (e.op === 'notes.update')
      return (await core.notes.get(id)) as unknown as Record<string, unknown>
    const item = (await core.checklist.list(e.meta.taskId ?? '')).find((i) => i.id === id)
    if (!item) throw Object.assign(new Error(`Subtarea ${id} no existe`), { name: 'NotFoundError' })
    return item as unknown as Record<string, unknown>
  }

  /** Aplica una entrada. Devuelve los conflictos (gana lo de aquí) y si el texto de una nota fue a otra nota. */
  async function apply(e: QueueEntry, conflicts: Conflict[], copies: string[]) {
    const [a, b, c] = e.args as [never, never, never]
    if (isUpdate(e.op) && e.base) {
      const patch = { ...(e.args[1] as Record<string, unknown>) }
      const cur = await current(e)
      const clash = conflictsOf(cur, e.base, patch)
      if (e.op === 'notes.update' && clash.includes('content')) {
        await copyNote(cur as unknown as Note, patch)
        delete patch.content
      }
      const rest = clash.filter((f) => f !== 'content' || e.op !== 'notes.update')
      if (rest.length) conflicts.push({ op: e.op, id: a, server: pick(cur, rest) })
      if (e.op === 'notes.update' && clash.includes('content')) copies.push(e.meta.title)
      if (Object.keys(patch).length === 0) return
      if (e.op === 'tasks.update') await core.tasks.update(a, patch)
      else if (e.op === 'checklist.update') await core.checklist.update(a, patch)
      else await core.notes.update(a, patch)
      return
    }
    switch (e.op) {
      case 'tasks.create':
        return void (await core.tasks.create(a))
      case 'tasks.move':
        return void (await core.tasks.move(a, b))
      case 'tasks.archive':
        return void (await core.tasks.archive(a))
      case 'tasks.restore':
        return void (await core.tasks.restore(a))
      case 'checklist.add':
        return void (await core.checklist.add(a, b, c))
      case 'checklist.move':
        return void (await core.checklist.move(a, b))
      case 'checklist.delete':
        return void (await core.checklist.delete(a))
      default:
        return void (await (e.op === 'tasks.update'
          ? core.tasks.update(a, b)
          : e.op === 'checklist.update'
            ? core.checklist.update(a, b)
            : core.notes.update(a, b)))
    }
  }

  /** El texto chocó: lo de aquí va a una nota nueva, hermana justo después de la original (ADR-0034, punto 4). */
  async function copyNote(original: Note, patch: Record<string, unknown>) {
    const siblings = await core.notes.list({
      projectId: original.projectId,
      parentId: original.parentId,
    })
    const at = siblings.findIndex((n) => n.id === original.id)
    await core.notes.create({
      title: t('offline.copyTitle', { title: (patch.title as string) ?? original.title }),
      content: patch.content as string,
      projectId: original.projectId,
      parentId: original.parentId,
      kind: original.kind,
      ...(at >= 0 ? { index: at + 1 } : {}),
    })
  }

  function setStatus(next: typeof status) {
    status = next
    publish()
  }

  function schedule() {
    clearTimeout(retryTimer)
    if (!o.listen || disposed || queue.length === 0) return
    // 30 s y, si sigue fallando, el doble cada vez (hasta 5 min).
    const wait = Math.min(30_000 * 2 ** failures, 300_000)
    retryTimer = setTimeout(() => void flush(), wait)
  }

  async function send() {
    const conflicts: Conflict[] = []
    const copies: string[] = []
    const discarded: { title: string; reason: string }[] = []
    let sent = 0
    const cutoff = now().getTime() - MAX_AGE_MS
    const expired = queue.filter((e) => new Date(e.createdAt).getTime() < cutoff)
    if (expired.length) {
      change(queue.filter((e) => !expired.includes(e)))
      await i18n.loadNamespaces('common')
      notify.error(t('offline.expired', { count: expired.length }))
    }
    setStatus('sending')
    while (queue.length && online() && !disposed) {
      const e = queue[0] as QueueEntry
      locked = e.id
      try {
        await apply(e, conflicts, copies)
        sent++
        failures = 0
      } catch (err) {
        if (isRejection(err)) {
          discarded.push({ title: e.meta.title, reason: (err as Error).message })
        } else {
          locked = undefined
          failures++
          setStatus(isAuthError(err) ? 'auth' : 'waiting')
          schedule()
          break
        }
      }
      locked = undefined
      // Se quita la enviada (y, si era una creación rechazada, lo que dependía de ella).
      const rest = queue.filter((x) => x.id !== e.id)
      const dropped = discarded.length && isCreate(e.op) ? without(rest, e.entity) : rest
      change(dropped)
    }
    if (queue.length === 0) {
      setStatus('idle')
      // Lo optimista se cambia por lo que calculó el servidor (claves de orden, `completedAt`…).
      void qc.invalidateQueries()
    }
    if (sent || discarded.length) await report(sent, conflicts, copies, discarded)
  }

  async function report(
    sent: number,
    conflicts: Conflict[],
    copies: string[],
    discarded: { title: string; reason: string }[],
  ) {
    await i18n.loadNamespaces('common')
    if (sent) {
      const undo = conflicts.length
        ? {
            label: t('feedback.undo'),
            onClick: async () => {
              try {
                for (const c of conflicts) {
                  if (c.op === 'tasks.update') await muninn.tasks.update(c.id, c.server)
                  else if (c.op === 'checklist.update')
                    await muninn.checklist.update(c.id, c.server)
                  else await muninn.notes.update(c.id, c.server)
                }
                void qc.invalidateQueries()
                notify.info(t('feedback.undone'))
              } catch (err) {
                fail(t('feedback.undoFailed'), err)
              }
            },
          }
        : undefined
      notify.success(t('offline.sent', { count: sent }), {
        icon: 'sync',
        description: conflicts.length
          ? t('offline.conflicts', { count: conflicts.length })
          : undefined,
        action: undo,
        ...(conflicts.length ? { duration: 10_000 } : {}),
      })
    }
    for (const title of copies) {
      notify.info(t('offline.copied', { title }), { description: t('offline.copiedHint') })
    }
    if (discarded.length) {
      notify.error(t('offline.discarded', { count: discarded.length }), {
        description: discarded.map((d) => `${d.title}: ${d.reason}`).join(' · '),
      })
    }
  }

  /** Envía lo pendiente. Una sola pestaña a la vez (`navigator.locks`), y una sola vez aunque se llame seguido. */
  function flush(): Promise<void> {
    if (flushing || queue.length === 0 || !online() || disposed)
      return flushing ?? Promise.resolve()
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
    flushing = (locks ? locks.request('muninn-queue', () => send()) : send()).finally(() => {
      flushing = undefined
    })
    return flushing
  }

  queue = await storage.load()
  publish()

  const listeners: [EventTarget, string, () => void][] = []
  if (o.listen) {
    const go = () => void flush()
    const onVisible = () => {
      if (document.visibilityState === 'visible') go()
    }
    listeners.push(
      [window, 'online', go],
      [window, 'focus', go],
      [document, 'visibilitychange', onVisible],
    )
    for (const [target, type, fn] of listeners) target.addEventListener(type, fn)
    // Además de estos avisos, `schedule` reintenta a los 30 s con espera creciente mientras quede algo.
    go()
  }

  return {
    muninn,
    flush,
    dispose() {
      disposed = true
      clearTimeout(retryTimer)
      for (const [target, type, fn] of listeners) target.removeEventListener(type, fn)
      setQueuedBusy(() => false)
      resetQueueState()
    },
  }
}
