import type {
  AccountKind,
  AccountSession,
  Activity,
  AssuranceLevel,
  BoardColumn,
  CategoryKind,
  ChecklistItem,
  CommentStatus,
  FinanceAccount,
  FinanceCategory,
  FinanceGroup,
  FxRate,
  GithubRepoSummary,
  GithubSyncScope,
  InvestInstrument,
  InvestPrice,
  InvestTrade,
  MfaEnrollment,
  MfaFactor,
  NewsDigest,
  NewsItem,
  NewsSource,
  Note,
  NoteComment,
  OAuthAppGrant,
  OutboxKind,
  Project,
  ProjectStatus,
  PushDevice,
  RecoveryCodesStatus,
  SignOutScope,
  Subscription,
  Task,
  TaskPriority,
  TaskSource,
  TradeKind,
  Transaction,
  TransactionKind,
  UserSettings,
} from './schemas'

/**
 * Capa de persistencia. La app, el MCP y los agentes nunca hablan con Supabase directamente:
 * pasan por el servicio (`createMuninn`), que usa un Store. Cambiar de backend (Supabase cloud,
 * Supabase self-hosted, fichero local…) es escribir otro Store.
 *
 * Un Store está ligado a un único usuario: las implementaciones multiusuario fijan el owner.
 */
export interface Store {
  projects: Collection<Project, ProjectStoreQuery>
  columns: Collection<BoardColumn, ColumnStoreQuery>
  tasks: Collection<Task, TaskStoreQuery>
  checklist: Collection<ChecklistItem, { taskIds: string[] }>
  notes: NoteStore
  /** Comentarios de las notas (ADR-0079). */
  noteComments: Collection<NoteComment, NoteCommentStoreQuery>
  activity: ActivityLog
  settings: SettingsStore
  githubOutbox: GithubOutbox
  /** Finanzas (ADR-0037). */
  financeAccounts: Collection<FinanceAccount, AccountStoreQuery>
  financeCategories: Collection<FinanceCategory, CategoryStoreQuery>
  /** Grupos del plan (ADR-0091). */
  financeGroups: Collection<FinanceGroup, { includeArchived?: boolean }>
  transactions: Collection<Transaction, TransactionStoreQuery>
  /** Por próximo cobro, el más cercano primero (ADR-0038). */
  financeSubscriptions: Collection<Subscription, { includeArchived?: boolean }>
  /**
   * Neto de los movimientos no archivados por cuenta (ingresos − gastos ± traspasos), en céntimos. Las cuentas sin
   * movimientos no salen. En Supabase lo suma la vista `finance_account_totals`.
   */
  accountTotals(): Promise<{ accountId: string; net: number }[]>
  /**
   * Tipos de cambio del BCE (ADR-0085). Es la única tabla **compartida** (sin dueño): el core solo la lee; la escribe la
   * Edge Function `fx`. El store de memoria (demo, tests) y el de fichero llevan unos tipos fijos.
   */
  fxRates: FxRateStore
  /** Inversiones (ADR-0086): instrumentos, operaciones y precios de cierre, del usuario. */
  investInstruments: Collection<InvestInstrument, InstrumentStoreQuery>
  investTrades: Collection<InvestTrade, TradeStoreQuery>
  investPrices: InvestPriceStore
  /** Noticias (ADR-0042). */
  newsSources: Collection<NewsSource, { includeArchived?: boolean }>
  newsItems: NewsItemStore
  newsDigests: NewsDigestStore
  /**
   * Pide la descarga de las fuentes ahora. Solo lo sabe hacer el store de Supabase (se lo pide a la Edge Function `news`,
   * que es quien puede leer los feeds sin CORS); sin él, la app lo dice.
   */
  newsFeeds?: { fetchNow(): Promise<NewsFetchSummary> }
  /** Avisos push (ADR-0040): los dispositivos suscritos y lo que ya se avisó. */
  pushDevices: PushDeviceStore
  pushLog: PushLogStore
  /**
   * Manda un aviso de prueba a los dispositivos del usuario. Solo lo sabe hacer el store de Supabase (se lo pide a la
   * Edge Function `push`, que es quien tiene la clave privada VAPID); sin él, la app no ofrece el botón.
   */
  pushDelivery?: { test(): Promise<PushSendSummary> }
  /**
   * Repos a los que llega el token de la sincronización. Solo lo sabe el store de Supabase (se lo pregunta
   * a la Edge Function `github`, que es quien tiene el token); sin él, la UI pide el repo a mano.
   */
  /**
   * Imágenes de proyecto (ADR-0055). Supabase las guarda en Storage y la memoria las tiene mientras dura la sesión; un
   * store sin ellas (el fichero local del MCP) no las ofrece y la UI no enseña el selector.
   */
  projectImages?: {
    /** Guarda la imagen y devuelve su ruta, que empieza por `<projectId>/` (en Supabase, tras la carpeta del dueño). */
    upload(projectId: string, image: Blob): Promise<string>
    /** URL para pintarla. En Supabase es firmada y caduca: no la guardes. */
    url(path: string): Promise<string>
  }
  /**
   * Seguridad de la cuenta (ADR-0061). Es Supabase Auth, no datos: el store de Supabase lo pide a sus funciones y a la
   * API de Auth; el de memoria (demo y tests) lo simula. Sin él (el fichero local del MCP), Ajustes › Cuenta no lo enseña.
   */
  account?: AccountStore
  githubRepos?: {
    list(): Promise<GithubRepoSummary[]>
    /** Si el token puede escribir issues en `repo` (los públicos salen en la lista aunque no pueda). */
    canWrite(repo: string): Promise<boolean>
    /** Lanza la sincronización ahora: solo la cola de salida o también la reconciliación de los repos. */
    sync(scope: GithubSyncScope): Promise<unknown>
  }
}

