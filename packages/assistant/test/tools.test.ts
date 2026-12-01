import { createMemoryStore, createMuninn, type Muninn } from '@muninn/core'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { type Change, catalog, resolveProject } from '../src/tools'

const setup = () =>
  createMuninn(createMemoryStore(), { actor: 'mcp', timeZone: 'UTC', locale: () => 'es' })

/** Ejecuta una herramienta del catálogo como lo hace el MCP, validando los argumentos con su esquema. */
async function call(app: Muninn, name: string, args: Record<string, unknown>) {
  const tool = catalog.find((t) => t.name === name)
  if (!tool) throw new Error(`No existe ${name}`)
  const changes: Omit<Change, 'tool'>[] = []
  const parsed = z.object(tool.input).parse(args)
  const result = await tool.run({ app, changed: (c) => changes.push(c) }, parsed)
  return { result, changes }
}

describe('proyecto por nombre', () => {
  it('gana el activo sobre un archivado con el mismo nombre', async () => {
    const app = setup()
    const old = await app.projects.create({ name: 'Muninn' })
    await app.tasks.create({ projectId: old.id, title: 'vieja' })
    await app.projects.archive(old.id)
    const live = await app.projects.create({ name: 'Muninn' })
    await app.tasks.create({ projectId: live.id, title: 'nueva' })

    expect((await resolveProject(app, 'muninn')).id).toBe(live.id)
    const { result } = await call(app, 'list_tasks', { project: 'Muninn' })
    expect((result as { title: string }[]).map((t) => t.title)).toEqual(['nueva'])
  })

  it('el pausado también gana al archivado, y un archivado solo sigue valiendo', async () => {
    const app = setup()
    const archived = await app.projects.create({ name: 'Huginn' })
    await app.projects.archive(archived.id)
    expect((await resolveProject(app, 'Huginn')).id).toBe(archived.id)
    const paused = await app.projects.create({ name: 'Huginn' })
    await app.projects.update(paused.id, { status: 'paused' })
    expect((await resolveProject(app, 'Huginn')).id).toBe(paused.id)
  })

  it('con varios sin archivar, error claro con los ids', async () => {
    const app = setup()
    const a = await app.projects.create({ name: 'Web' })
    const b = await app.projects.create({ name: 'web' })
    await expect(resolveProject(app, 'WEB')).rejects.toThrow(/2 proyectos.*Usa el id/)
    await expect(resolveProject(app, 'WEB')).rejects.toThrow(a.id)
    await expect(resolveProject(app, 'WEB')).rejects.toThrow(b.id)
  })

  it('el nombre exacto gana a los que lo contienen', async () => {
    const app = setup()
    await app.projects.create({ name: 'App móvil' })
    const exact = await app.projects.create({ name: 'App' })
    expect((await resolveProject(app, 'app')).id).toBe(exact.id)
    await expect(resolveProject(app, 'ap')).rejects.toThrow(/2 proyectos/)
  })
})

describe('create_task y create_tasks', () => {
  it('create_task crea también el checklist', async () => {
    const app = setup()
    await app.projects.create({ name: 'Muninn' })
    const { result } = await call(app, 'create_task', {
      project: 'Muninn',
      title: 'Lote',
      checklist: ['uno', 'dos'],
    })
    expect((result as { checklist: { title: string }[] }).checklist.map((i) => i.title)).toEqual([
      'uno',
      'dos',
    ])
  })

  it('create_tasks crea en orden, informa de cada fallo y deshace archivando', async () => {
    const app = setup()
    const p = await app.projects.create({ name: 'Muninn' })
    await app.projects.create({ name: 'Otro' })
    const { result, changes } = await call(app, 'create_tasks', {
      project: 'Muninn',
      tasks: [
        { title: 'a', checklist: ['a1', 'a2'] },
        { title: 'b', column: 'no existe' },
        { title: 'c', project: 'Otro', column: 'backlog' },
        { title: 'd', project: 'Fantasma' },
        { title: 'e', column: 'En curso' },
      ],
    })
    const { created, failed, results } = result as {
      created: number
      failed: number
      results: { index: number; ok: boolean; id?: string; checklist?: number; error?: string }[]
    }
    expect([created, failed]).toEqual([3, 2])
    expect(results.map((r) => [r.index, r.ok])).toEqual([
      [0, true],
      [1, false],
      [2, true],
      [3, false],
      [4, true],
    ])
    expect(results[0]?.checklist).toBe(2)
    expect(results[1]?.error).toMatch(/Columna "no existe"/)
    expect(results[3]?.error).toMatch(/Fantasma/)
    expect(
      (await app.tasks.list({ projectId: p.id })).map((t) => [t.title, t.column.kind]),
    ).toEqual([
      ['a', 'todo'],
      ['e', 'in_progress'],
    ])

    expect(changes).toHaveLength(1)
    await changes[0]?.undo(app)
    expect(await app.tasks.list({})).toEqual([])
  })

  it('create_tasks sin proyecto en ningún sitio falla solo en esa tarea', async () => {
    const app = setup()
    await app.projects.create({ name: 'Muninn' })
    const { result } = await call(app, 'create_tasks', {
      tasks: [{ title: 'suelta' }, { title: 'con', project: 'Muninn' }],
    })
    const { results } = result as { results: { ok: boolean; error?: string }[] }
    expect(results.map((r) => r.ok)).toEqual([false, true])
    expect(results[0]?.error).toMatch(/Falta el proyecto/)
  })

  it('create_tasks admite como mucho 50', async () => {
    const tool = catalog.find((t) => t.name === 'create_tasks')
    const schema = z.object(tool?.input ?? {})
    const tasks = Array.from({ length: 51 }, (_, i) => ({ title: `t${i}` }))
    expect(schema.safeParse({ project: 'x', tasks }).success).toBe(false)
    expect(schema.safeParse({ project: 'x', tasks: tasks.slice(0, 50) }).success).toBe(true)
  })
})

