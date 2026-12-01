import { describe, expect, it } from 'vitest'
import { createMemoryStore, createMuninn, indexAfter } from '../src'

// Lo que necesita la cola de escribir sin conexión (ADR-0034): ids del cliente, creaciones idempotentes y el ancla.

const setup = async () => {
  const app = createMuninn(createMemoryStore(), { timeZone: 'UTC' })
  const project = await app.projects.create({ name: 'Muninn' })
  const [todo, doing] = await app.columns.list(project.id)
  if (!todo || !doing) throw new Error('faltan columnas')
  return { app, project, todo, doing }
}

describe('ids generados en el cliente', () => {
  it('una tarea usa el id que se le da y repetirla no la duplica', async () => {
    const { app, project } = await setup()
    const id = crypto.randomUUID()
    const a = await app.tasks.create({ id, projectId: project.id, title: 'Sin red' })
    expect(a.id).toBe(id)
    const b = await app.tasks.create({ id, projectId: project.id, title: 'Reenviada' })
    expect(b.id).toBe(id)
    expect(b.title).toBe('Sin red')
    expect(await app.tasks.list({ projectId: project.id })).toHaveLength(1)
  })

  it('una subtarea usa el id que se le da y repetirla no la duplica', async () => {
    const { app, project } = await setup()
    const task = await app.tasks.create({ projectId: project.id, title: 'T' })
    const id = crypto.randomUUID()
    expect((await app.checklist.add(task.id, 'Uno', { id })).id).toBe(id)
    await app.checklist.add(task.id, 'Uno', { id })
    expect(await app.checklist.list(task.id)).toHaveLength(1)
  })

  it('el store de memoria no acepta un id repetido', async () => {
    const store = createMemoryStore()
    const app = createMuninn(store, { timeZone: 'UTC' })
    const p = await app.projects.create({ name: 'x' })
    await expect(store.projects.insert({ ...p })).rejects.toThrow()
  })
})

describe('mover con ancla', () => {
  it('indexAfter: detrás del ancla, arriba con null y al final si ya no está', () => {
    const s = [{ id: 'a' }, { id: 'b' }]
    expect(indexAfter(s, null)).toBe(0)
    expect(indexAfter(s, 'a')).toBe(1)
    expect(indexAfter(s, 'b')).toBe(2)
    expect(indexAfter(s, 'z')).toBeUndefined()
  })

  it('se coloca detrás del ancla con los vecinos del momento', async () => {
    const { app, project, todo, doing } = await setup()
    const mk = (title: string) =>
      app.tasks.create({ projectId: project.id, title, columnId: doing.id })
    const a = await mk('A')
    const b = await mk('B')
    const c = await mk('C')
    const t = await app.tasks.create({ projectId: project.id, title: 'T', columnId: todo.id })
    // Mientras tanto, otro dispositivo puso C arriba: el ancla sigue siendo «detrás de A».
    await app.tasks.move(c.id, { columnId: doing.id, index: 0 })
    await app.tasks.move(t.id, { columnId: doing.id, after: a.id })
    const order = (await app.tasks.list({ columnId: doing.id })).map((x) => x.title)
    expect(order).toEqual(['C', 'A', 'T', 'B'])
    await app.tasks.move(t.id, { columnId: doing.id, after: null })
    expect((await app.tasks.list({ columnId: doing.id }))[0]?.id).toBe(t.id)
    // Un ancla que ya no está en la columna: al final.
    await app.tasks.archive(b.id)
    await app.tasks.move(t.id, { columnId: doing.id, after: b.id })
    const last = (await app.tasks.list({ columnId: doing.id })).at(-1)
    expect(last?.id).toBe(t.id)
  })
})
