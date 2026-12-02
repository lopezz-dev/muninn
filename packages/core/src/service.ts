import type { z } from 'zod'
import { createAccount } from './account'
import { type DataLocale, defaultColumns } from './defaults'
import { ValidationError } from './errors'
import { createFinance } from './finance'
import { createFx } from './fx'
import { createInvest } from './invest'
import { accountLocale } from './locale'
import { DEFAULT_SETTINGS } from './memory-store'
import { createNews } from './news'
import { createNoteComments } from './note-comments'
import { indexAfter, positionAt, positionsAfter, positionsFor } from './ordering'
import { createPush } from './push'
import {
  type Activity,
  type ActorKind,
  type BoardColumn,
  type ChecklistItem,
  type ColumnKind,
  type CreateColumnInput,
  type CreateNoteInput,
  type CreateProjectInput,
  type CreateTaskInput,
  createColumnInput,
  createNoteInput,
  createProjectInput,
  createTaskInput,
  createTasksInput,
  type GithubIssue,
  type GithubIssueState,
  type GithubPullRequest,
  type GithubSyncScope,
  githubIssue,
  githubPullRequest,
  githubRepo,
  githubRepoList,
  githubSyncScope,
  type MoveNoteInput,
  type MoveTaskInput,
  moveNoteInput,
  moveTaskInput,
  type Note,
  type NoteQuery,
  noteQuery,
  type OutboxKind,
  PROJECT_IMAGE_MAX_BYTES,
  PROJECT_IMAGE_TYPES,
  type Project,
  type ProjectImageKind,
  type Task,
  type TaskQuery,
  type TaskSource,
  taskQuery,
  type UpdateColumnInput,
  type UpdateNoteInput,
  type UpdateProjectInput,
  type UpdateSettingsInput,
  type UpdateTaskInput,
  type UserSettings,
  updateColumnInput,
  updateNoteInput,
  updateProjectInput,
  updateSettingsInput,
  updateTaskInput,
} from './schemas'
import { byPosition, NotFoundError, type OutboxEntry, type Store } from './store'

/** Las columnas de un proyecto nuevo en inglés; en cada idioma, `defaultColumns` (`defaults.ts`). */
export const DEFAULT_COLUMNS: { name: string; kind: ColumnKind }[] = defaultColumns('en')

const OPEN_ACTIVE_KINDS: ColumnKind[] = ['in_progress', 'review']

/** El `source` de las tareas que crea cada actor si no se indica otro. */
const SOURCE_BY_ACTOR: Record<ActorKind, TaskSource> = {
  user: 'manual',
  system: 'manual',
  mcp: 'mcp',
  assistant: 'mcp',
  agent: 'agent',
  github: 'github',
}

/** Por fecha de vencimiento, la más cercana primero (las fechas `AAAA-MM-DD` se ordenan como texto). */
const byDue = (a: Task, b: Task) => (a.dueDate ?? '').localeCompare(b.dueDate ?? '')

/** Orden binario de dos claves (las de fractional-indexing no se comparan con `localeCompare`). */
const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Ids por petición en los filtros `in (…)`: PostgREST los lleva en la URL y con cientos se pasa de largo. */
const IN_CHUNK = 100

/** Lanza `fn` con los ids de `IN_CHUNK` en `IN_CHUNK` (a la vez) y junta los resultados. */
async function inChunks<T>(ids: string[], fn: (chunk: string[]) => Promise<T[]>) {
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += IN_CHUNK) chunks.push(ids.slice(i, i + IN_CHUNK))
  return (await Promise.all(chunks.map(fn))).flat()
}

/** `owner/repo` y número de la issue de una tarea de GitHub; `null` si la tarea no viene de una issue. */
function issueRefOf(task: Task) {
  return task.source === 'github' && task.externalId ? parseGithubExternalId(task.externalId) : null
}

const AGENT_ONLY_GITHUB = 'Solo las tareas de GitHub pueden ir al agente'

/** Intentos de llevar un estado a GitHub antes de dejarlo (con su error a la vista). */
export const GITHUB_MAX_ATTEMPTS = 5

/**
 * `external_id` de una tarea que viene de una issue: `owner/repo#123`, con el repo en minúsculas
 * (GitHub no distingue mayúsculas en los nombres; así `Lopezz-Dev/Muninn` es la misma issue).
 */
export const githubExternalId = (repo: string, issueNumber: number) =>
  `${repo.toLowerCase()}#${issueNumber}`

/** Lo contrario de `githubExternalId`; `null` si no tiene esa forma. */
export function parseGithubExternalId(externalId: string) {
  const m = /^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)#(\d+)$/.exec(externalId)
  return m ? { repo: m[1] as string, number: Number(m[2]) } : null
}

/** Nombres de las etiquetas de una issue, limpios y dentro de los límites de una tarea. */
function issueLabels(issue: GithubIssue): string[] {
  const names = (issue.labels ?? [])
    .map((l) => (typeof l === 'string' ? l : (l.name ?? '')).trim().slice(0, 40))
    .filter(Boolean)
  return [...new Set(names)].slice(0, 20)
}

/**
 * Número de la issue que resuelve un PR del agente: el de su rama `agent/issue-<n>` o, en una rama
 * `agent/…` con otro nombre, el de `Closes|Fixes|Resolves #n` en la descripción. `null` si no es del agente.
 */
export function agentIssueNumber(pr: { head: { ref: string }; body?: string | null }) {
  const branch = /^agent\/issue-(\d+)(?:\D|$)/.exec(pr.head.ref)
  if (branch) return Number(branch[1])
  if (!pr.head.ref.startsWith('agent/')) return null
  const body = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)\b/i.exec(pr.body ?? '')
  return body ? Number(body[1]) : null
}

export type GithubPullResult =
  | { action: 'review' | 'completed' | 'returned' | 'unchanged'; task: Task }
  | { action: 'ignored'; reason: 'not-agent' | 'no-task' | 'archived' }

export type GithubApplyResult =
  | { action: 'created' | 'updated' | 'unchanged'; task: Task }
  | { action: 'ignored'; reason: 'pull-request' | 'no-project' | 'closed' | 'archived' }

export interface MuninnOptions {
  /** Quién actúa: queda registrado en la actividad y decide el `source` por defecto de las tareas. */
  actor?: ActorKind
  /** Reloj inyectable (tests). */
  now?: () => Date
  /** Zona horaria para calcular "hoy" en fechas de vencimiento. Por defecto, la del sistema. */
  timeZone?: string
  /**
   * Contexto que se añade a cada evento de la actividad como `payload.context` (el asistente anota ahí la conversación
   * y la herramienta, ADR-0041). Se lee en cada escritura: puede cambiar entre llamadas.
   */
  activityContext?: () => Record<string, unknown> | undefined
  /**
   * Idioma de lo que el core crea por su cuenta: columnas de un proyecto nuevo y categorías de Finanzas (ADR-0077). Se lee
   * al crearlas. Sin él (o si devuelve `undefined`), el de la cuenta (`preferences.locale`); si la cuenta tiene
   * «automático», inglés.
   */
  locale?: () => DataLocale | undefined
}

export { ValidationError }

/** Tarea con lo justo de su columna para pintarla: nombre, tipo y su color propio (si lo tiene). */
export type TaskWithColumn = Task & {
  column: Pick<BoardColumn, 'id' | 'name' | 'kind'> & { color?: string | null }
}

/** Resultado de cada tarea de `tasks.createMany`, en el orden de la entrada. */
export type CreateManyResult =
  | { ok: true; task: Task; checklist: ChecklistItem[]; checklistError?: string }
  | { ok: false; error: string }

export interface ProjectStatusReport {
  project: Project
  columns: (Pick<BoardColumn, 'id' | 'name' | 'kind' | 'wipLimit'> & { count: number })[]
  counts: {
    open: number
    done: number
    overdue: number
    dueToday: number
    dueThisWeek: number
    completedLast7Days: number
  }
  inProgress: TaskWithColumn[]
  overdue: TaskWithColumn[]
  upcoming: TaskWithColumn[]
  recentActivity: Activity[]
}

export interface OverviewReport {
  today: string
  projects: {
    id: string
    name: string
    color: string
    description: string
    imagePath: string | null
    coverPath: string | null
    githubRepo: string | null
    open: number
    inProgress: number
    overdue: number
    done: number
    /** Abiertas por tipo de columna (las hechas van en `done`). */
    byKind: Record<Exclude<ColumnKind, 'done'>, number>
    /** Abiertas en la columna del agente (ADR-0032). */
    agent: number
    /** Lo último que pasó en el proyecto (actividad), o su última edición si no hay actividad. */
    lastActivityAt: string
    /** Las dos próximas abiertas: primero con fecha (las vencidas antes), luego sin fecha por orden del tablero. */
    next: TaskWithColumn[]
  }[]
  overdue: (TaskWithColumn & { projectName: string })[]
  dueToday: (TaskWithColumn & { projectName: string })[]
  /** Vencen en los próximos 7 días, sin contar hoy, por fecha. */
  upcoming: (TaskWithColumn & { projectName: string })[]
  inProgress: (TaskWithColumn & { projectName: string })[]
  completedToday: number
  /** Las completadas hoy, la más reciente primero. */
  completedTodayTasks: (TaskWithColumn & { projectName: string })[]
  /** Completadas por día en los últimos 7 días (el último es hoy). */
  completedByDay: { date: string; count: number }[]
}

