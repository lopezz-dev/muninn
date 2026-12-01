import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createMemoryStore, createMuninn } from '@muninn/core'
import { describe, expect, it } from 'vitest'
import { createMuninnMcpServer } from '../src/server'

async function connect() {
  const server = createMuninnMcpServer(
    createMuninn(createMemoryStore(), { actor: 'mcp', locale: () => 'es' }),
  )
  const client = new Client({ name: 'test', version: '0.0.0' })
  const [a, b] = InMemoryTransport.createLinkedPair()
  await Promise.all([server.connect(a), client.connect(b)])
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await client.callTool({ name, arguments: args })
    const text = (res.content as { text: string }[])[0]?.text ?? ''
    return { isError: Boolean(res.isError), text, data: res.isError ? null : JSON.parse(text) }
  }
  return { client, call }
}

describe('servidor MCP en el idioma de la cuenta (ADR-0077, fase 5)', () => {
  const titles = async (locale?: 'en' | 'es') => {
    const server = createMuninnMcpServer(createMuninn(createMemoryStore(), { actor: 'mcp' }), {
      locale,
    })
    const client = new Client({ name: 'test', version: '0.0.0' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await Promise.all([server.connect(a), client.connect(b)])
    const tools = (await client.listTools()).tools
    return {
      tools: Object.fromEntries(tools.map((t) => [t.name, t.title])),
      description: client.getServerVersion()?.description,
    }
  }

  it('títulos y descripción en inglés', async () => {
    const en = await titles('en')
    expect(en.tools.create_task).toBe('Create task')
    expect(en.tools.overview).toBe('Daily overview')
    expect(en.description).toMatch(/^Your personal operating system/)
  })

  it('en español por defecto', async () => {
    const es = await titles()
    expect(es.tools.create_task).toBe('Crear tarea')
    expect(es.description).toMatch(/^Tu sistema operativo personal/)
  })
})

describe('servidor MCP', () => {
  it('expone las herramientas esperadas', async () => {
    const { client } = await connect()
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).toEqual(
      expect.arrayContaining([
        'overview',
        'create_task',
        'move_task',
        'project_status',
        'list_note_comments',
        'comment_on_note',
        'reply_to_comment',
        'resolve_comment',
      ]),
    )
    expect(names).not.toContain('delete_task')
    expect(names.some((n) => /delete|remove/.test(n))).toBe(false)
  })

  it('se presenta con el nombre, la descripción y el logo de Muninn', async () => {
    const { client } = await connect()
    const info = client.getServerVersion()
    expect(info?.title).toBe('Muninn')
    expect(info?.description).toMatch(/proyectos y tareas/)
    expect(info?.websiteUrl).toBe('https://muninn-sepia.vercel.app')
    expect(info?.icons?.[0]).toMatchObject({ mimeType: 'image/png', sizes: ['96x96'] })
    expect(info?.icons?.[0]?.src).toMatch(/^data:image\/png;base64,iVBORw0KGgo/)
  })

  it('flujo completo resolviendo proyecto y columna por nombre', async () => {
    const { call } = await connect()
    await call('create_project', { name: 'Muninn' })
    const task = (await call('create_task', { project: 'muninn', title: 'Montar MCP' })).data
    expect(task.source).toBe('mcp')

    await call('move_task', { taskId: task.id, column: 'En curso' })
    let status = (await call('project_status', { project: 'Muninn' })).data
    expect(status.inProgress.map((t: { title: string }) => t.title)).toEqual(['Montar MCP'])

    await call('complete_task', { taskId: task.id })
    status = (await call('project_status', { project: 'Muninn' })).data
    expect(status.counts.done).toBe(1)
  })

  it('devuelve errores legibles al modelo', async () => {
    const { call } = await connect()
    await call('create_project', { name: 'Uno' })
    const res = await call('create_task', { project: 'Inexistente', title: 'x' })
    expect(res.isError).toBe(true)
    expect(res.text).toContain('Uno')
  })
})
