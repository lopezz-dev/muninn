import { describe, expect, it } from 'vitest'
import { benchFixture } from '../bench/fixture'
import {
  buildMorningReport,
  type ChatMessage,
  type ChatProvider,
  catalog,
  createScriptedProvider,
  digestPrompt,
  reportIntro,
  reportTitle,
  runAssistant,
  type ScriptedStep,
  systemPrompt,
  TOOL_TITLES_EN,
  toolTitle,
} from '../src'

/**
 * Lo que el asistente escribe para el usuario, en el idioma de la cuenta (ADR-0077, fase 5): los cambios con «Deshacer»,
 * el título de cada herramienta, el informe de la mañana y el idioma que se le pide al modelo.
 */

const ask = (content: string) => [{ role: 'user' as const, content }]
const scripted = (steps: ScriptedStep[]) => createScriptedProvider([{ when: () => true, steps }])

/** Un proveedor que apunta lo que se le manda (para ver el idioma que se le pide). */
function spy(): ChatProvider & { sent: ChatMessage[][] } {
  const inner = scripted([{ text: 'ok' }])
  const sent: ChatMessage[][] = []
  return {
    ...inner,
    sent,
    chat: (req) => {
      sent.push(req.messages)
      return inner.chat(req)
    },
  }
}

describe('cambios del asistente en el idioma de la cuenta', () => {
  const steps: ScriptedStep[] = [
    {
      calls: [
        { name: 'create_task', arguments: { project: 'Muninn', title: 'Idioma F5' } },
        { name: 'create_note', arguments: { title: 'Nota F5', content: 'x' } },
      ],
    },
    { text: 'Hecho.' },
  ]

  it('en inglés', async () => {
    const app = await benchFixture()
    const res = await runAssistant(ask('x'), { app, locale: 'en', provider: scripted(steps) })
    expect(res.changes.map((c) => c.summary)).toEqual([
      'Task “Idioma F5” created in Muninn',
      'Note “Nota F5” created',
    ])
    expect(res.tools.map((t) => t.title)).toEqual(['Create task', 'Create note'])
  })

  it('en español (y por defecto)', async () => {
    for (const locale of ['es', undefined] as const) {
      const app = await benchFixture()
      const res = await runAssistant(ask('x'), { app, locale, provider: scripted(steps) })
      expect(res.changes.map((c) => c.summary)).toEqual([
        'Tarea «Idioma F5» creada en Muninn',
        'Nota «Nota F5» creada',
      ])
      expect(res.tools.map((t) => t.title)).toEqual(['Crear tarea', 'Crear nota'])
    }
  })

  it('un movimiento, con el importe en el formato de cada idioma', async () => {
    const call: ScriptedStep[] = [
      {
        calls: [
          {
            name: 'create_transaction',
            arguments: { kind: 'expense', amount: 1284.3, account: 'Imagin', concept: 'Cena' },
          },
        ],
      },
      { text: 'Hecho.' },
    ]
    const en = await runAssistant(ask('x'), {
      app: await benchFixture(),
      locale: 'en',
      provider: scripted(call),
    })
    expect(en.changes[0]?.summary).toBe('Expense of €1,284.30 recorded (“Cena”) in Imagin')
    const es = await runAssistant(ask('x'), {
      app: await benchFixture(),
      locale: 'es',
      provider: scripted(call),
    })
    expect(es.changes[0]?.summary.replace(/\s/g, ' ')).toBe(
      'Gasto de 1.284,30 € apuntado («Cena») en Imagin',
    )
  })

  it('se le pide al modelo que conteste en el idioma de la cuenta', async () => {
    const app = await benchFixture()
    const provider = spy()
    await runAssistant(ask('x'), { app, locale: 'en', provider })
    expect(provider.sent[0]?.[0]?.content).toContain('Responde siempre en inglés')
    expect(systemPrompt('2026-10-22')).toContain('Responde siempre en español')
  })
})

describe('títulos de las herramientas', () => {
  it('todas tienen título en inglés', () => {
    const missing = catalog.filter((t) => !TOOL_TITLES_EN[t.name]).map((t) => t.name)
    expect(missing).toEqual([])
  })

  it('toolTitle según el idioma', () => {
    const tool = { name: 'create_task', title: 'Crear tarea' }
    expect(toolTitle(tool, 'en')).toBe('Create task')
    expect(toolTitle(tool, 'es')).toBe('Crear tarea')
    expect(toolTitle({ name: 'nueva', title: 'Nueva' }, 'en')).toBe('Nueva')
  })
})

describe('informe de la mañana en inglés', () => {
  it('cuerpo, título y entradilla', async () => {
    const app = await benchFixture()
    const body = buildMorningReport({
      today: app.today(),
      overview: await app.overview(),
      charges: await app.finance.subscriptions.upcoming({ days: 7 }),
      digest: { content: '- **Tauri**: new guide.' } as never,
      generatedAt: new Date('2026-10-22T06:30:00Z'),
      scheduledTime: '08:30',
      timeZone: 'Europe/Madrid',
      locale: 'en',
    })
    expect(body).toContain('_Made at 08:30, Thursday, 22 October 2026._')
    expect(body).toContain('## Tasks')
    expect(body).toContain('**Overdue (2)**')
    expect(body).toContain('- Firma y notarización en macOS · HuginnDB · since 17 Oct')
    expect(body).toContain('**Due today (1)**')
    expect(body).toContain('## Upcoming charges')
    expect(body).toContain('- Vercel Pro · €20.00 · tomorrow')
    expect(body).toContain('- Netflix · €12.99 · in 3 days')
    expect(body).toContain('## News\n- **Tauri**: new guide.')

    const late = buildMorningReport({
      today: app.today(),
      overview: null,
      charges: [],
      digest: null,
      generatedAt: new Date('2026-10-22T08:42:00Z'),
      scheduledTime: '08:30',
      timeZone: 'Europe/Madrid',
      locale: 'en',
    })
    expect(late).toBe(
      '_Made at 10:42: at 08:30 the computer was off or Muninn was closed._\n\n## Upcoming charges\nNo subscription charges in the next few days.',
    )

    expect(reportTitle('2026-10-22', 'en')).toBe('Morning report · Thursday 22 Oct')
    expect(reportTitle('2026-10-22', 'es')).toBe('Informe de la mañana · jueves, 22 oct')

    const provider = spy()
    await reportIntro(provider, body, 1000, 'en')
    expect(provider.sent[0]?.[0]?.content).toContain('UNA o DOS frases en inglés')
  })
})

describe('resumen de noticias', () => {
  it('se pide en el idioma de la cuenta', () => {
    const base = { items: [], sources: [], projects: [], today: '2026-10-22' }
    expect(digestPrompt({ ...base, locale: 'en' })[0]?.content).toContain(
      'Resume sus noticias del día en inglés',
    )
    expect(digestPrompt(base)[0]?.content).toContain('Resume sus noticias del día en español')
  })
})
