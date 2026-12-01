import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { annotationsOf, catalog, isExpectedError, toolTitle } from '@muninn/assistant/tools'
import type { DataLocale, Muninn } from '@muninn/core'
import { MUNINN_ICON } from './icon'

/** Lo que se lee del conector en claude.ai y otros clientes MCP, en el idioma de la cuenta (ADR-0077, fase 5). */
export const MUNINN_DESCRIPTIONS: Record<DataLocale, string> = {
  es: 'Tu sistema operativo personal: proyectos y tareas en Kanban, notas, finanzas y noticias.',
  en: 'Your personal operating system: Kanban projects and tasks, notes, finances and news.',
}
export const MUNINN_WEBSITE = 'https://muninn-sepia.vercel.app'

type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean }

const ok = (data: unknown): ToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(data ?? null) }],
})

/** Errores esperables (validación, no encontrado) vuelven al modelo como texto para que corrija. */
const run = async (fn: () => Promise<unknown>): Promise<ToolResult> => {
  try {
    return ok(await fn())
  } catch (err) {
    if (isExpectedError(err)) {
      return { content: [{ type: 'text', text: err.message }], isError: true }
    }
    throw err
  }
}

/**
 * Servidor MCP de Muninn. Expone el catálogo único de herramientas (`@muninn/assistant/tools`, ADR-0041), el mismo que
 * usa el asistente de la app, para Claude, Codex o un modelo local. No hay borrados definitivos: como mucho, archivar
 * (ADR-0009). Expone todo el catálogo, también lo de los módulos ocultos en la app (ADR-0028).
 *
 * `locale` es el idioma de la cuenta: el de lo que ve el usuario en el cliente (la descripción del conector y el título de
 * cada herramienta). Las descripciones de las herramientas van al modelo y siguen en español. Por defecto, español.
 */
export function createMuninnMcpServer(
  app: Muninn,
  { locale = 'es' }: { locale?: DataLocale } = {},
) {
  // `title`, `description` e `icons` son lo que claude.ai pinta en el conector; sin icono sale el favicon de supabase.co.
  const server = new McpServer({
    name: 'muninn',
    title: 'Muninn',
    version: '0.2.0',
    description: MUNINN_DESCRIPTIONS[locale],
    websiteUrl: MUNINN_WEBSITE,
    icons: [MUNINN_ICON],
  })
  // El MCP no ofrece «Deshacer»: los cambios que anotan las herramientas se ignoran.
  const ctx = { app, changed: () => {} }
  for (const tool of catalog) {
    server.registerTool(
      tool.name,
      {
        title: toolTitle(tool, locale),
        description: tool.description,
        inputSchema: tool.input,
        annotations: annotationsOf(tool),
      },
      (args: Record<string, unknown>) => run(() => tool.run(ctx, args)),
    )
  }
  return server
}