/** Instrumentos por símbolo. */
export interface InstrumentStoreQuery {
  includeArchived?: boolean
  externalId?: string
}

/**
 * Operaciones de la fecha más reciente a la más antigua (y, en el mismo día, la última creada primero), como los
 * movimientos. Sin `limit`, todas (en Supabase, por páginas).
 */
export interface TradeStoreQuery {
  accountId?: string
  instrumentId?: string
  kinds?: TradeKind[]
  /** Fechas incluidas (`AAAA-MM-DD`). */
  from?: string
  to?: string
  externalId?: string
  includeArchived?: boolean
  limit?: number
}

/** Precios de cierre (ADR-0086): sin archivar ni actividad; uno por instrumento y día. */
export interface InvestPriceStore {
  /**
   * Los últimos `perInstrument` (1 por defecto, 10 como mucho) de cada instrumento hasta `onOrBefore`, del más reciente al
   * más antiguo. Una sola lectura para todos (en Supabase, la función `invest_latest_prices`).
   */
  latest(
    instrumentIds: string[],
    onOrBefore: string,
    perInstrument?: number,
  ): Promise<InvestPrice[]>
  /** Los de un instrumento entre dos fechas incluidas, del más antiguo al más reciente. */
  list(query: { instrumentId: string; from: string; to: string }): Promise<InvestPrice[]>
  /** Crea o sustituye el de cada instrumento y día; devuelve las filas guardadas. */
  upsert(rows: NewRow<InvestPrice>[]): Promise<InvestPrice[]>
}

/** Tipos de cambio, de solo lectura (ADR-0085). */
export interface FxRateStore {
  /** El de `currency` en `onOrBefore` o, si ese día no hay, el último anterior; `null` si no hay ninguno. */
  latest(currency: string, onOrBefore: string): Promise<FxRate | null>
  /** Los de `currency` entre dos fechas incluidas, del más antiguo al más reciente. */
  list(query: { currency: string; from: string; to: string }): Promise<FxRate[]>
}