describe('notas en árbol', () => {
  it('crea hijas, lista un nivel y mueve con deshacer', async () => {
    const app = setup()
    const p = await app.projects.create({ name: 'Muninn' })
    const { result: mother } = await call(app, 'create_note', {
      title: 'Planificación',
      content: '',
      project: 'Muninn',
      kind: 'folder',
    })
    const motherId = (mother as { id: string }).id
    await call(app, 'create_note', { title: 'Reajustes', content: 'x', parentId: motherId })
    const { result: level } = await call(app, 'list_notes', { parentId: motherId })
    expect(
      (level as { title: string; projectId: string }[]).map((n) => [n.title, n.projectId]),
    ).toEqual([['Reajustes', p.id]])

    const { result: moved, changes } = await call(app, 'move_note', {
      noteId: motherId,
      parentId: null,
      general: true,
    })
    expect(moved).toMatchObject({ projectId: null, parentId: null })
    const [child] = await app.notes.list({ parentId: motherId })
    expect(child?.projectId).toBeNull()

    await changes[0]?.undo?.(app)
    expect(await app.notes.get(motherId)).toMatchObject({ projectId: p.id, parentId: null })
    expect((await app.notes.get(child?.id ?? '')).projectId).toBe(p.id)
  })
})

describe('comentarios de notas (ADR-0079)', () => {
  it('flujo de un encargo «Para Claude»: listar, cambiar la nota, responder y resolver, con deshacer', async () => {
    const app = setup()
    const note = await app.notes.create({
      title: 'Plan',
      content: 'El **corte** de la 0.11 es el 27-11.',
    })
    const { result: opened, changes: c1 } = await call(app, 'comment_on_note', {
      noteId: note.id,
      quote: 'corte de la 0.11',
      body: 'Muévelo al 04-12',
      forAgent: true,
    })
    const threadId = (opened as { id: string }).id
    expect(c1[0]?.summary).toContain('corte de la 0.11')

    const { result: listed } = await call(app, 'list_note_comments', { forAgent: true })
    expect(listed).toEqual([
      expect.objectContaining({
        id: threadId,
        noteId: note.id,
        noteTitle: 'Plan',
        quote: 'corte de la 0.11',
        orphaned: false,
        forAgent: true,
        resolvedAt: null,
        comments: [expect.objectContaining({ actor: 'mcp', body: 'Muévelo al 04-12' })],
      }),
    ])

    await call(app, 'update_note', {
      noteId: note.id,
      content: 'El **corte** de la 0.11 es el 04-12.',
    })
    const { changes: c2 } = await call(app, 'reply_to_comment', { threadId, body: 'Cambiado' })
    const { result: resolved, changes: c3 } = await call(app, 'resolve_comment', { threadId })
    expect(resolved).toMatchObject({ resolvedBy: 'mcp' })
    expect((await call(app, 'list_note_comments', { forAgent: true })).result).toEqual([])

    const { result: all } = await call(app, 'list_note_comments', {
      noteId: note.id,
      status: 'all',
    })
    expect((all as { comments: unknown[] }[])[0]?.comments).toHaveLength(2)

    // Deshacer: reabrir, archivar la respuesta y archivar el hilo.
    await c3[0]?.undo(app)
    expect((await app.comments.get(threadId)).resolvedAt).toBeNull()
    await c2[0]?.undo(app)
    expect(await app.comments.list({ noteId: note.id })).toHaveLength(1)
    await c1[0]?.undo(app)
    expect(await app.comments.list({ noteId: note.id, status: 'all' })).toHaveLength(0)
  })

  it('una cita con marcas de Markdown no está en el texto visible: error de validación', async () => {
    const app = setup()
    const note = await app.notes.create({ content: '**Hola**' })
    await expect(
      call(app, 'comment_on_note', { noteId: note.id, quote: '**Hola**', body: 'x' }),
    ).rejects.toThrow(/no está en la nota/)
  })
})

