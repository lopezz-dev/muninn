import { createMemoryStore, createMuninn, type Muninn } from '@muninn/core'
import { notify } from '@muninn/ui'
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isBusy } from '../src/lib/mutations'
import {
  addEntry,
  conflictsOf,
  createOfflineQueue,
  isNetworkError,
  memoryStorage,
  type QueueEntry,
} from '../src/lib/offline-queue'
import { boardQuery } from '../src/lib/queries'
import { getQueueState } from '../src/lib/queue-state'
import { archiveTask, createTask, moveTask, patchTask } from '../src/lib/task-actions'
import { clickUndo } from './undo'

vi.mock('@muninn/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@muninn/ui')>()),
  notify: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}))

beforeEach(() => vi.clearAllMocks())

const entry = (over: Partial<QueueEntry>): QueueEntry => ({
  id: crypto.randomUUID(),
  op: 'tasks.update',
  args: ['t1', {}],
  entity: 'task:t1',
  deps: [],
  scope: 'p1',
  meta: { title: 'T' },
  createdAt: new Date().toISOString(),
  ...over,
})

describe('la cola en puro', () => {
  it('funde dos ediciones seguidas y conserva el base de la primera', () => {
    let q = addEntry([], entry({ args: ['t1', { title: 'B' }], base: { title: 'A' } }))
    q = addEntry(q, entry({ args: ['t1', { title: 'C' }], base: { title: 'B' } }))
    expect(q).toHaveLength(1)
    expect(q[0]?.args[1]).toEqual({ title: 'C' })
    expect(q[0]?.base).toEqual({ title: 'A' })
  })

  it('si una edición vuelve a como estaba («Deshacer»), la entrada desaparece', () => {
    let q = addEntry([], entry({ args: ['t1', { title: 'B' }], base: { title: 'A' } }))
    q = addEntry(q, entry({ args: ['t1', { title: 'A' }], base: { title: 'B' } }))
    expect(q).toEqual([])
  })

  it('archivar lo creado sin red lo quita todo, también sus subtareas', () => {
    let q = addEntry([], entry({ op: 'tasks.create', args: [{}] }))
    q = addEntry(q, entry({ op: 'checklist.add', entity: 'item:i1', deps: ['task:t1'] }))
    q = addEntry(
      q,
      entry({ op: 'tasks.update', args: ['t1', { title: 'x' }], base: { title: 'y' } }),
    )
    q = addEntry(q, entry({ op: 'tasks.archive', args: ['t1'] }))
    expect(q).toEqual([])
  })

  it('no toca la entrada que se está enviando', () => {
    const create = entry({ op: 'tasks.create', args: [{}] })
    const q = addEntry([create], entry({ op: 'tasks.archive', args: ['t1'] }), create.id)
    expect(q.map((e) => e.op)).toEqual(['tasks.create', 'tasks.archive'])
  })

  it('restaurar lo archivado sin red quita el archivado', () => {
    let q = addEntry([], entry({ op: 'tasks.archive', args: ['t1'] }))
    q = addEntry(q, entry({ op: 'tasks.restore', args: ['t1'] }))
    expect(q).toEqual([])
  })

  it('dos movimientos de lo mismo dejan solo el último, al final', () => {
    let q = addEntry([], entry({ op: 'tasks.move', args: ['t1', { after: null }] }))
    q = addEntry(q, entry({ op: 'tasks.update', entity: 'task:t2', args: ['t2', {}] }))
    q = addEntry(q, entry({ op: 'tasks.move', args: ['t1', { after: 't9' }] }))
    expect(q.map((e) => e.entity)).toEqual(['task:t2', 'task:t1'])
    expect(q[1]?.args[1]).toEqual({ after: 't9' })
  })

  it('conflicto solo si el servidor cambió ese campo a otra cosa', () => {
    expect(
      conflictsOf(
        { title: 'A', priority: 'high' },
        { title: 'A', priority: 'low' },
        { title: 'B', priority: 'urgent' },
      ),
    ).toEqual(['priority'])
    expect(conflictsOf({ labels: ['x'] }, { labels: ['x'] }, { labels: ['y'] })).toEqual([])
    // El servidor ya tiene lo mismo que se quiere poner: no hay nada que avisar.
    expect(conflictsOf({ title: 'B' }, { title: 'A' }, { title: 'B' })).toEqual([])
  })

  it('distingue un fallo de red de una regla del core', () => {
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true)
    const rule = Object.assign(new Error('Failed to fetch'), { name: 'ValidationError' })
    expect(isNetworkError(rule)).toBe(false)
    expect(isNetworkError(new Error('otra cosa'))).toBe(false)
  })
})