export interface NewsItemStoreQuery {
  sourceIds?: string[]
  saved?: boolean
  unread?: boolean
  /** Publicadas (o, sin fecha, descargadas) desde entonces. */
  since?: string
  search?: string
  limit?: number
}

/** Artículos: de los más recientes a los más antiguos (por publicación y, sin ella, por descarga). */
export interface NewsItemStore
  extends Omit<Collection<NewsItem, NewsItemStoreQuery>, 'insert' | 'insertMany'> {
  /** Inserta los que no estén ya (misma fuente y `guid`) y devuelve solo los nuevos. */
  insertNew(rows: NewRow<NewsItem>[]): Promise<NewsItem[]>
}

export interface NewsDigestStore {
  get(date: string): Promise<NewsDigest | null>
  /** El más reciente. */
  latest(): Promise<NewsDigest | null>
  /** Crea o reemplaza el de esa fecha. */
  upsert(row: NewRow<NewsDigest>): Promise<NewsDigest>
}

export interface NewsFetchSummary {
  sources: number
  added: number
  notModified: number
  errors: { sourceId: string; error: string }[]
}

/** Dispositivos con avisos, del visto más recientemente al más antiguo. */
export interface PushDeviceStore {
  list(): Promise<PushDevice[]>
  /**
   * Crea la fila del dispositivo o, si ya está (mismo `endpoint`), la actualiza. La sesión no la elige el core: es la de
   * quien escribe (ADR-0074).
   */
  upsert(row: Omit<NewRow<PushDevice>, 'sessionId'>): Promise<PushDevice>
  remove(id: string): Promise<void>
  removeEndpoint(endpoint: string): Promise<void>
}

/** Avisos ya enviados, por clave (`charge:<suscripción>:<fecha>`). */
export interface PushLogStore {
  /** Cuáles de estas claves ya se enviaron. */
  sent(keys: string[]): Promise<string[]>
  /** Las apunta como enviadas; las que ya estaban no cambian. */
  record(keys: string[]): Promise<void>
}

export interface PushSendSummary {
  /** Avisos entregados al servicio de push (uno por aviso y dispositivo). */
  sent: number
  /** Dispositivos borrados porque el navegador ya no reconoce su suscripción (404/410). */
  removed: number
  failed: number
}

export interface OutboxEntry {
  id: number
  taskId: string
  kind: OutboxKind
  attempts: number
  lastError: string | null
  createdAt: string
}

/**
 * Cola de salida hacia GitHub: tareas con issue cuyo estado (abierta o cerrada, `state`) o cuya etiqueta
 * del agente (`agent`, ADR-0032) hay que llevar a GitHub. La llena el servicio; la vacía la
 * sincronización (`drainGithubOutbox`, en la Edge Function), que relee la tarea al procesarla.
 */
export interface GithubOutbox {
  enqueue(taskId: string, kind: OutboxKind): Promise<void>
  /** Sin procesar y con menos de `maxAttempts` intentos, de la más antigua a la más nueva. */
  pending(query: {
    maxAttempts: number
    limit?: number
    taskId?: string
    kind?: OutboxKind
  }): Promise<OutboxEntry[]>
  /** Sin `error`, quedan procesadas. Con `error`, siguen pendientes con un intento más. */
  settle(entries: OutboxEntry[], error?: string): Promise<void>
}

/** Fila única de ajustes del usuario del store. */
export interface SettingsStore {
  /** `null` si el usuario aún no ha guardado nada. */
  get(): Promise<UserSettings | null>
  /** Crea la fila si no existe; los campos que faltan conservan su valor (o el de por defecto). */
  upsert(patch: Partial<Omit<UserSettings, 'updatedAt'>>): Promise<UserSettings>
}

type Generated = 'id' | 'createdAt' | 'updatedAt'
export type NewRow<T> = Omit<T, Generated>