export type Muninn = ReturnType<typeof createMuninn>

/** La ruta es de una imagen del proyecto `id`: `<id>/<archivo>`, quizá tras la carpeta del dueño. */
export const isImageOf = (id: string, imagePath: string) => {
  const parts = imagePath.split('/')
  return parts.length >= 2 && parts.at(-2) === id && /^[\w.-]+$/.test(parts.at(-1) ?? '')
}

/**
 * API de dominio de Muninn. Todo cliente (UI, MCP, agentes, sync de GitHub) pasa por aquí:
 * valida entradas, mantiene el orden del tablero, la semántica de "hecho" y el log de actividad.
 */
export function createMuninn(store: Store, options: MuninnOptions = {}) {
  const actor = options.actor ?? 'user'
  const clock = options.now ?? (() => new Date())
  const nowIso = () => clock().toISOString()
  const dateFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: options.timeZone })
  const today = () => dateFmt.format(clock())
  const addDays = (iso: string, days: number) => {
    const d = new Date(`${iso}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().slice(0, 10)
  }
  const defaultSource = SOURCE_BY_ACTOR[actor]

  const activityRow = (
    entityType: Activity['entityType'],
    entityId: string,
    action: string,
    projectId: string | null,
    payload: Record<string, unknown> = {},
  ) => {
    const context = options.activityContext?.()
    return {
      entityType,
      entityId,
      action,
      projectId,
      actor,
      payload: context ? { ...payload, context } : payload,
    }
  }
  const log = (...args: Parameters<typeof activityRow>) =>
    store.activity.insert(activityRow(...args))

  const parse = <S extends z.ZodType>(schema: S, value: unknown): z.output<S> => {
    const r = schema.safeParse(value)
    if (!r.success) {
      const msg = r.error.issues
        .map((i) => `${i.path.join('.') || 'input'}: ${i.message}`)
        .join('; ')
      throw new ValidationError(msg)
    }
    return r.data
  }

  /** El idioma de la cuenta (ADR-0077): el elegido o, con «automático», el del navegador con el que entró. */
  const userLocale = async (): Promise<DataLocale> =>
    accountLocale((await store.settings.get())?.preferences)

  /** El idioma de lo que se crea por defecto: el que diga quien llama o, si no, el de la cuenta. */
  const dataLocale = async (): Promise<DataLocale> => options.locale?.() ?? userLocale()

  /** Tipos de cambio del BCE (ADR-0085), solo lectura. */
  const fx = createFx({ store, today, parse })
  /** Inversiones (ADR-0086): instrumentos, operaciones, precios y la cartera derivada. */
  const invest = createInvest({ store, actor, nowIso, today, parse, log, fx })
  const finance = createFinance({
    store,
    nowIso,
    today,
    parse,
    log,
    dataLocale,
    valuation: invest.accountValues,
  })
  const news = createNews({ store, nowIso, today, parse, log })
  const push = createPush({ store, nowIso, today, parse, locale: userLocale })
  const account = createAccount({ store, parse })

  const must = async <T>(p: Promise<T | null>, entity: string, id: string) => {
    const v = await p
    if (!v) throw new NotFoundError(entity, id)
    return v
  }

  const { reanchorNote, ...comments } = createNoteComments({
    store,
    actor,
    nowIso,
    parse,
    log,
    getNote: (id) => must(store.notes.get(id), 'Nota', id),
  })

  /** Inserta/mueve con clave de orden; persiste el rebalanceo si hubo colisión. */
  async function place(
    collection: 'projects' | 'columns' | 'tasks' | 'checklist' | 'notes',
    siblings: { id: string; position: string }[],
    index?: number,
  ) {
    const { position, rebalance } = positionAt(siblings, index)
    if (rebalance) {
      for (const r of rebalance) await store[collection].update(r.id, { position: r.position })
    }
    return position
  }

  // ─── Proyectos ─────────────────────────────────────────────────────────────

  async function getProject(id: string) {
    return must(store.projects.get(id), 'Proyecto', id)
  }

  async function listProjects(opts: { includeArchived?: boolean } = {}) {
    return store.projects.list({
      statuses: opts.includeArchived ? undefined : ['active', 'paused'],
    })
  }

  async function createProject(input: CreateProjectInput) {
    const data = parse(createProjectInput, input)
    const siblings = await store.projects.list({})
    const project = await store.projects.insert({
      name: data.name,
      description: data.description ?? '',
      color: data.color ?? 'blue',
      icon: data.icon ?? null,
      imagePath: null,
      coverPath: null,
      githubRepo: data.githubRepo ?? null,
      agentColumnId: null,
      status: 'active',
      position: await place('projects', siblings),
    })
    // Las posiciones ya vienen calculadas: el orden de llegada no importa y van a la vez.
    const columns = defaultColumns(await dataLocale())
    const positions = positionsFor(columns.length)
    await Promise.all(
      columns.map((c, i) =>
        store.columns.insert({
          projectId: project.id,
          name: c.name,
          kind: c.kind,
          color: null,
          wipLimit: null,
          position: positions[i] as string,
        }),
      ),
    )
    await log('project', project.id, 'created', project.id, { name: project.name })
    return project
  }

  async function updateProject(id: string, input: UpdateProjectInput) {
    const patch = parse(updateProjectInput, input)
    await getProject(id)
    if (patch.agentColumnId) {
      const column = await must(
        store.columns.get(patch.agentColumnId),
        'Columna',
        patch.agentColumnId,
      )
      if (column.projectId !== id)
        throw new ValidationError('La columna no pertenece a ese proyecto')
      if (column.kind === 'done') {
        throw new ValidationError('La columna del agente no puede ser de tipo «Hecho»')
      }
    }
    const project = await store.projects.update(id, patch)
    await log('project', id, patch.status === 'archived' ? 'archived' : 'updated', id, patch)
    return project
  }

  /**
   * Logo o portada del proyecto (ADR-0055, ADR-0056). Llega ya reducida desde la app. La anterior no se borra del
   * almacén: así «Deshacer» puede volver a ella (`restoreImage`).
   */
  async function setProjectImage(id: string, image: Blob, kind: ProjectImageKind = 'logo') {
    await getProject(id)
    if (!store.projectImages) throw new ValidationError('Este almacenamiento no guarda imágenes')
    if (!(PROJECT_IMAGE_TYPES as readonly string[]).includes(image.type)) {
      throw new ValidationError('La imagen debe ser JPG, PNG o WebP')
    }
    if (image.size > PROJECT_IMAGE_MAX_BYTES) throw new ValidationError('La imagen pesa demasiado')
    const path = await store.projectImages.upload(id, image)
    const patch = kind === 'cover' ? { coverPath: path } : { imagePath: path }
    const project = await store.projects.update(id, patch)
    await log('project', id, 'updated', id, patch)
    return project
  }

  /** Vuelve a una imagen que ya tuvo el proyecto (o a ninguna, con `null`): para «Deshacer» y «Quitar». */
  async function restoreProjectImage(
    id: string,
    path: string | null,
    kind: ProjectImageKind = 'logo',
  ) {
    await getProject(id)
    // Solo rutas de este proyecto: `…/<id>/<archivo>`.
    if (path !== null && !isImageOf(id, path)) {
      throw new ValidationError('Esa imagen no es de este proyecto')
    }
    const patch = kind === 'cover' ? { coverPath: path } : { imagePath: path }
    const project = await store.projects.update(id, patch)
    await log('project', id, 'updated', id, patch)
    return project
  }

  /** URL para pintar la imagen; `null` si el almacén no guarda imágenes. */
  async function projectImageUrl(imagePath: string) {
    return store.projectImages ? store.projectImages.url(imagePath) : null
  }

  async function moveProject(id: string, index: number) {
    await getProject(id)
    const siblings = (await store.projects.list({})).filter((p) => p.id !== id)
    return store.projects.update(id, { position: await place('projects', siblings, index) })
  }

  // ─── Columnas ──────────────────────────────────────────────────────────────

  async function listColumns(projectId: string) {
    return store.columns.list({ projectIds: [projectId] })
  }

  /** Columnas de varios proyectos en una consulta (por tandas si son muchos). */
  async function listColumnsOf(projectIds: string[]) {
    return inChunks(projectIds, (ids) => store.columns.list({ projectIds: ids }))
  }

  async function createColumn(input: CreateColumnInput) {
    const data = parse(createColumnInput, input)
    await getProject(data.projectId)
    const siblings = await listColumns(data.projectId)
    const column = await store.columns.insert({
      projectId: data.projectId,
      name: data.name,
      kind: data.kind,
      color: data.color ?? null,
      wipLimit: data.wipLimit ?? null,
      position: await place('columns', siblings, data.index),
    })
    await log('column', column.id, 'created', data.projectId, { name: column.name })
    return column
  }

  async function updateColumn(id: string, input: UpdateColumnInput) {
    const patch = parse(updateColumnInput, input)
    const before = await must(store.columns.get(id), 'Columna', id)
    if (patch.kind === 'done' && (await agentColumnOf(before.projectId)) === id) {
      throw new ValidationError('La columna del agente no puede ser de tipo «Hecho»')
    }
    const column = await store.columns.update(id, patch)
    // Cambiar la semántica de la columna cambia el estado "hecho" de sus tareas.
    if (patch.kind && (patch.kind === 'done') !== (before.kind === 'done')) {
      const tasks = await store.tasks.list({ columnIds: [id] })
      for (const t of tasks) {
        await store.tasks.update(t.id, { completedAt: patch.kind === 'done' ? nowIso() : null })
        await queueGithubState(t)
      }
    }
    await log('column', id, 'updated', column.projectId, patch)
    return column
  }

  async function moveColumn(id: string, index: number) {
    const column = await must(store.columns.get(id), 'Columna', id)
    const siblings = (await listColumns(column.projectId)).filter((c) => c.id !== id)
    return store.columns.update(id, { position: await place('columns', siblings, index) })
  }

  async function deleteColumn(id: string, opts: { moveTasksTo?: string } = {}) {
    const column = await must(store.columns.get(id), 'Columna', id)
    const columns = await listColumns(column.projectId)
    if (columns.length <= 1) throw new ValidationError('Un proyecto necesita al menos una columna')
    const tasks = await store.tasks.list({ columnIds: [id], includeArchived: true })
    if (tasks.length > 0) {
      if (!opts.moveTasksTo) {
        throw new ValidationError(
          `La columna tiene ${tasks.length} tareas: indica a qué columna moverlas`,
        )
      }
      for (const t of tasks) await moveTask(t.id, { columnId: opts.moveTasksTo })
    }
    // En Supabase lo hace la clave ajena (`on delete set null`); el store de memoria no la tiene.
    if ((await agentColumnOf(column.projectId)) === id) {
      await store.projects.update(column.projectId, { agentColumnId: null })
    }
    await store.columns.remove(id)
    await log('column', id, 'deleted', column.projectId, { name: column.name })
    // En su orden de la columna, incluidas las archivadas: así se puede deshacer devolviéndolas.
    return { movedTaskIds: tasks.map((t) => t.id) }
  }

  // ─── Tareas ────────────────────────────────────────────────────────────────

  async function getTask(id: string) {
    return must(store.tasks.get(id), 'Tarea', id)
  }

  /** Columnas indexadas por id, de un proyecto o de todos los no archivados. */
  async function columnIndex(projectId?: string) {
    const projectIds = projectId ? [projectId] : (await listProjects()).map((p) => p.id)
    return new Map((await listColumnsOf(projectIds)).map((c) => [c.id, c]))
  }

  const withColumn = (t: Task, cols: Map<string, BoardColumn>): TaskWithColumn => {
    const c = cols.get(t.columnId)
    return {
      ...t,
      column: {
        id: t.columnId,
        name: c?.name ?? '?',
        kind: c?.kind ?? 'todo',
        color: c?.color ?? null,
      },
    }
  }

  async function listTasks(query: TaskQuery = {}): Promise<TaskWithColumn[]> {
    const q = parse(taskQuery, query)
    const filters = {
      priority: q.priority,
      source: q.source,
      dueBefore: q.dueBefore,
      search: q.search,
      includeArchived: q.includeArchived,
      limit: q.limit,
    }
    // De un proyecto y sin filtrar por tipo de columna, el índice solo sirve para pintar: las dos lecturas van a la vez.
    if (q.projectId && !q.kinds) {
      const [cols, tasks] = await Promise.all([
        columnIndex(q.projectId),
        store.tasks.list({
          ...filters,
          projectId: q.projectId,
          columnIds: q.columnId ? [q.columnId] : undefined,
        }),
      ])
      return tasks.map((t) => withColumn(t, cols))
    }
    const cols = await columnIndex(q.projectId)
    let columnIds = q.columnId ? [q.columnId] : undefined
    if (q.kinds) {
      const byKind = [...cols.values()].filter((c) => q.kinds?.includes(c.kind)).map((c) => c.id)
      columnIds = columnIds ? columnIds.filter((id) => byKind.includes(id)) : byKind
    }
    // Sin proyecto concreto, limitamos a columnas de proyectos no archivados.
    if (!q.projectId && !columnIds) columnIds = [...cols.keys()]
    const tasks = await store.tasks.list({ ...filters, projectId: q.projectId, columnIds })
    return tasks.map((t) => withColumn(t, cols))
  }

  /**
   * Todo lo que pinta el tablero de un proyecto: columnas, tareas (con su columna) y el progreso de las subtareas.
   * Columnas y tareas van a la vez y la lista de columnas se reutiliza para las tareas (no se pide dos veces).
   */
  async function projectBoard(projectId: string) {
    const [columns, tasks] = await Promise.all([
      listColumns(projectId),
      store.tasks.list({ projectId }),
    ])
    const cols = new Map(columns.map((c) => [c.id, c]))
    const withCols = tasks.map((t) => withColumn(t, cols))
    return { columns, tasks: withCols, counts: await checklistCounts(tasks.map((t) => t.id)) }
  }

  /** La columna «Para el agente» del proyecto (ADR-0032), o `null`. Los FileStore antiguos no la traen. */
  async function agentColumnOf(projectId: string) {
    return (await store.projects.get(projectId))?.agentColumnId ?? null
  }

  /** La primera «Por hacer» que no sea la del agente (a esa solo se llega a propósito). */
  async function defaultColumn(projectId: string) {
    const [all, agent] = await Promise.all([listColumns(projectId), agentColumnOf(projectId)])
    return pickDefaultColumn(all, agent)
  }

  function pickDefaultColumn(all: BoardColumn[], agent: string | null) {
    const cols = all.filter((c) => c.id !== agent)
    const col =
      cols.find((c) => c.kind === 'todo') ??
      cols.find((c) => c.kind !== 'done') ??
      cols[0] ??
      all[0]
    if (!col) throw new ValidationError('El proyecto no tiene columnas')
    return col
  }

  type NewTask = z.output<typeof createTaskInput>
  type Board = { project: Project; columns: BoardColumn[] }

  /**
   * Columna de una tarea nueva: la pedida o la de por defecto. `boards` guarda proyecto y columnas por proyecto
   * para que un lote no los pida una vez por tarea.
   */
  async function columnForNewTask(data: NewTask, boards = new Map<string, Promise<Board>>()) {
    let board = boards.get(data.projectId)
    if (!board) {
      board = getProject(data.projectId).then(async (project) => ({
        project,
        columns: await listColumns(project.id),
      }))
      boards.set(data.projectId, board)
    }
    const { project, columns } = await board
    if (!data.columnId) return pickDefaultColumn(columns, project.agentColumnId ?? null)
    const column =
      columns.find((c) => c.id === data.columnId) ??
      (await must(store.columns.get(data.columnId), 'Columna', data.columnId))
    if (column.projectId !== data.projectId) {
      throw new ValidationError('La columna no pertenece a ese proyecto')
    }
    // Al agente va una issue que ya existe: una tarea nueva no tiene ninguna que etiquetar.
    if (project.agentColumnId === column.id) throw new ValidationError(AGENT_ONLY_GITHUB)
    return column
  }

  const newTaskRow = (data: NewTask, column: BoardColumn, position: string) => ({
    projectId: data.projectId,
    columnId: column.id,
    title: data.title,
    description: data.description ?? '',
    priority: data.priority ?? 'none',
    labels: data.labels ?? [],
    dueDate: data.dueDate ?? null,
    source: data.source ?? defaultSource,
    externalId: data.externalId ?? null,
    externalUrl: data.externalUrl ?? null,
    completedAt: column.kind === 'done' ? nowIso() : null,
    archivedAt: null,
    position,
  })

  const checklistRows = (taskId: string, titles: string[]) => {
    const keys = positionsFor(titles.length)
    return titles.map((title, i) => ({ taskId, title, done: false, position: keys[i] as string }))
  }

  async function createTask(input: CreateTaskInput) {
    const data = parse(createTaskInput, input)
    // Reenviar una creación ya aplicada (la cola sin conexión, ADR-0034) cuenta como hecha.
    if (data.id) {
      const existing = await store.tasks.get(data.id)
      if (existing) return existing
    }
    const column = await columnForNewTask(data)
    const siblings = await store.tasks.list({ columnIds: [column.id] })
    const task = await store.tasks.insert({
      ...newTaskRow(data, column, await place('tasks', siblings)),
      ...(data.id ? { id: data.id } : {}),
    })
    if (data.checklist?.length) {
      await store.checklist.insertMany(checklistRows(task.id, data.checklist))
    }
    await log('task', task.id, 'created', task.projectId, {
      title: task.title,
      column: column.name,
    })
    return task
  }

  /**
   * Crea hasta `MAX_BATCH_TASKS` tareas, cada una con su checklist, en el orden dado y al final de su columna.
   * Una tarea que no valida no frena a las demás: su resultado lleva el error. Pocas consultas: proyecto y columnas
   * una vez por proyecto, los hermanos una vez por columna, y un `insert` para tareas, otro para subtareas y otro
   * para la actividad.
   */
  async function createTasks(inputs: CreateTaskInput[]): Promise<CreateManyResult[]> {
    const list = parse(createTasksInput, inputs)
    const results: CreateManyResult[] = []
    type Ready = { index: number; data: NewTask; column: BoardColumn; position: string }
    const ready: Ready[] = []
    const boards = new Map<string, Promise<Board>>()
    for (const [index, input] of list.entries()) {
      try {
        const data = parse(createTaskInput, input)
        ready.push({ index, data, column: await columnForNewTask(data, boards), position: '' })
      } catch (err) {
        if (!(err instanceof ValidationError || err instanceof NotFoundError)) throw err
        results[index] = { ok: false, error: err.message }
      }
    }
    if (ready.length === 0) return results

    // Al final de cada columna, en el orden de la entrada (añadir al final nunca rebalancea).
    const byColumn = new Map<string, Ready[]>()
    for (const r of ready) byColumn.set(r.column.id, [...(byColumn.get(r.column.id) ?? []), r])
    for (const [columnId, rows] of byColumn) {
      const keys = positionsAfter(await store.tasks.list({ columnIds: [columnId] }), rows.length)
      rows.forEach((r, i) => {
        r.position = keys[i] as string
      })
    }
    const inserted = await store.tasks.insertMany(
      ready.map((r) => newTaskRow(r.data, r.column, r.position)),
    )
    // Columna y posición identifican cada tarea del lote, sin fiarse del orden que devuelva el store.
    const byKey = new Map(inserted.map((t) => [`${t.columnId}:${t.position}`, t]))
    const created = ready.map((r) => ({
      ...r,
      task: byKey.get(`${r.column.id}:${r.position}`) as Task,
    }))

    let items: ChecklistItem[] = []
    let checklistError: string | undefined
    const wanted = created.flatMap((c) => checklistRows(c.task.id, c.data.checklist ?? []))
    if (wanted.length > 0) {
      // Las tareas ya existen: si fallan las subtareas se dice en cada una, para no perder sus ids.
      try {
        items = await store.checklist.insertMany(wanted)
      } catch (err) {
        checklistError = `No se crearon las subtareas: ${err instanceof Error ? err.message : String(err)}`
      }
    }
    await store.activity.insertMany(
      created.map((c) =>
        activityRow('task', c.task.id, 'created', c.task.projectId, {
          title: c.task.title,
          column: c.column.name,
        }),
      ),
    )
    for (const c of created) {
      results[c.index] = {
        ok: true,
        task: c.task,
        checklist: items.filter((i) => i.taskId === c.task.id).sort(byPosition),
        ...(checklistError && c.data.checklist?.length ? { checklistError } : {}),
      }
    }
    return results
  }

  async function updateTask(id: string, input: UpdateTaskInput) {
    const patch = parse(updateTaskInput, input)
    const before = await getTask(id)
    const task = await store.tasks.update(id, patch)
    await log('task', id, 'updated', before.projectId, patch)
    return task
  }

  async function moveTask(id: string, input: MoveTaskInput) {
    const { columnId, index: wanted, after } = parse(moveTaskInput, input)
    // Tres lecturas independientes a la vez: con Supabase cada una es un viaje de red.
    const [task, to, columnTasks] = await Promise.all([
      getTask(id),
      must(store.columns.get(columnId), 'Columna', columnId),
      store.tasks.list({ columnIds: [columnId] }),
    ])
    const [from, agent] = await Promise.all([
      task.columnId === to.id ? to : store.columns.get(task.columnId),
      agentColumnOf(task.projectId),
    ])
    if (to.projectId !== task.projectId) {
      throw new ValidationError('No se puede mover una tarea a otro proyecto con moveTask')
    }
    const entersAgent = to.id === agent && task.columnId !== agent
    const leavesAgent = task.columnId === agent && to.id !== agent
    if (entersAgent && (task.source !== 'github' || !task.externalId)) {
      throw new ValidationError(AGENT_ONLY_GITHUB)
    }
    const siblings = columnTasks.filter((t) => t.id !== id)
    const index = after === undefined ? wanted : indexAfter(siblings, after)
    const entersDone = to.kind === 'done' && from?.kind !== 'done'
    const leavesDone = to.kind !== 'done' && from?.kind === 'done'
    const moved = await store.tasks.update(id, {
      columnId,
      position: await place('tasks', siblings, index),
      ...(entersDone ? { completedAt: nowIso() } : {}),
      ...(leavesDone ? { completedAt: null } : {}),
    })
    if (from?.id !== to.id) {
      const action = entersDone ? 'completed' : leavesDone ? 'reopened' : 'moved'
      await log('task', id, action, task.projectId, { from: from?.name, to: to.name })
    }
    if (entersDone || leavesDone) await queueGithubState(task)
    if (entersAgent || leavesAgent) await queueAgentLabel(task)
    return moved
  }

  async function completeTask(id: string) {
    const task = await getTask(id)
    const done = (await listColumns(task.projectId)).find((c) => c.kind === 'done')
    if (!done) throw new ValidationError('El proyecto no tiene ninguna columna de tipo "done"')
    return moveTask(id, { columnId: done.id, index: 0 })
  }

  async function reopenTask(id: string) {
    const task = await getTask(id)
    return moveTask(id, { columnId: (await defaultColumn(task.projectId)).id })
  }

  async function archiveTask(id: string) {
    const task = await getTask(id)
    const archived = await store.tasks.update(id, { archivedAt: nowIso() })
    await log('task', id, 'archived', task.projectId, { title: task.title })
    return archived
  }

  /** Deshace `archiveTask`: la tarea vuelve a su columna y posición. */
  async function restoreTask(id: string) {
    const task = await getTask(id)
    const restored = await store.tasks.update(id, { archivedAt: null })
    await log('task', id, 'restored', task.projectId, { title: task.title })
    return restored
  }

  /**
   * Archiva un proyecto y suelta su repo de GitHub (ADR-0065): un archivado no se sincroniza ni sale en Integraciones, y
   * si lo retuviera, el repo no se podría vincular a otro proyecto. La UI lee el repo antes para decirlo.
   */
  async function archiveProject(id: string) {
    const before = await getProject(id)
    const patch = {
      status: 'archived' as const,
      ...(before.githubRepo ? { githubRepo: null } : {}),
    }
    const project = await store.projects.update(id, patch)
    await log('project', id, 'archived', id, patch)
    return project
  }

  /**
   * Borra para siempre un proyecto archivado, con sus columnas, tareas y actividad; sus notas se quedan sin proyecto
   * (ADR-0065). Solo los archivados: archivar es el paso que se puede deshacer.
   */
  async function deleteProject(id: string) {
    const project = await getProject(id)
    if (project.status !== 'archived') {
      throw new ValidationError('Solo se puede eliminar un proyecto archivado')
    }
    await store.projects.remove(id)
    await log('project', id, 'deleted', null, { name: project.name })
  }

  /**
   * Borra para siempre una tarea archivada, con sus subtareas y su cola de GitHub; sus notas se quedan sin tarea y la
   * actividad se conserva (ADR-0067). Solo las archivadas: archivar es el paso que se puede deshacer. No toca la issue
   * de GitHub: si sigue abierta y el repo vinculado, la sincronización la vuelve a traer como tarea nueva.
   */
  async function deleteTask(id: string) {
    const task = await getTask(id)
    if (!task.archivedAt) throw new ValidationError('Solo se puede eliminar una tarea archivada')
    await store.tasks.remove(id)
    await log('task', id, 'deleted', task.projectId, { title: task.title })
  }

  // ─── GitHub (issues ↔ tareas; ADR-0031) ────────────────────────────────────

  /**
   * Si una tarea de GitHub entra en «hecho» o sale de ahí, su issue tiene que cerrarse o reabrirse: se
   * apunta en la cola de salida. Lo que hace la propia sincronización (actor `github`) no se apunta: ya
   * viene de GitHub, y así no hay ida y vuelta.
   */
  async function queueGithubState(task: Task) {
    if (actor === 'github' || task.source !== 'github' || !task.externalId) return
    await store.githubOutbox.enqueue(task.id, 'state')
  }

  /**
   * Entrar en la columna del agente pone la etiqueta `muninn:agent` en la issue (lo que lanza la Action) y
   * salir la quita (lo que la cancela). Lo que mueven la sincronización o el propio flujo del agente
   * (actores `github` y `agent`) no se apunta: la etiqueta ya está como debe (ADR-0032).
   */
  async function queueAgentLabel(task: Task) {
    if (actor === 'github' || actor === 'agent') return
    if (task.source !== 'github' || !task.externalId) return
    await store.githubOutbox.enqueue(task.id, 'agent')
  }

  /** Si la tarea tiene un cambio de ese tipo en la cola de salida, aún sin llegar a GitHub. */
  async function isSending(taskId: string, kind: OutboxKind) {
    const pending = await store.githubOutbox.pending({
      maxAttempts: GITHUB_MAX_ATTEMPTS,
      taskId,
      kind,
      limit: 1,
    })
    return pending.length > 0
  }

  /** El proyecto vinculado a un repo (`github_repo`, sin distinguir mayúsculas), si no está archivado. */
  async function projectForRepo(repo: string) {
    const [project] = await store.projects.list({
      githubRepo: repo,
      statuses: ['active', 'paused'],
    })
    return project ?? null
  }

  async function taskForIssue(repo: string, issueNumber: number) {
    const [task] = await store.tasks.list({
      source: 'github',
      externalId: githubExternalId(repo, issueNumber),
      includeArchived: true,
    })
    return task ?? null
  }

  /**
   * Crea o actualiza la tarea de una issue. Idempotente: aplicar dos veces la misma issue no cambia nada.
   * - Nueva y abierta → tarea en la columna por defecto, con título, descripción y etiquetas de la issue.
   *   Nueva y cerrada → no se importa (no traemos el historial).
   * - Ya existe → GitHub manda en el título y la descripción; columna, orden, prioridad, fecha,
   *   etiquetas, subtareas y notas son de Muninn.
   * - Cerrada ↔ hecha: cerrar la issue completa la tarea; reabrirla la saca de «hecho».
   * - Una tarea archivada en Muninn no se toca (archivar es «no la quiero ver»).
   */
  async function applyGithubIssue(repo: string, input: GithubIssue): Promise<GithubApplyResult> {
    const name = parse(githubRepo, repo)
    const issue = parse(githubIssue, input)
    if (issue.pull_request !== undefined) return { action: 'ignored', reason: 'pull-request' }
    const project = await projectForRepo(name)
    if (!project) return { action: 'ignored', reason: 'no-project' }
    const title = issue.title.trim().slice(0, 300) || `Issue #${issue.number}`
    const description = (issue.body ?? '').slice(0, 20000)
    const existing = await taskForIssue(name, issue.number)

    if (!existing) {
      if (issue.state === 'closed') return { action: 'ignored', reason: 'closed' }
      const task = await createTask({
        projectId: project.id,
        title,
        description,
        labels: issueLabels(issue),
        source: 'github',
        externalId: githubExternalId(name, issue.number),
        externalUrl: issue.html_url,
      })
      return { action: 'created', task }
    }
    if (existing.archivedAt) return { action: 'ignored', reason: 'archived' }

    let task = existing
    let changed = false
    if (task.title !== title || task.description !== description) {
      task = await updateTask(task.id, { title, description })
      changed = true
    }
    // Si hay un cambio de Muninn sin llegar a GitHub, el estado de la issue es viejo: manda Muninn.
    if (await isSending(task.id, 'state'))
      return { action: changed ? 'updated' : 'unchanged', task }
    const column = await store.columns.get(task.columnId)
    const done = column?.kind === 'done'
    if (issue.state === 'closed' && !done) {
      task = await completeTask(task.id)
      changed = true
    } else if (issue.state === 'open' && done) {
      task = await reopenTask(task.id)
      changed = true
    }
    return { action: changed ? 'updated' : 'unchanged', task }
  }

  /** La issue se borró o se transfirió a otro repo: su tarea se archiva (nunca se borra). */
  async function removeGithubIssue(repo: string, issueNumber: number) {
    const task = await taskForIssue(parse(githubRepo, repo), issueNumber)
    if (!task || task.archivedAt) return null
    return archiveTask(task.id)
  }

  /**
   * En qué estado debe estar en GitHub la issue de una tarea: cerrada si la tarea está en una columna
   * de tipo `done`, abierta si no. `null` si la tarea no viene de una issue.
   */
  async function githubStateOf(taskId: string) {
    const task = await getTask(taskId)
    const ref = issueRefOf(task)
    if (!ref) return null
    const column = await store.columns.get(task.columnId)
    const state: GithubIssueState = column?.kind === 'done' ? 'closed' : 'open'
    return { ...ref, state, archived: task.archivedAt !== null }
  }

  /** Proyectos con repo vinculado (los que recorre la sincronización). */
  async function linkedProjects() {
    return (await listProjects()).filter((p) => p.githubRepo)
  }

  /**
   * Repos que se pueden vincular a un proyecto: a los que llega el token de la sincronización, por nombre.
   * `null` si este store no puede preguntarlo (modo demo, fichero local): entonces el repo se escribe a mano.
   */
  async function listGithubRepos() {
    if (!store.githubRepos) return null
    return parse(githubRepoList, await store.githubRepos.list())
  }

  /**
   * Si la sincronización podrá crear y cerrar issues en `repo`. La lista de `repos()` trae todos los
   * públicos de la cuenta, también aquellos a los que el token no llega: se comprueba al elegir uno.
   * `null` si este store no puede preguntarlo.
   */
  async function canWriteGithubRepo(repo: string) {
    if (!store.githubRepos) return null
    return store.githubRepos.canWrite(parse(githubRepo, repo))
  }

  /** Tareas de GitHub de un proyecto que siguen abiertas en Muninn (para reconciliar). */
  async function openGithubTasks(projectId: string) {
    const tasks = await listTasks({ projectId, source: 'github' })
    return tasks.filter((t) => t.column.kind !== 'done' && t.externalId)
  }

  // ─── Columna «Para el agente» (ADR-0032) ──────────────────────────────────

  /**
   * Si la issue de una tarea debe llevar la etiqueta del agente: sí mientras la tarea está (sin archivar) en
   * la columna del agente. `null` si la tarea no viene de una issue.
   */
  async function githubAgentStateOf(taskId: string) {
    const task = await getTask(taskId)
    const ref = issueRefOf(task)
    if (!ref) return null
    const agent = await agentColumnOf(task.projectId)
    return { ...ref, labeled: !task.archivedAt && agent !== null && task.columnId === agent }
  }

  /**
   * Un PR del agente (rama `agent/issue-<n>`) cambia su tarea. Idempotente, como `applyIssue`:
   * - abierto (y no en borrador) → a la primera columna «Revisión»;
   * - fusionado → «Hecho», lo que apunta cerrar la issue (fusionar en `develop` no la cierra solo);
   * - cerrado sin fusionar → vuelve a «Por hacer», para reintentarlo moviéndola otra vez al agente.
   * Cada paso queda en la actividad con el enlace al PR. Pensado para un `createMuninn` con actor `agent`.
   */
  async function applyGithubPullRequest(
    repo: string,
    action: string,
    input: GithubPullRequest,
  ): Promise<GithubPullResult> {
    const name = parse(githubRepo, repo)
    const pr = parse(githubPullRequest, input)
    const issueNumber = agentIssueNumber(pr)
    if (issueNumber === null) return { action: 'ignored', reason: 'not-agent' }
    const task = await taskForIssue(name, issueNumber)
    if (!task) return { action: 'ignored', reason: 'no-task' }
    if (task.archivedAt) return { action: 'ignored', reason: 'archived' }
    const column = await store.columns.get(task.columnId)
    const done = column?.kind === 'done'
    const ref = { number: pr.number, url: pr.html_url }

    if (action === 'closed') {
      if (done) return { action: 'unchanged', task }
      if (pr.merged) {
        const completed = await completeTask(task.id)
        await log('task', task.id, 'agent_pr_merged', task.projectId, ref)
        return { action: 'completed', task: completed }
      }
      const back = await moveTask(task.id, { columnId: (await defaultColumn(task.projectId)).id })
      await log('task', task.id, 'agent_pr_closed', task.projectId, ref)
      return { action: 'returned', task: back }
    }
    if (!['opened', 'reopened', 'ready_for_review'].includes(action)) {
      return { action: 'unchanged', task }
    }
    if (pr.state !== 'open' || pr.draft || done || column?.kind === 'review') {
      return { action: 'unchanged', task }
    }
    const review = (await listColumns(task.projectId)).find((c) => c.kind === 'review')
    const moved = review ? await moveTask(task.id, { columnId: review.id, index: 0 }) : task
    await log('task', task.id, 'agent_pr_opened', task.projectId, ref)
    return { action: 'review', task: moved }
  }

  /**
   * Se quitó la etiqueta del agente de la issue sin que hubiera PR: el agente terminó sin conseguirlo (el
   * workflow la quita al acabar) o alguien la quitó a mano. La tarea sale de la columna del agente y vuelve a
   * «Por hacer». Si Muninn tiene pendiente poner la etiqueta, el aviso es viejo: manda Muninn.
   */
  async function githubAgentStopped(repo: string, issueNumber: number) {
    const task = await taskForIssue(parse(githubRepo, repo), issueNumber)
    if (!task || task.archivedAt) return null
    if ((await agentColumnOf(task.projectId)) !== task.columnId) return null
    if (await isSending(task.id, 'agent')) return null
    const moved = await moveTask(task.id, { columnId: (await defaultColumn(task.projectId)).id })
    await log('task', task.id, 'agent_stopped', task.projectId, {})
    return moved
  }

  /**
   * Lanza la sincronización ahora (la Edge Function, con la sesión del usuario): `outbox` tras un cambio
   * en la app, para que no espere al cron; `all` para «Sincronizar ahora». `null` si este store no puede.
   */
  async function syncGithubNow(scope: GithubSyncScope = 'all') {
    if (!store.githubRepos) return null
    return store.githubRepos.sync(parse(githubSyncScope, scope))
  }

  // ─── Checklist ─────────────────────────────────────────────────────────────

  async function listChecklist(taskId: string) {
    return store.checklist.list({ taskIds: [taskId] })
  }

  /** `index` (por defecto, al final) y `done` permiten recrear un elemento borrado (deshacer). */
  async function addChecklistItem(
    taskId: string,
    title: string,
    opts: { done?: boolean; index?: number; id?: string } = {},
  ) {
    // Id del cliente (ADR-0034): si ya existe, la creación cuenta como hecha.
    if (opts.id) {
      const existing = await store.checklist.get(opts.id)
      if (existing) return existing
    }
    await getTask(taskId)
    const clean = title.trim()
    if (!clean) throw new ValidationError('El elemento necesita título')
    const siblings = await listChecklist(taskId)
    return store.checklist.insert({
      taskId,
      title: clean,
      done: opts.done ?? false,
      position: await place('checklist', siblings, opts.index),
      ...(opts.id ? { id: opts.id } : {}),
    })
  }

  /** Hechos y total de subtareas por tarea (las tarjetas del tablero muestran «3/5»). */
  async function checklistCounts(taskIds: string[]) {
    const counts: Record<string, { done: number; total: number }> = {}
    // Por tandas: con muchos ids, la URL de la consulta de PostgREST se pasaría de largo.
    for (const item of await inChunks(taskIds, (ids) => store.checklist.list({ taskIds: ids }))) {
      const c = counts[item.taskId] ?? { done: 0, total: 0 }
      c.total += 1
      if (item.done) c.done += 1
      counts[item.taskId] = c
    }
    return counts
  }

  async function updateChecklistItem(
    id: string,
    patch: Partial<Pick<ChecklistItem, 'title' | 'done'>>,
  ) {
    await must(store.checklist.get(id), 'Elemento de checklist', id)
    return store.checklist.update(id, patch)
  }

  /** Mueve una subtarea dentro de su tarea. `index` cuenta las demás subtareas (0 = la primera). */
  async function moveChecklistItem(id: string, index: number) {
    const item = await must(store.checklist.get(id), 'Elemento de checklist', id)
    const siblings = (await listChecklist(item.taskId)).filter((i) => i.id !== id)
    return store.checklist.update(id, { position: await place('checklist', siblings, index) })
  }

  async function deleteChecklistItem(id: string) {
    await store.checklist.remove(id)
  }

  // ─── Notas ─────────────────────────────────────────────────────────────────
  // Árbol de páginas con un espacio por proyecto (ADR-0083): una hija está siempre en el espacio de su madre.

  async function listNotes(query: NoteQuery = {}) {
    return store.notes.list(parse(noteQuery, query))
  }

  async function getNote(id: string) {
    return must(store.notes.get(id), 'Nota', id)
  }

  /** Las hermanas de un nivel, por posición (sin `exceptId`, la que se mueve). */
  async function noteSiblings(
    projectId: string | null,
    parentId: string | null,
    exceptId?: string,
  ) {
    const rows = await store.notes.list({ projectId, parentId })
    return exceptId ? rows.filter((n) => n.id !== exceptId) : rows
  }

  /**
   * Las descendientes de una nota, de arriba abajo (madres antes que hijas), archivadas incluidas. Lee el espacio
   * entero una vez y recorre en memoria: un espacio tiene decenas o cientos de notas, no miles.
   */
  async function noteDescendants(note: Note): Promise<Note[]> {
    const all = await store.notes.list({ projectId: note.projectId, includeArchived: true })
    const byParent = new Map<string, Note[]>()
    for (const n of all) {
      if (!n.parentId) continue
      const list = byParent.get(n.parentId) ?? []
      list.push(n)
      byParent.set(n.parentId, list)
    }
    const out: Note[] = []
    const queue = [...(byParent.get(note.id) ?? [])]
    while (queue.length > 0) {
      const n = queue.shift() as Note
      out.push(n)
      queue.push(...(byParent.get(n.id) ?? []))
    }
    return out
  }

  /** La madre de destino: existe, no está archivada y no es la propia nota ni una de sus descendientes. */
  async function noteParent(parentId: string, movingId?: string) {
    const parent = await getNote(parentId)
    if (parent.archivedAt) throw new ValidationError('No se puede colgar de una nota archivada')
    if (movingId) {
      let cursor: Note | null = parent
      while (cursor) {
        if (cursor.id === movingId) {
          throw new ValidationError('Una nota no puede colgar de sí misma ni de una de sus hijas')
        }
        cursor = cursor.parentId ? await store.notes.get(cursor.parentId) : null
      }
    }
    return parent
  }

  /** Lleva al espacio nuevo las descendientes de una nota que ya se ha movido (de arriba abajo, para el trigger). */
  async function moveDescendants(descendants: Note[], projectId: string | null) {
    if (descendants.length === 0) return
    await store.notes.updateMany(
      descendants.map((d) => d.id),
      { projectId },
    )
  }

  /** Una nota ligada a una tarea no sale del proyecto de su tarea: si hay alguna en el subárbol, no se mueve nada. */
  function assertNoTaskNotes(notes: Note[]) {
    const tied = notes.find((n) => n.taskId)
    if (tied) {
      throw new ValidationError(
        `«${tied.title || 'Sin título'}» está ligada a una tarea y no puede salir de su proyecto`,
      )
    }
  }

  async function createNote(input: CreateNoteInput) {
    const data = parse(createNoteInput, input)
    let projectId = data.projectId ?? null
    const parentId = data.parentId ?? null
    if (parentId) {
      const parent = await noteParent(parentId)
      if (data.projectId !== undefined && data.projectId !== parent.projectId) {
        throw new ValidationError('Una hija va en el espacio de su madre')
      }
      projectId = parent.projectId
    }
    if (data.taskId) {
      // Una nota de tarea es del proyecto de esa tarea: si dicen otro, algo va mal.
      const task = await getTask(data.taskId)
      if ((data.projectId || parentId) && projectId !== task.projectId) {
        throw new ValidationError('La tarea no pertenece a ese proyecto')
      }
      projectId = task.projectId
    } else if (projectId && !parentId) {
      await getProject(projectId)
    }
    const siblings = await noteSiblings(projectId, parentId)
    const note = await store.notes.insert({
      title: data.title ?? '',
      content: data.content ?? '',
      projectId,
      taskId: data.taskId ?? null,
      parentId,
      position: await place('notes', siblings, data.index),
      kind: data.kind ?? 'page',
      pinned: data.pinned ?? false,
      archivedAt: null,
    })
    await log('note', note.id, 'created', note.projectId, { title: note.title })
    return note
  }

  /**
   * Los cambios de título o de texto llegan con el autoguardado del editor (cada pocos segundos): si
   * el último evento de la nota ya era una edición del mismo actor hace poco, no se anota otro y el
   * registro no se llena de «editó la nota».
   */
  const NOTE_EDIT_WINDOW_MS = 10 * 60_000

  async function updateNote(id: string, input: UpdateNoteInput): Promise<Note> {
    const patch = parse(updateNoteInput, input)
    const before = await getNote(id)
    if (patch.taskId) {
      const task = await getTask(patch.taskId)
      if (patch.projectId && patch.projectId !== task.projectId) {
        throw new ValidationError('La tarea no pertenece a ese proyecto')
      }
      patch.projectId = task.projectId
    } else if (patch.projectId !== undefined && patch.projectId !== before.projectId) {
      // Otro proyecto (o ninguno): la tarea anterior ya no encaja.
      if (patch.projectId) await getProject(patch.projectId)
      if (patch.taskId === undefined) patch.taskId = null
    }
    const fields = (['title', 'content', 'projectId', 'taskId', 'kind', 'pinned'] as const).filter(
      (k) => patch[k] !== undefined && patch[k] !== before[k],
    )
    if (fields.length === 0) return before

    // Otro espacio: sale de su madre (a la raíz del nuevo, al final) y se lleva sus hijas.
    let descendants: Note[] = []
    let tree: { parentId: null; position: string } | undefined
    if (fields.includes('projectId')) {
      descendants = await noteDescendants(before)
      assertNoTaskNotes(descendants)
      const space = patch.projectId ?? null
      tree = { parentId: null, position: await place('notes', await noteSiblings(space, null)) }
    }
    const note = await store.notes.update(id, { ...patch, ...tree })
    await moveDescendants(descendants, note.projectId)
    // Los comentarios siguen a su texto, cambie quien cambie la nota (ADR-0079).
    if (fields.includes('content')) await reanchorNote(id, before.content, note.content)

    if (fields.length === 1 && fields[0] === 'pinned') {
      await log('note', id, note.pinned ? 'pinned' : 'unpinned', note.projectId, {
        title: note.title,
      })
      return note
    }
    if (fields.every((f) => f === 'title' || f === 'content')) {
      const [last] = await store.activity.list({ entityId: id, limit: 1 })
      const recent =
        last?.action === 'updated' &&
        last.actor === actor &&
        clock().getTime() - Date.parse(last.createdAt) < NOTE_EDIT_WINDOW_MS
      if (recent) return note
    }
    await log('note', id, 'updated', note.projectId, { title: note.title, fields })
    return note
  }

  /**
   * Mueve una nota en el árbol: a otra madre, a la raíz de un espacio o a otro sitio entre sus hermanas, con todo su
   * subárbol. Para deshacerlo se vuelve a mover a donde estaba (`parentId`, `projectId` e índice de antes).
   */
  async function moveNote(id: string, input: MoveNoteInput): Promise<Note> {
    const target = parse(moveNoteInput, input)
    const note = await getNote(id)
    let parentId = target.parentId === undefined ? note.parentId : target.parentId
    let projectId = note.projectId
    if (parentId) {
      const parent = await noteParent(parentId, id)
      if (target.projectId !== undefined && target.projectId !== parent.projectId) {
        throw new ValidationError('Una hija va en el espacio de su madre')
      }
      projectId = parent.projectId
    } else {
      parentId = null
      if (target.projectId !== undefined) projectId = target.projectId
      if (projectId && projectId !== note.projectId) await getProject(projectId)
    }

    const otherSpace = projectId !== note.projectId
    let descendants: Note[] = []
    if (otherSpace) {
      descendants = await noteDescendants(note)
      assertNoTaskNotes([note, ...descendants])
    }
    const siblings = await noteSiblings(projectId, parentId, id)
    const moved = await store.notes.update(id, {
      parentId,
      projectId,
      position: await place('notes', siblings, target.index),
    })
    await moveDescendants(descendants, projectId)
    if (otherSpace || parentId !== note.parentId) {
      await log('note', id, 'moved', moved.projectId, {
        title: moved.title,
        from: { parentId: note.parentId, projectId: note.projectId },
        to: { parentId, projectId },
      })
    }
    return moved
  }

  /** La ruta de una nota desde la raíz de su espacio (sin ella misma), para las migas. */
  async function noteAncestors(id: string): Promise<Note[]> {
    const out: Note[] = []
    let cursor = await getNote(id)
    while (cursor.parentId) {
      const parent = await store.notes.get(cursor.parentId)
      if (!parent || out.some((n) => n.id === parent.id)) break
      out.unshift(parent)
      cursor = parent
    }
    return out
  }

  /**
   * Archiva la nota y las descendientes que no lo estaban, con la misma fecha: así `restoreNote` sabe cuáles volver
   * a traer con un solo «Deshacer».
   */
  async function archiveNote(id: string) {
    const note = await getNote(id)
    const at = nowIso()
    const descendants = (await noteDescendants(note)).filter((d) => !d.archivedAt)
    await log('note', id, 'archived', note.projectId, {
      title: note.title,
      ...(descendants.length > 0 ? { descendants: descendants.length } : {}),
    })
    const archived = await store.notes.update(id, { archivedAt: at })
    if (descendants.length > 0) {
      await store.notes.updateMany(
        descendants.map((d) => d.id),
        { archivedAt: at },
      )
    }
    return archived
  }

  /**
   * Deshace `archiveNote`: vuelve con las descendientes que se archivaron con ella. Si su madre sigue archivada, la
   * nota vuelve a la raíz de su espacio (al final).
   */
  async function restoreNote(id: string) {
    const note = await getNote(id)
    const descendants = note.archivedAt
      ? (await noteDescendants(note)).filter((d) => d.archivedAt === note.archivedAt)
      : []
    let tree: { parentId: null; position: string } | undefined
    if (note.parentId) {
      const parent = await store.notes.get(note.parentId)
      if (!parent || parent.archivedAt) {
        tree = {
          parentId: null,
          position: await place('notes', await noteSiblings(note.projectId, null)),
        }
      }
    }
    const restored = await store.notes.update(id, { archivedAt: null, ...tree })
    if (descendants.length > 0) {
      await store.notes.updateMany(
        descendants.map((d) => d.id),
        { archivedAt: null },
      )
    }
    await log('note', id, 'restored', note.projectId, { title: note.title })
    return restored
  }

  // ─── Informes (UI de inicio, MCP, Jarvis) ──────────────────────────────────

  async function projectStatus(projectId: string): Promise<ProjectStatusReport> {
    // Cuatro lecturas independientes a la vez: con Supabase cada una es un viaje de red.
    const [project, columns, rawTasks, recentActivity] = await Promise.all([
      getProject(projectId),
      listColumns(projectId),
      store.tasks.list({ projectId }),
      store.activity.list({ projectId, limit: 15 }),
    ])
    const cols = new Map(columns.map((c) => [c.id, c]))
    const tasks = rawTasks.map((t) => withColumn(t, cols))
    const t0 = today()
    const in7 = addDays(t0, 7)
    const weekAgo = new Date(clock().getTime() - 7 * 86_400_000).toISOString()
    const open = tasks.filter((t) => t.column.kind !== 'done')

    return {
      project,
      columns: columns.map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        wipLimit: c.wipLimit,
        count: tasks.filter((t) => t.columnId === c.id).length,
      })),
      counts: {
        open: open.length,
        done: tasks.length - open.length,
        overdue: open.filter((t) => t.dueDate && t.dueDate < t0).length,
        dueToday: open.filter((t) => t.dueDate === t0).length,
        dueThisWeek: open.filter((t) => t.dueDate && t.dueDate >= t0 && t.dueDate <= in7).length,
        completedLast7Days: tasks.filter((t) => t.completedAt && t.completedAt >= weekAgo).length,
      },
      inProgress: open.filter((t) => OPEN_ACTIVE_KINDS.includes(t.column.kind)),
      overdue: open
        .filter((t) => t.dueDate && t.dueDate < t0)
        .sort(byDue)
        .slice(0, 20),
      upcoming: open
        .filter((t) => t.dueDate && t.dueDate >= t0 && t.dueDate <= in7)
        .sort(byDue)
        .slice(0, 20),
      recentActivity,
    }
  }

  async function overview(): Promise<OverviewReport> {
    const projects = await store.projects.list({ statuses: ['active'] })
    const t0 = today()
    const in7 = addDays(t0, 7)
    const byDay = new Map(Array.from({ length: 7 }, (_, i) => [addDays(t0, i - 6), 0]))
    const report: OverviewReport = {
      today: t0,
      projects: [],
      overdue: [],
      dueToday: [],
      upcoming: [],
      inProgress: [],
      completedToday: 0,
      completedTodayTasks: [],
      completedByDay: [],
    }
    // Columnas y tareas de todos los proyectos en dos consultas (no dos por proyecto); se reparten en memoria.
    const ids = projects.map((p) => p.id)
    const [allColumns, allTasks, lastActivity] = await Promise.all([
      listColumnsOf(ids),
      // Con archivadas: archivar una tarea hecha no debe quitarla de «Hechas hoy» ni de la gráfica.
      inChunks(ids, (chunk) => store.tasks.list({ projectIds: chunk, includeArchived: true })),
      // El último evento de cada proyecto, todos en una sola lectura.
      ids.length > 0 ? store.activity.latestByProject(ids) : [],
    ])
    const lastActivityOf = new Map(lastActivity.map((a) => [a.projectId, a.createdAt]))
    const cols = new Map(allColumns.map((c) => [c.id, c]))
    const columnPosition = new Map(allColumns.map((c) => [c.id, c.position]))
    // Orden del tablero: columna y luego posición. Claves de fractional-indexing: orden binario, nunca `localeCompare`.
    const byBoard = (a: TaskWithColumn, b: TaskWithColumn) =>
      byKey(columnPosition.get(a.columnId) ?? '', columnPosition.get(b.columnId) ?? '') ||
      byKey(a.position, b.position)
    const tasksByProject = new Map<string, Task[]>()
    for (const t of allTasks) {
      const list = tasksByProject.get(t.projectId)
      if (list) list.push(t)
      else tasksByProject.set(t.projectId, [t])
    }
    for (const p of projects) {
      const every = (tasksByProject.get(p.id) ?? []).map((t) => ({
        ...withColumn(t, cols),
        projectName: p.name,
      }))
      const tasks = every.filter((t) => !t.archivedAt)
      for (const t of every) {
        if (!t.completedAt) continue
        const day = dateFmt.format(new Date(t.completedAt))
        if (byDay.has(day)) byDay.set(day, (byDay.get(day) ?? 0) + 1)
        if (day === t0) report.completedTodayTasks.push(t)
      }
      const open = tasks.filter((t) => t.column.kind !== 'done')
      const overdue = open.filter((t) => t.dueDate && t.dueDate < t0)
      const active = open.filter((t) => OPEN_ACTIVE_KINDS.includes(t.column.kind))
      const count = (kind: ColumnKind) => open.filter((t) => t.column.kind === kind).length
      report.projects.push({
        id: p.id,
        name: p.name,
        color: p.color,
        description: p.description,
        imagePath: p.imagePath ?? null,
        coverPath: p.coverPath ?? null,
        githubRepo: p.githubRepo,
        open: open.length,
        inProgress: active.length,
        overdue: overdue.length,
        done: tasks.length - open.length,
        byKind: {
          backlog: count('backlog'),
          todo: count('todo'),
          in_progress: count('in_progress'),
          review: count('review'),
        },
        agent: p.agentColumnId ? open.filter((t) => t.columnId === p.agentColumnId).length : 0,
        lastActivityAt: lastActivityOf.get(p.id) ?? p.updatedAt,
        next: [
          ...open.filter((t) => t.dueDate).sort(byDue),
          ...open.filter((t) => !t.dueDate).sort(byBoard),
        ].slice(0, 2),
      })
      report.overdue.push(...overdue)
      report.dueToday.push(...open.filter((t) => t.dueDate === t0))
      report.upcoming.push(...open.filter((t) => t.dueDate && t.dueDate > t0 && t.dueDate <= in7))
      report.inProgress.push(...active)
    }
    report.overdue.sort(byDue)
    report.upcoming.sort(byDue)
    report.completedTodayTasks.sort((a, b) =>
      (b.completedAt ?? '').localeCompare(a.completedAt ?? ''),
    )
    report.completedToday = report.completedTodayTasks.length
    report.completedByDay = [...byDay].map(([date, count]) => ({ date, count }))
    return report
  }

  async function recentActivity(
    opts: {
      projectId?: string
      entityId?: string
      /** Solo estas acciones; la pantalla GitHub pide las del agente (`AGENT_ACTIONS`). */
      actions?: string[]
      since?: string
      limit?: number
    } = {},
  ) {
    return store.activity.list(opts)
  }

  /** Ajustes del usuario; sin fila guardada, los valores por defecto (no escribe nada). */
  async function getSettings(): Promise<UserSettings> {
    return (await store.settings.get()) ?? { ...DEFAULT_SETTINGS, updatedAt: nowIso() }
  }

  /** Las preferencias se fusionan por clave; `null` en una clave la borra. */
  async function updateSettings(input: UpdateSettingsInput): Promise<UserSettings> {
    const data = parse(updateSettingsInput, input)
    let preferences: Record<string, unknown> | undefined
    if (data.preferences) {
      const current = await getSettings()
      preferences = { ...current.preferences }
      for (const [k, v] of Object.entries(data.preferences)) {
        if (v === null) delete preferences[k]
        else preferences[k] = v
      }
    }
    return store.settings.upsert({ enabledModules: data.enabledModules, preferences })
  }

  const api = {
    today,
    projects: {
      list: listProjects,
      get: getProject,
      create: createProject,
      update: updateProject,
      move: moveProject,
      archive: archiveProject,
      /** Borrado definitivo, solo de archivados (ADR-0065). El MCP no lo expone. */
      delete: deleteProject,
      /** Si este almacenamiento guarda imágenes de proyecto (la UI esconde el selector si no). */
      imagesEnabled: Boolean(store.projectImages),
      setImage: setProjectImage,
      restoreImage: restoreProjectImage,
      imageUrl: projectImageUrl,
      status: projectStatus,
      board: projectBoard,
    },
    columns: {
      list: listColumns,
      listMany: listColumnsOf,
      create: createColumn,
      update: updateColumn,
      move: moveColumn,
      delete: deleteColumn,
    },
    tasks: {
      list: listTasks,
      get: getTask,
      create: createTask,
      createMany: createTasks,
      update: updateTask,
      move: moveTask,
      complete: completeTask,
      reopen: reopenTask,
      archive: archiveTask,
      restore: restoreTask,
      /** Borrado definitivo, solo de archivadas (ADR-0067). El MCP no lo expone. */
      delete: deleteTask,
    },
    checklist: {
      list: listChecklist,
      counts: checklistCounts,
      add: addChecklistItem,
      update: updateChecklistItem,
      move: moveChecklistItem,
      delete: deleteChecklistItem,
    },
    notes: {
      list: listNotes,
      get: getNote,
      create: createNote,
      update: updateNote,
      move: moveNote,
      ancestors: noteAncestors,
      archive: archiveNote,
      restore: restoreNote,
    },
    /** Comentarios de las notas (ADR-0079). Sin borrado definitivo. */
    comments,
    settings: {
      get: getSettings,
      update: updateSettings,
      /** El idioma de la cuenta para lo que sale del servidor (ADR-0077, fase 5): `en` o `es`. */
      locale: userLocale,
    },
    github: {
      applyIssue: applyGithubIssue,
      removeIssue: removeGithubIssue,
      stateOf: githubStateOf,
      linkedProjects,
      repos: listGithubRepos,
      canWrite: canWriteGithubRepo,
      openTasks: openGithubTasks,
      applyPullRequest: applyGithubPullRequest,
      agentStopped: githubAgentStopped,
      agentStateOf: githubAgentStateOf,
      syncNow: syncGithubNow,
      outbox: {
        pending: (limit?: number, kind?: OutboxKind) =>
          store.githubOutbox.pending({ maxAttempts: GITHUB_MAX_ATTEMPTS, limit, kind }),
        settle: (entries: OutboxEntry[], error?: string) =>
          store.githubOutbox.settle(entries, error),
      },
    },
    finance,
    fx,
    invest,
    news,
    push,
    account,
    overview,
    recentActivity,
  }
  origins.set(api, { store, options })
  return api
}