/** Un core en memoria, la cola encima, un proyecto con una tarea y el tablero en caché. */
async function setup() {
  const core = createMuninn(createMemoryStore(), { timeZone: 'UTC' })
  const qc = new QueryClient()
  let net = true
  const storage = memoryStorage()
  const queue = await createOfflineQueue({ core, qc, storage, online: () => net })
  const m: Muninn = queue.muninn
  const p = await core.projects.create({ name: 'P' })
  const task = await core.tasks.create({ projectId: p.id, title: 'Escribir' })
  const board = await qc.fetchQuery(boardQuery(m, p.id))
  const [todo, doing] = board.columns
  if (!todo || !doing) throw new Error('el proyecto nace con columnas')
  return {
    core,
    m,
    qc,
    p,
    task,
    todo,
    doing,
    queue,
    storage,
    offline: () => {
      net = false
    },
    online: () => {
      net = true
    },
    cached: () => qc.getQueryData<typeof board>(['projects', p.id, 'board']),
  }
}

describe('sin conexión, de punta a punta', () => {
  it('crea, edita y mueve sin red; al volver, se envía en orden y por el core', async () => {
    const s = await setup()
    s.offline()
    const created = await createTask(s.m, s.qc, { projectId: s.p.id, title: 'Sin red' })
    expect(created?.id).toBeTruthy()
    // En caché ya está, con su id definitivo; en el servidor, todavía no.
    expect(s.cached()?.tasks.some((t) => t.id === created?.id)).toBe(true)
    await expect(s.core.tasks.get(created?.id ?? '')).rejects.toThrow()
    await patchTask(s.m, s.qc, s.task as never, { priority: 'high' }, { message: 'x' })
    await moveTask(s.m, s.qc, {
      projectId: s.p.id,
      taskId: s.task.id,
      columnId: s.doing.id,
      index: 0,
    })
    expect(getQueueState().pending).toHaveLength(3)
    expect(getQueueState().ids.has(created?.id ?? '')).toBe(true)
    expect(isBusy(s.p.id)).toBe(true)
    // Lo guardado sobrevive a cerrar la app.
    expect(await s.storage.load()).toHaveLength(3)

    s.online()
    await s.queue.flush()
    expect(getQueueState().pending).toHaveLength(0)
    expect(isBusy(s.p.id)).toBe(false)
    const after = await s.core.tasks.get(s.task.id)
    expect(after?.priority).toBe('high')
    expect(after?.columnId).toBe(s.doing.id)
    expect((await s.core.tasks.get(created?.id ?? ''))?.title).toBe('Sin red')
    expect(notify.success).toHaveBeenLastCalledWith('3 cambios enviados', expect.anything())
  })

  it('«Deshacer» de lo creado sin red lo quita de la cola sin enviar nada', async () => {
    const s = await setup()
    s.offline()
    const created = await createTask(s.m, s.qc, { projectId: s.p.id, title: 'Me arrepiento' })
    expect(getQueueState().pending).toHaveLength(1)
    await clickUndo()
    expect(getQueueState().pending).toHaveLength(0)
    s.online()
    await s.queue.flush()
    await expect(s.core.tasks.get(created?.id ?? '')).rejects.toThrow()
  })

  it('descartar una creación pendiente la quita de la cola y de la pantalla', async () => {
    const s = await setup()
    s.offline()
    const created = await createTask(s.m, s.qc, { projectId: s.p.id, title: 'Descartada' })
    const [pending] = getQueueState().pending
    getQueueState().discard(pending?.id ?? '')
    expect(getQueueState().pending).toHaveLength(0)
    expect(s.cached()?.tasks.some((t) => t.id === created?.id)).toBe(false)
  })

  it('archivar algo que ya existía sí se envía', async () => {
    const s = await setup()
    s.offline()
    await archiveTask(s.m, s.qc, s.task)
    s.online()
    await s.queue.flush()
    expect((await s.core.tasks.get(s.task.id))?.archivedAt).not.toBeNull()
  })

  it('el movimiento se coloca por ancla con los vecinos del momento', async () => {
    const s = await setup()
    const a = await s.core.tasks.create({ projectId: s.p.id, title: 'A', columnId: s.doing.id })
    const b = await s.core.tasks.create({ projectId: s.p.id, title: 'B', columnId: s.doing.id })
    await s.qc.invalidateQueries()
    await s.qc.fetchQuery({ ...boardQuery(s.m, s.p.id), staleTime: 0 })
    s.offline()
    // Detrás de A (índice 1 en «doing»).
    await moveTask(s.m, s.qc, {
      projectId: s.p.id,
      taskId: s.task.id,
      columnId: s.doing.id,
      index: 1,
    })
    // Mientras, en otro dispositivo, B sube arriba del todo.
    await s.core.tasks.move(b.id, { columnId: s.doing.id, index: 0 })
    s.online()
    await s.queue.flush()
    const order = (await s.core.tasks.list({ columnId: s.doing.id })).map((t) => t.id)
    expect(order).toEqual([b.id, a.id, s.task.id])
  })

  it('un conflicto: gana lo de aquí y «Deshacer» pone el valor del servidor', async () => {
    const s = await setup()
    s.offline()
    await patchTask(s.m, s.qc, s.task as never, { title: 'Aquí' }, { message: 'x' })
    // Otro dispositivo cambió el título mientras.
    await s.core.tasks.update(s.task.id, { title: 'Allí' })
    s.online()
    await s.queue.flush()
    expect((await s.core.tasks.get(s.task.id))?.title).toBe('Aquí')
    expect(notify.success).toHaveBeenLastCalledWith(
      '1 cambio enviado',
      expect.objectContaining({ description: '1 se aplicó sobre otro más reciente' }),
    )
    await clickUndo()
    expect((await s.core.tasks.get(s.task.id))?.title).toBe('Allí')
  })

  it('el texto de una nota que cambió en otro sitio va a una nota nueva, justo después', async () => {
    const s = await setup()
    const note = await s.core.notes.create({ title: 'Plan', content: 'v1' })
    s.qc.setQueryData(['notes', note.id], note)
    s.offline()
    await s.m.notes.update(note.id, { content: 'escrito sin red' })
    await s.core.notes.update(note.id, { content: 'escrito en el ordenador' })
    s.online()
    await s.queue.flush()
    expect((await s.core.notes.get(note.id)).content).toBe('escrito en el ordenador')
    const all = await s.core.notes.list({ parentId: null, projectId: null })
    const i = all.findIndex((n) => n.id === note.id)
    expect(all[i + 1]?.content).toBe('escrito sin red')
    expect(all[i + 1]?.title).toBe('Plan (sin conexión)')
  })

  it('lo que el core rechaza se descarta con aviso y no bloquea lo demás', async () => {
    const s = await setup()
    s.offline()
    await patchTask(s.m, s.qc, s.task as never, { priority: 'low' }, { message: 'x' })
    await createTask(s.m, s.qc, { projectId: s.p.id, title: 'Otra' })
    // La tarea desaparece del servidor antes de enviar.
    await s.core.tasks.archive(s.task.id)
    await s.core.tasks.delete(s.task.id)
    s.online()
    await s.queue.flush()
    expect(getQueueState().pending).toHaveLength(0)
    expect(notify.error).toHaveBeenCalledWith('1 cambio no se pudo aplicar', expect.anything())
    expect((await s.core.tasks.list({ projectId: s.p.id })).map((t) => t.title)).toContain('Otra')
  })

  it('con red y sin nada en cola, va directo al core', async () => {
    const s = await setup()
    await patchTask(s.m, s.qc, s.task as never, { title: 'Directo' }, { message: 'x' })
    expect(getQueueState().pending).toHaveLength(0)
    expect((await s.core.tasks.get(s.task.id))?.title).toBe('Directo')
  })
})