export interface Collection<T extends { id: string }, Q> {
  get(id: string): Promise<T | null>
  /** Devuelve filas ordenadas: por `position` si la entidad la tiene; las notas, fijadas primero y por recientes. */
  list(query: Q): Promise<T[]>
  /** Con `id`, lo usa (ids generados en el cliente, ADR-0034); sin él, lo genera el almacenamiento. */
  insert(row: NewRow<T> & { id?: string }): Promise<T>
  /** Varias filas en una sola escritura; las devuelve en el mismo orden. */
  insertMany(rows: NewRow<T>[]): Promise<T[]>
  update(id: string, patch: Partial<NewRow<T>>): Promise<T>
  remove(id: string): Promise<void>
}

export interface ProjectStoreQuery {
  statuses?: ProjectStatus[]
  githubRepo?: string
}

/** Las columnas de varios proyectos a la vez (el resumen de Inicio, el índice de columnas), por posición. */
export interface ColumnStoreQuery {
  projectIds: string[]
}

export interface TaskStoreQuery {
  projectId?: string
  /** Las de cualquiera de estos proyectos (una consulta en vez de una por proyecto). */
  projectIds?: string[]
  columnIds?: string[]
  priority?: TaskPriority[]
  source?: TaskSource
  externalId?: string
  dueBefore?: string
  search?: string
  includeArchived?: boolean
  limit?: number
}

export interface AccountStoreQuery {
  kinds?: AccountKind[]
  includeArchived?: boolean
}

export interface CategoryStoreQuery {
  kind?: CategoryKind
  includeArchived?: boolean
}

/** Movimientos de la fecha más reciente a la más antigua (y, en el mismo día, el último creado primero). */
export interface TransactionStoreQuery {
  /** Los de la cuenta y los traspasos que llegan a ella. */
  accountId?: string
  categoryId?: string
  kinds?: TransactionKind[]
  /** Fechas incluidas (`AAAA-MM-DD`). */
  from?: string
  to?: string
  search?: string
  includeArchived?: boolean
  limit?: number
  subscriptionId?: string
  /** Estos y ninguno más (de 100 en 100 como mucho: va en la URL). */
  ids?: string[]
  /** Las devoluciones de un gasto. */
  refundOf?: string
  /** Solo los enlazados a un gasto (ADR-0091). */
  refunds?: boolean
}

/** Las notas, con escritura en lote para mover o archivar un subárbol en una sola sentencia (ADR-0083). */
export interface NoteStore extends Collection<Note, NoteStoreQuery> {
  updateMany(ids: string[], patch: Partial<NewRow<Note>>): Promise<void>
}

export interface NoteStoreQuery {
  /** `null` = «General» (sin proyecto). */
  projectId?: string | null
  taskId?: string
  /** `null` = la raíz. Con él, por posición en vez de fijadas y recientes. */
  parentId?: string | null
  search?: string
  includeArchived?: boolean
  limit?: number
}

/** Comentarios por fecha de creación, el más antiguo primero. */
export interface NoteCommentStoreQuery {
  noteId?: string
  /** Solo los que abren hilo (`parentId` null). */
  roots?: boolean
  /** Los de estos hilos: sus raíces y sus respuestas. */
  threadIds?: string[]
  forAgent?: boolean
  /** Abiertos o resueltos (solo tiene sentido con `roots`); por defecto, todos. */
  status?: CommentStatus
  includeArchived?: boolean
  limit?: number
}

export interface ActivityLog {
  insert(row: Omit<Activity, 'id' | 'createdAt'>): Promise<Activity>
  insertMany(rows: Omit<Activity, 'id' | 'createdAt'>[]): Promise<void>
  list(query: {
    projectId?: string
    /** Solo los eventos de una entidad (una tarea, una columna…). */
    entityId?: string
    /** Solo estas acciones (`agent_pr_opened`…). */
    actions?: string[]
    since?: string
    limit?: number
  }): Promise<Activity[]>
  /**
   * Fecha del último evento de cada proyecto, en una sola lectura. Los proyectos sin actividad no salen. En Supabase lo
   * calcula la función `activity_latest_by_project`.
   */
  latestByProject(projectIds: string[]): Promise<{ projectId: string; createdAt: string }[]>
}