describe('herramientas de Inversiones', () => {
  const NOW = '2026-11-10T18:00:00Z'
  const invest = async () => {
    const app = createMuninn(
      createMemoryStore(undefined, {
        now: () => NOW,
        fxRates: [{ currency: 'USD', date: '2026-11-06', rate: 1_140_000, source: 'ecb' }],
      }),
      { actor: 'mcp', timeZone: 'UTC', now: () => new Date(NOW), locale: () => 'es' },
    )
    await app.finance.accounts.create({ name: 'IBKR', kind: 'investment', initialBalance: 150_000 })
    return app
  }

  it('alta de instrumento, operación sin duplicar, precios y resumen en unidades naturales', async () => {
    const app = await invest()
    const { result: up } = await call(app, 'upsert_instrument', {
      symbol: 'vwce',
      name: 'Vanguard FTSE All-World',
      assetClass: 'etf',
      currency: 'EUR',
      exposure: { USD: 63.5, JPY: 6 },
      externalId: '128831206',
    })
    expect(up).toMatchObject({
      created: true,
      instrument: { symbol: 'VWCE', exposure: { USD: 6350, JPY: 600 } },
    })

    const trade = {
      account: 'ibkr',
      instrument: '128831206',
      kind: 'opening',
      date: '2026-11-02',
      quantity: '2,5',
      amount: '300,00',
      externalId: 'T1',
    }
    const first = await call(app, 'record_trade', trade)
    expect(first.result).toMatchObject({
      duplicate: false,
      trade: { symbol: 'VWCE', quantity: '2.5' },
    })
    expect(first.changes[0]?.summary).toMatch(/Posición inicial de 2.5 VWCE/)
    expect((await call(app, 'record_trade', trade)).result).toMatchObject({ duplicate: true })

    await call(app, 'set_prices', {
      prices: [{ instrument: 'VWCE', date: '2026-11-10', price: '140,5' }],
    })
    const { result: positions } = await call(app, 'list_positions', {})
    expect(positions).toEqual([
      expect.objectContaining({
        account: 'IBKR',
        symbol: 'VWCE',
        quantity: '2.5',
        lastPrice: '140.5',
        priced: true,
      }),
    ])
    const { result: summary } = (await call(app, 'portfolio_summary', {})) as {
      result: { totals: { value: string }; byExposure: { key: string }[] }
    }
    // 1.200 € de efectivo + 351,25 € en posiciones.
    expect(summary.totals.value).toMatch(/^1\.551,25\s€$/)
    expect(summary.byExposure.map((b) => b.key)).toEqual(['USD', 'EUR', 'JPY'])
    // El yen no tiene tipo en este store: se avisa de que su efecto no cuenta.
    const fx = (summary as unknown as { fxEffect: { withoutRate?: { currency: string }[] } })
      .fxEffect
    expect(fx.withoutRate?.map((c) => c.currency)).toContain('JPY')
    // Con `history`, la evolución semanal; sin ella, nada (es lo caro).
    expect(summary).not.toHaveProperty('history')
    const { result: withHistory } = (await call(app, 'portfolio_summary', { history: 'max' })) as {
      result: { history: { date: string; value: string }[] }
    }
    expect(withHistory.history.at(-1)).toMatchObject({ date: '2026-11-10' })
    expect(withHistory.history.at(-1)?.value).toBe(summary.totals.value)

    // list_finance_accounts dice lo aportado y lo que vale.
    const { result: accounts } = await call(app, 'list_finance_accounts', {})
    expect(accounts).toEqual([expect.objectContaining({ balance: 150_000, value: 155_125 })])
  })

  it('una venta de más se explica; archivar una operación se deshace restaurándola', async () => {
    const app = await invest()
    await call(app, 'upsert_instrument', {
      symbol: 'AAPL',
      name: 'Apple',
      assetClass: 'stock',
      currency: 'USD',
    })
    const { result } = (await call(app, 'record_trade', {
      account: 'IBKR',
      instrument: 'aapl',
      kind: 'buy',
      date: '2026-11-07',
      quantity: 1,
      amount: 114,
    })) as { result: { trade: { id: string; fxRate: string } } }
    expect(result.trade.fxRate).toBe('1.14')
    await expect(
      call(app, 'record_trade', {
        account: 'IBKR',
        instrument: 'AAPL',
        kind: 'sell',
        date: '2026-11-08',
        quantity: 2,
        amount: 230,
      }),
    ).rejects.toThrow(/vender más/)
    const { changes } = await call(app, 'archive_trade', { tradeId: result.trade.id })
    await changes[0]?.undo(app)
    expect((await app.invest.trades.get(result.trade.id)).archivedAt).toBeNull()
  })
})