/** De qué store y con qué opciones se creó cada core (para `withActor`). */
const origins = new WeakMap<object, { store: Store; options: MuninnOptions }>()

/**
 * El mismo core (mismo store, zona y reloj) con otro actor: el asistente de la app escribe como `assistant` y anota su
 * contexto en la actividad (ADR-0041). Va fuera de `createMuninn` para que su tipo no se refiera a sí mismo.
 */
export function withActor(
  app: Muninn,
  actor: ActorKind,
  extra: Pick<MuninnOptions, 'activityContext'> = {},
): Muninn {
  const origin = origins.get(app)
  if (!origin) throw new Error('withActor: este core no se creó con createMuninn')
  return createMuninn(origin.store, { ...origin.options, ...extra, actor })
}

/**
 * Un core con algunos apartados cambiados (la cola sin conexión envuelve `tasks`, `checklist` y `notes`, ADR-0034) que
 * sigue sirviendo para `withActor`. Sin esto, el objeto nuevo no es «un core creado con createMuninn» y el asistente
 * y el informe de la mañana fallaban.
 */
export function extendMuninn(base: Muninn, overrides: Partial<Muninn>): Muninn {
  const extended = { ...base, ...overrides } as Muninn
  const origin = origins.get(base)
  if (origin) origins.set(extended, origin)
  return extended
}