export class NotFoundError extends Error {
  constructor(entity: string, id: string) {
    super(`${entity} ${id} no existe`)
    this.name = 'NotFoundError'
  }
}

/**
 * Una fila repetida en un índice único (`external_id` de una operación o de un instrumento…). Lleva el mismo código que
 * Postgres (`23505`), así el core la reconoce igual venga del store de memoria o de Supabase (`isDuplicate`).
 */
export class DuplicateError extends Error {
  readonly code = '23505'
  constructor(message: string) {
    super(message)
    this.name = 'DuplicateError'
  }
}

/** Si el error es de una fila repetida en un índice único, del store que sea. */
export const isDuplicate = (err: unknown) =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === '23505'

/** Compara claves de fractional-indexing: orden binario, no el de la locale. */
export const byPosition = (a: { position: string }, b: { position: string }) =>
  a.position < b.position ? -1 : a.position > b.position ? 1 : 0

/** Lo que el core necesita de Supabase Auth para Ajustes › Cuenta (ADR-0061). */
export interface AccountStore {
  /** Sesiones abiertas, de la usada más recientemente a la más antigua. */
  sessions(): Promise<AccountSession[]>
  /** Cierra una sesión de la cuenta; devuelve si existía. */
  revokeSession(id: string): Promise<boolean>
  /** Pone (o quita, con `null`) el nombre de una sesión de la cuenta; devuelve si existía (ADR-0082). */
  renameSession(id: string, name: string | null): Promise<boolean>
  signOut(scope: SignOutScope): Promise<void>
  mfa: MfaStore
  oauthGrants: OAuthGrantStore
}

/** Segundo factor TOTP (Supabase Auth MFA). */
export interface MfaStore {
  factors(): Promise<MfaFactor[]>
  enroll(name: string): Promise<MfaEnrollment>
  /** Comprueba un código del factor; si vale, la sesión pasa a `aal2`. Lanza si no vale. */
  verify(factorId: string, code: string): Promise<void>
  unenroll(factorId: string): Promise<void>
  assurance(): Promise<AssuranceLevel>
  recoveryCodes: RecoveryCodesStore
}

/**
 * Códigos de recuperación del segundo factor (ADR-0075; en Supabase, API experimental). Cada código vale una vez y sube la
 * sesión a `aal2` como un código de la app; eso lo hace el paso del código al entrar, fuera del core.
 */
export interface RecoveryCodesStore {
  /** Cuántos hay y cuántos quedan; `null` si la cuenta no los ha generado. */
  status(): Promise<RecoveryCodesStatus | null>
  /** Genera un juego nuevo (los anteriores dejan de valer) y devuelve los códigos: es la única vez que se ven. */
  generate(): Promise<string[]>
  /** Los borra. */
  remove(): Promise<void>
}

/** Permisos OAuth dados a otras apps (servidor OAuth de Supabase Auth, ADR-0036). */
export interface OAuthGrantStore {
  /** Las apps con permiso, la más reciente primero. */
  list(): Promise<OAuthAppGrant[]>
  /**
   * Apunta que esta autorización se aprueba con el segundo factor (ADR-0064, ADR-0066): la sesión que nazca de ella cuenta
   * como `aal2`. Solo lo hace si esta sesión es `aal2` y la autorización es suya y sigue pendiente; devuelve si quedó apuntada.
   */
  approveWithMfa(authorizationId: string): Promise<boolean>
  /** Quita el permiso: borra la aprobación con el segundo factor, cierra sus sesiones y anula sus tokens. */
  revoke(clientId: string): Promise<void>
}
