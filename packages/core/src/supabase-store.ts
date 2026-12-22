import type { SupabaseClient } from '@supabase/supabase-js'
import { isDataLocale } from './defaults'
import type { LoginRecord, PendingLogin } from './login-alerts'
import type {
  AccountSession,
  Activity,
  FxRate,
  GithubRepoSummary,
  GithubSyncScope,
  InvestPrice,
  NewsDigest,
  NewsItem,
  NewsSource,
  Note,
  NoteComment,
  Project,
  PushDevice,
  UserSettings,
} from './schemas'
import { imageExt } from './schemas'
import {
  type AccountStore,
  type AccountStoreQuery,
  type ActivityLog,
  type CategoryStoreQuery,
  type Collection,
  type ColumnStoreQuery,
  type FxRateStore,
  type GithubOutbox,
  type InstrumentStoreQuery,
  type InvestPriceStore,
  type NewRow,
  type NewsDigestStore,
  type NewsFetchSummary,
  type NewsItemStore,
  type NewsItemStoreQuery,
  type NoteCommentStoreQuery,
  type NoteStoreQuery,
  NotFoundError,
  type OutboxEntry,
  type ProjectStoreQuery,
  type PushDeviceStore,
  type PushLogStore,
  type PushSendSummary,
  type SettingsStore,
  type Store,
  type TaskStoreQuery,
  type TradeStoreQuery,
  type TransactionStoreQuery,
} from './store'

// biome-ignore lint/suspicious/noExplicitAny: cliente genérico sin tipos generados; validamos en el servicio.
type Client = SupabaseClient<any, any, any>
// biome-ignore lint/suspicious/noExplicitAny: builder de PostgREST sin tipos generados.
type Builder = any
type Row = Record<string, unknown>

/** Convierte una clave con caché: son pocas columnas y se repiten en cada fila (miles en una lista de movimientos). */
const memoKey = (convert: (k: string) => string) => {
  const cache = new Map<string, string>()
  return (k: string) => {
    let v = cache.get(k)
    if (v === undefined) {
      v = convert(k)
      cache.set(k, v)
    }
    return v
  }
}

const toSnake = memoKey((k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`))
const toCamel = memoKey((k) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()))

function toRow(obj: object): Row {
  const out: Row = {}
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[toSnake(k)] = v
  return out
}

function fromRow<T>(row: Row): T {
  const out: Row = {}
  for (const [k, v] of Object.entries(row)) if (k !== 'owner_id') out[toCamel(k)] = v
  return out as T
}

/** Un valor literal para `ilike`: `_` y `%` no hacen de comodín (`mi_repo` no casa con `miXrepo`). */
export const ilikeExact = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

/**
 * Las palabras de una búsqueda como patrones `ilike`, sin los caracteres con significado en los filtros `or()` de
 * PostgREST y en LIKE: «Café, (Madrid)» → `['%Café%', '%Madrid%']`.
 */
export const likeWords = (s: string) =>
  s
    .replace(/[,()*"\\%_]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => `%${w}%`)

/**
 * Filtro para `or()`: cada palabra en alguna de las columnas, en cualquier orden (un `or` por palabra, todos con `and`).
 * Sin palabras (solo signos), `undefined`: no se filtra.
 */
export const allWordsFilter = (search: string, columns: string[]) => {
  const words = likeWords(search)
  if (!words.length) return undefined
  return `and(${words.map((w) => `or(${columns.map((c) => `${c}.ilike.${w}`).join(',')})`).join(',')})`
}

/** Bucket de Storage de las imágenes de proyecto (migración 20261028120000_project_images). */
const PROJECT_IMAGES_BUCKET = 'project-images'

/** Filas por petición: el `max-rows` por defecto de PostgREST en Supabase. */
const PAGE = 1000

/** Los errores de Supabase Auth MFA que puede ver el usuario, en español (el resto, tal cual). */
/** La cuenta no tiene códigos de recuperación (no es un fallo: aún no los ha generado). */
const noRecoveryCodes = (error: { code?: string; status?: number }) =>
  error.status === 404 || error.code === 'mfa_factor_not_found'

function mfaError(error: { code?: string; message: string }) {
  switch (error.code) {
    case 'mfa_verification_failed':
    case 'mfa_challenge_expired':
      return new Error(
        'El código no es correcto o ha caducado. Escribe el que sale ahora en tu app.',
      )
    case 'mfa_verification_rejected':
      return new Error('Demasiados intentos. Espera un minuto y vuelve a probar.')
    case 'insufficient_aal':
      return new Error('Antes, entra con el código de tu app (cierra sesión y vuelve a entrar).')
    case 'mfa_totp_enroll_not_enabled':
    case 'mfa_totp_verify_not_enabled':
      return new Error('El segundo factor no está activado en este servidor.')
    case 'mfa_recovery_codes_enroll_not_enabled':
    case 'mfa_recovery_codes_verify_not_enabled':
      return new Error('Los códigos de recuperación no están activados en este servidor.')
    case 'mfa_recovery_codes_locked':
      return new Error(
        'Demasiados intentos con los códigos de recuperación. Espera y vuelve a probar.',
      )
  }
  return error
}

class SupabaseCollection<T extends { id: string }, Q> implements Collection<T, Q> {
  constructor(
    private readonly client: Client,
    private readonly ownerId: string,
    private readonly table: string,
    private readonly entity: string,
    private readonly applyQuery: (qb: Builder, query: Q) => Builder,
    /** Sin `limit` en la consulta, pide todas las filas por páginas (PostgREST corta en `PAGE`). */
    private readonly paged = false,
  ) {}

  private from() {
    return this.client.from(this.table)
  }

  async get(id: string) {
    const { data, error } = await this.from()
      .select('*')
      .eq('owner_id', this.ownerId)
      .eq('id', id)
      .maybeSingle()
    if (error) throw error
    return data ? fromRow<T>(data) : null
  }

  async list(query: Q) {
    const select = () =>
      this.applyQuery(this.from().select('*').eq('owner_id', this.ownerId), query)
    if (!this.paged || (query as { limit?: number }).limit) {
      const { data, error } = await select()
      if (error) throw error
      return (data as Row[]).map((r) => fromRow<T>(r))
    }
    const rows: Row[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await select().range(from, from + PAGE - 1)
      if (error) throw error
      rows.push(...(data as Row[]))
      if ((data as Row[]).length < PAGE) break
    }
    return rows.map((r) => fromRow<T>(r))
  }

  async insert(row: NewRow<T>) {
    const { data, error } = await this.from()
      .insert({ ...toRow(row), owner_id: this.ownerId })
      .select('*')
      .single()
    if (error) throw error
    return fromRow<T>(data)
  }

  async insertMany(rows: NewRow<T>[]) {
    if (rows.length === 0) return []
    // Un solo `insert … returning`: Postgres devuelve las filas en el orden de los valores.
    const { data, error } = await this.from()
      .insert(rows.map((row) => ({ ...toRow(row), owner_id: this.ownerId })))
      .select('*')
    if (error) throw error
    return (data as Row[]).map((r) => fromRow<T>(r))
  }

  async update(id: string, patch: Partial<NewRow<T>>) {
    const { data, error } = await this.from()
      .update(toRow(patch))
      .eq('owner_id', this.ownerId)
      .eq('id', id)
      .select('*')
      .maybeSingle()
    if (error) throw error
    if (!data) throw new NotFoundError(this.entity, id)
    return fromRow<T>(data)
  }

  async remove(id: string) {
    const { error } = await this.from().delete().eq('owner_id', this.ownerId).eq('id', id)
    if (error) throw error
  }
}

/**
 * Store sobre Supabase. Funciona igual con el cliente del usuario (RLS) que con la service key
 * (MCP/servidor): siempre filtra y escribe con `ownerId` explícito.
 */
export function createSupabaseStore(client: Client, ownerId: string): Store {
  const col = <T extends { id: string }, Q>(
    table: string,
    entity: string,
    apply: (qb: Builder, q: Q) => Builder,
    paged = false,
  ) => new SupabaseCollection<T, Q>(client, ownerId, table, entity, apply, paged)

  const activity: ActivityLog = {
    async insert(row) {
      const { data, error } = await client
        .from('activity')
        .insert({ ...toRow(row), owner_id: ownerId })
        .select('*')
        .single()
      if (error) throw error
      return fromRow<Activity>(data)
    },
    async insertMany(rows) {
      if (rows.length === 0) return
      const { error } = await client
        .from('activity')
        .insert(rows.map((row) => ({ ...toRow(row), owner_id: ownerId })))
      if (error) throw error
    },
    async list({ projectId, entityId, actions, since, limit = 50 }) {
      let qb = client.from('activity').select('*').eq('owner_id', ownerId)
      if (projectId) qb = qb.eq('project_id', projectId)
      if (entityId) qb = qb.eq('entity_id', entityId)
      if (actions) qb = qb.in('action', actions)
      if (since) qb = qb.gte('created_at', since)
      const { data, error } = await qb.order('id', { ascending: false }).limit(limit)
      if (error) throw error
      return (data as Row[]).map((r) => fromRow<Activity>(r))
    },
    async latestByProject(projectIds) {
      if (projectIds.length === 0) return []
      // RPC: los ids van en el cuerpo (no en la URL) y Postgres saca el último evento de cada proyecto por el índice.
      const { data, error } = await client.rpc('activity_latest_by_project', {
        owner: ownerId,
        project_ids: projectIds,
      })
      if (error) throw error
      return (data as Row[]).map((r) => ({
        projectId: r.project_id as string,
        createdAt: r.created_at as string,
      }))
    },
  }

  const settings: SettingsStore = {
    async get() {
      const { data, error } = await client
        .from('user_settings')
        .select('*')
        .eq('owner_id', ownerId)
        .maybeSingle()
      if (error) throw error
      return data ? fromRow<UserSettings>(data) : null
    },
    async upsert(patch) {
      // Solo las columnas presentes: en una fila nueva, las demás toman el default de la tabla.
      const { data, error } = await client
        .from('user_settings')
        .upsert({ ...toRow(patch), owner_id: ownerId }, { onConflict: 'owner_id' })
        .select('*')
        .single()
      if (error) throw error
      return fromRow<UserSettings>(data)
    },
  }

  // Tabla `github_outbox` (migraciones 20261020000000_github_outbox y 20261020133907_agent_column).
  // Solo la usan las tareas de GitHub.
  const githubOutbox: GithubOutbox = {
    async enqueue(taskId, kind) {
      const { error } = await client
        .from('github_outbox')
        .insert({ task_id: taskId, owner_id: ownerId, kind })
      if (error) throw error
    },
    async pending({ maxAttempts, limit = 100, taskId, kind }) {
      let qb = client
        .from('github_outbox')
        .select('id, task_id, kind, attempts, last_error, created_at')
        .eq('owner_id', ownerId)
        .is('processed_at', null)
        .lt('attempts', maxAttempts)
      if (taskId) qb = qb.eq('task_id', taskId)
      if (kind) qb = qb.eq('kind', kind)
      const { data, error } = await qb.order('id').limit(limit)
      if (error) throw error
      return (data as Row[]).map((r) => fromRow<OutboxEntry>(r))
    },
    async settle(entries, failure) {
      if (entries.length === 0) return
      const table = () => client.from('github_outbox')
      if (failure === undefined) {
        const { error } = await table()
          .update({ processed_at: new Date().toISOString() })
          .eq('owner_id', ownerId)
          .in(
            'id',
            entries.map((e) => e.id),
          )
        if (error) throw error
        return
      }
      // PostgREST no sabe sumar: cada entrada con su contador (son pocas).
      for (const e of entries) {
        const { error } = await table()
          .update({ attempts: e.attempts + 1, last_error: failure.slice(0, 1000) })
          .eq('owner_id', ownerId)
          .eq('id', e.id)
        if (error) throw error
      }
    },
  }

  // Los responde la Edge Function `github` (GET /github/repos), que es quien tiene el token (ADR-0035).
  // `invoke` manda la sesión del cliente: con la del usuario, la función comprueba que es el dueño.
  const githubRepos = {
    async list() {
      const { data, error } = await client.functions.invoke('github/repos', { method: 'GET' })
      if (error) throw error
      return (data as { repos: GithubRepoSummary[] }).repos
    },
    async canWrite(repo: string) {
      const { data, error } = await client.functions.invoke(
        `github/access?repo=${encodeURIComponent(repo)}`,
        { method: 'GET' },
      )
      if (error) throw error
      return (data as { writable: boolean }).writable
    },
    async sync(scope: GithubSyncScope) {
      const { data, error } = await client.functions.invoke('github/sync', {
        method: 'POST',
        body: { scope },
      })
      if (error) throw error
      return data as unknown
    },
  }

  // Noticias (ADR-0042, migración 20261022140000_news).
  const items = col<NewsItem, NewsItemStoreQuery>('news_items', 'Artículo', (qb, q) => {
    if (q.sourceIds) qb = qb.in('source_id', q.sourceIds)
    if (q.saved !== undefined)
      qb = q.saved ? qb.not('saved_at', 'is', null) : qb.is('saved_at', null)
    if (q.unread) qb = qb.is('read_at', null)
    // PostgREST no ordena por expresión: sin fecha de publicación cuenta la de descarga (casi la misma).
    if (q.since)
      qb = qb.or(`published_at.gte.${q.since},and(published_at.is.null,fetched_at.gte.${q.since})`)
    if (q.search) {
      const filter = allWordsFilter(q.search, ['title', 'summary'])
      if (filter) qb = qb.or(filter)
    }
    qb = qb
      .order('published_at', { ascending: false, nullsFirst: false })
      .order('fetched_at', { ascending: false })
    return qb.limit(q.limit ?? 200)
  })
  const newsItems: NewsItemStore = {
    get: (id) => items.get(id),
    list: (q) => items.list(q),
    update: (id, patch) => items.update(id, patch),
    remove: (id) => items.remove(id),
    async insertNew(rows) {
      if (!rows.length) return []
      // `ignoreDuplicates`: los que ya están (misma fuente y guid) no se tocan ni se devuelven.
      const { data, error } = await client
        .from('news_items')
        .upsert(
          rows.map((r) => ({ ...toRow(r), owner_id: ownerId })),
          { onConflict: 'source_id,guid', ignoreDuplicates: true },
        )
        .select('*')
      if (error) throw error
      return (data as Row[]).map((r) => fromRow<NewsItem>(r))
    },
  }
  const newsDigests: NewsDigestStore = {
    async get(date) {
      const { data, error } = await client
        .from('news_digests')
        .select('*')
        .eq('owner_id', ownerId)
        .eq('date', date)
        .maybeSingle()
      if (error) throw error
      return data ? fromRow<NewsDigest>(data) : null
    },
    async latest() {
      const { data, error } = await client
        .from('news_digests')
        .select('*')
        .eq('owner_id', ownerId)
        .order('date', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw error
      return data ? fromRow<NewsDigest>(data) : null
    },
    async upsert(row) {
      const { data, error } = await client
        .from('news_digests')
        .upsert({ ...toRow(row), owner_id: ownerId }, { onConflict: 'owner_id,date' })
        .select('*')
        .single()
      if (error) throw error
      return fromRow<NewsDigest>(data)
    },
  }
  // Precios de cierre (ADR-0086): uno por instrumento y día (`invest_prices_instrument_date_uq`).
  const investPrices: InvestPriceStore = {
    async latest(instrumentIds, onOrBefore, perInstrument = 1) {
      if (instrumentIds.length === 0) return []
      // Los ids van en el cuerpo de la RPC, no en la URL: no hace falta trocearlos (gotchas/db).
      const { data, error } = await client.rpc('invest_latest_prices', {
        owner: ownerId,
        instrument_ids: instrumentIds,
        on_or_before: onOrBefore,
        per_instrument: perInstrument,
      })
      if (error) throw error
      return (data as Row[]).map((r) => priceRow(r))
    },
    async list({ instrumentId, from, to }) {
      const rows: Row[] = []
      for (let start = 0; ; start += PAGE) {
        const { data, error } = await client
          .from('invest_prices')
          .select('*')
          .eq('owner_id', ownerId)
          .eq('instrument_id', instrumentId)
          .gte('date', from)
          .lte('date', to)
          .order('date')
          .range(start, start + PAGE - 1)
        if (error) throw error
        rows.push(...(data as Row[]))
        if ((data as Row[]).length < PAGE) break
      }
      return rows.map((r) => priceRow(r))
    },
    async upsert(rows) {
      const saved: InvestPrice[] = []
      for (let i = 0; i < rows.length; i += PAGE) {
        const { data, error } = await client
          .from('invest_prices')
          .upsert(
            rows.slice(i, i + PAGE).map((r) => ({ ...toRow(r), owner_id: ownerId })),
            { onConflict: 'instrument_id,date' },
          )
          .select('*')
        if (error) throw error
        saved.push(...(data as Row[]).map((r) => priceRow(r)))
      }
      return saved
    },
  }

  // Tipos de cambio (ADR-0085): tabla compartida, sin `owner_id`; la lee cualquier sesión y solo escribe la función `fx`.
  const fxRates: FxRateStore = {
    async latest(currency, onOrBefore) {
      const { data, error } = await client
        .from('fx_rates')
        .select(FX_COLUMNS)
        .eq('currency', currency)
        .lte('date', onOrBefore)
        .order('date', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw error
      return data ? fxRow(data) : null
    },
    async list({ currency, from, to }) {
      // Cinco años de un día laborable son unas 1300 filas: por páginas, como los movimientos.
      const rows: Row[] = []
      for (let start = 0; ; start += PAGE) {
        const { data, error } = await client
          .from('fx_rates')
          .select(FX_COLUMNS)
          .eq('currency', currency)
          .gte('date', from)
          .lte('date', to)
          .order('date')
          .range(start, start + PAGE - 1)
        if (error) throw error
        rows.push(...(data as Row[]))
        if ((data as Row[]).length < PAGE) break
      }
      return rows.map(fxRow)
    },
  }
  // La descarga la hace la Edge Function `news` (POST /news/fetch con la sesión del usuario: solo sus fuentes).
  const newsFeeds = {
    async fetchNow() {
      const { data, error } = await client.functions.invoke('news/fetch', {
        method: 'POST',
        body: {},
      })
      if (error) throw error
      return data as NewsFetchSummary
    },
  }

  // Avisos push (ADR-0040, migración 20261028180000_push_subscriptions). Sin borrado lógico: un dispositivo que se quita
  // ya no recibe nada, y «Deshacer» lo vuelve a guardar con las mismas claves. `session_id` lo pone un trigger con la
  // sesión del JWT (20261031120000_push_por_sesion, ADR-0074): al cerrarse esa sesión, la fila se borra en cascada.
  const pushDevices: PushDeviceStore = {
    async list() {
      const { data, error } = await client
        .from('push_subscriptions')
        .select('*')
        .eq('owner_id', ownerId)
        .order('last_seen_at', { ascending: false })
      if (error) throw error
      return (data as Row[]).map((r) => fromRow<PushDevice>(r))
    },
    async upsert(row) {
      const { data, error } = await client
        .from('push_subscriptions')
        .upsert({ ...toRow(row), owner_id: ownerId }, { onConflict: 'owner_id,endpoint' })
        .select('*')
        .single()
      if (error) throw error
      return fromRow<PushDevice>(data)
    },
    async remove(id) {
      const { error } = await client
        .from('push_subscriptions')
        .delete()
        .eq('owner_id', ownerId)
        .eq('id', id)
      if (error) throw error
    },
    async removeEndpoint(endpoint) {
      const { error } = await client
        .from('push_subscriptions')
        .delete()
        .eq('owner_id', ownerId)
        .eq('endpoint', endpoint)
      if (error) throw error
    },
  }
  const pushLog: PushLogStore = {
    async sent(keys) {
      if (!keys.length) return []
      const { data, error } = await client
        .from('push_log')
        .select('key')
        .eq('owner_id', ownerId)
        .in('key', keys)
      if (error) throw error
      return (data as Row[]).map((r) => r.key as string)
    },
    async record(keys) {
      if (!keys.length) return
      const { error } = await client.from('push_log').upsert(
        keys.map((key) => ({ key, owner_id: ownerId })),
        { onConflict: 'owner_id,key', ignoreDuplicates: true },
      )
      if (error) throw error
    },
  }
  // El aviso de prueba lo envía la Edge Function `push` (POST /push/test con la sesión: solo a tus dispositivos).
  const pushDelivery = {
    async test() {
      const { data, error } = await client.functions.invoke('push/test', {
        method: 'POST',
        body: {},
      })
      if (error) throw error
      return data as PushSendSummary
    },
  }

  // Imágenes de proyecto (ADR-0055): bucket privado `project-images`; la primera carpeta es el dueño (la política RLS
  // de Storage lo exige). Se leen con URL firmadas de un día: la app las pide cuando las pinta, nunca las guarda.
  const projectImages = {
    async upload(projectId: string, image: Blob) {
      const path = `${ownerId}/${projectId}/${crypto.randomUUID()}.${imageExt(image.type)}`
      const { error } = await client.storage
        .from(PROJECT_IMAGES_BUCKET)
        .upload(path, image, { contentType: image.type, cacheControl: '31536000' })
      if (error) throw error
      return path
    },
    async url(path: string) {
      const { data, error } = await client.storage
        .from(PROJECT_IMAGES_BUCKET)
        .createSignedUrl(path, 60 * 60 * 24)
      if (error) throw error
      return data.signedUrl
    },
  }

  // Seguridad de la cuenta (ADR-0061). `auth.sessions` no se puede leer desde el cliente: las funciones
  // `list_my_sessions` y `revoke_my_session` (migración 20261029120000_account_sessions) solo ven las del usuario.
  // `app_name` llega con la migración 20261029170000_sesiones_con_app y `device_name` con 20261105150000_nombre_de_sesion;
  // sin ellas, no vienen.
  const account: AccountStore = {
    async sessions() {
      const { data, error } = await client.rpc('list_my_sessions')
      if (error) throw error
      return (data as Row[]).map((r) => {
        const { isCurrent, ...rest } = fromRow<AccountSession & { isCurrent: boolean }>(r)
        return {
          ...rest,
          current: Boolean(isCurrent),
          appName: rest.appName ?? null,
          deviceName: rest.deviceName ?? null,
        }
      })
    },
    async revokeSession(id) {
      const { data, error } = await client.rpc('revoke_my_session', { session_id: id })
      if (error) throw error
      return Boolean(data)
    },
    async renameSession(id, name) {
      const { data, error } = await client.rpc('name_my_session', { session_id: id, name })
      if (error) throw error
      return Boolean(data)
    },
    async signOut(scope) {
      const { error } = await client.auth.signOut({ scope })
      if (error) throw error
    },
    // Permisos OAuth (ADR-0036). Sin el servidor OAuth activado en el proyecto, Auth contesta 404: no hay ninguna app.
    oauthGrants: {
      async list() {
        const { data, error } = await client.auth.oauth.listGrants()
        if (error) {
          if (error.status === 404) return []
          throw error
        }
        return (data ?? []).map((g) => ({
          clientId: g.client.id,
          name: g.client.name || 'App sin nombre',
          uri: g.client.uri || null,
          logoUri: g.client.logo_uri || null,
          scopes: g.scopes,
          grantedAt: g.granted_at,
        }))
      },
      // `approve_oauth_client_mfa` y `oauth_mfa_grants` llegan con la migración 20261029200000_oauth_mfa_grants.
      async approveWithMfa(authorizationId) {
        const { data, error } = await client.rpc('approve_oauth_client_mfa', {
          authorization_id: authorizationId,
        })
        if (error) throw error
        return Boolean(data)
      },
      async revoke(clientId) {
        // Primero la aprobación: si falla lo de Auth, la app ya no ve datos con el segundo factor.
        const { error: grantError } = await client
          .from('oauth_mfa_grants')
          .delete()
          .eq('owner_id', ownerId)
          .eq('client_id', clientId)
        if (grantError) throw grantError
        const { error } = await client.auth.oauth.revokeGrant({ clientId })
        if (error) throw error
      },
    },
    mfa: {
      async factors() {
        const { data, error } = await client.auth.mfa.listFactors()
        if (error) throw error
        // `all` trae también los que están a medias (`totp`, solo los confirmados).
        return data.all
          .filter((f) => f.factor_type === 'totp')
          .map((f) => ({
            id: f.id,
            name: f.friendly_name ?? null,
            status: f.status === 'verified' ? 'verified' : 'unverified',
            createdAt: f.created_at,
          }))
      },
      async enroll(name) {
        const { data, error } = await client.auth.mfa.enroll({
          factorType: 'totp',
          friendlyName: name,
          issuer: 'Muninn',
        })
        if (error) throw mfaError(error)
        return {
          factorId: data.id,
          qrCode: data.totp.qr_code,
          secret: data.totp.secret,
          uri: data.totp.uri,
        }
      },
      async verify(factorId, code) {
        const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code })
        if (error) throw mfaError(error)
      },
      async unenroll(factorId) {
        const { error } = await client.auth.mfa.unenroll({ factorId })
        if (error) throw mfaError(error)
      },
      async assurance() {
        const { data, error } = await client.auth.mfa.getAuthenticatorAssuranceLevel()
        if (error) throw error
        const level = (l: string | null) => (l === 'aal1' || l === 'aal2' ? l : null)
        return { current: level(data.currentLevel), next: level(data.nextLevel) }
      },
      // API experimental de supabase-js (ADR-0075): el cliente tiene que crearse con
      // `auth.experimental.recoveryCodes` o estas llamadas lanzan.
      recoveryCodes: {
        async status() {
          const { data, error } = await client.auth.mfa.recoveryCodes.getStatus()
          if (error) {
            // Sin códigos generados, el servidor responde 404.
            if (noRecoveryCodes(error)) return null
            throw mfaError(error)
          }
          return { total: data.total, remaining: data.remaining }
        },
        async generate() {
          const { data: current } = await client.auth.mfa.recoveryCodes.getStatus()
          const { data, error } = current
            ? await client.auth.mfa.recoveryCodes.regenerate()
            : await client.auth.mfa.recoveryCodes.generate()
          if (error) throw mfaError(error)
          return data.codes
        },
        async remove() {
          const { error } = await client.auth.mfa.recoveryCodes.unenroll()
          if (error && !noRecoveryCodes(error)) throw mfaError(error)
        },
      },
    },
  }

  return {
    activity,
    settings,
    githubOutbox,
    githubRepos,
    projectImages,
    account,
    newsSources: col<NewsSource, { includeArchived?: boolean }>(
      'news_sources',
      'Fuente',
      (qb, q) => {
        if (!q.includeArchived) qb = qb.is('archived_at', null)
        return qb.order('title')
      },
    ),
    newsItems,
    newsDigests,
    newsFeeds,
    fxRates,
    // Inversiones (ADR-0086, migración 20261110180000_inversiones).
    investInstruments: col('invest_instruments', 'Instrumento', (qb, q: InstrumentStoreQuery) => {
      if (!q.includeArchived) qb = qb.is('archived_at', null)
      if (q.externalId) qb = qb.eq('external_id', q.externalId)
      return qb.order('symbol')
    }),
    // Puede pasar de las 1000 filas de PostgREST: sin `limit`, por páginas (como los movimientos).
    investTrades: col(
      'invest_trades',
      'Operación',
      (qb, q: TradeStoreQuery) => {
        if (!q.includeArchived) qb = qb.is('archived_at', null)
        if (q.accountId) qb = qb.eq('account_id', q.accountId)
        if (q.instrumentId) qb = qb.eq('instrument_id', q.instrumentId)
        if (q.kinds) qb = qb.in('kind', q.kinds)
        if (q.externalId) qb = qb.eq('external_id', q.externalId)
        if (q.from) qb = qb.gte('date', q.from)
        if (q.to) qb = qb.lte('date', q.to)
        qb = qb
          .order('date', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id')
        return q.limit ? qb.limit(q.limit) : qb
      },
      true,
    ),
    investPrices,
    pushDevices,
    pushLog,
    pushDelivery,
    // Finanzas (ADR-0037, migración 20261021120000_finance).
    async accountTotals() {
      const { data, error } = await client
        .from('finance_account_totals')
        .select('account_id, net')
        .eq('owner_id', ownerId)
      if (error) throw error
      return (data as Row[]).map((r) => ({ accountId: r.account_id as string, net: Number(r.net) }))
    },
    financeAccounts: col('finance_accounts', 'Cuenta', (qb, q: AccountStoreQuery) => {
      if (!q.includeArchived) qb = qb.is('archived_at', null)
      if (q.kinds) qb = qb.in('kind', q.kinds)
      return qb.order('position')
    }),
    financeCategories: col('finance_categories', 'Categoría', (qb, q: CategoryStoreQuery) => {
      if (!q.includeArchived) qb = qb.is('archived_at', null)
      if (q.kind) qb = qb.eq('kind', q.kind)
      return qb.order('position')
    }),
    // Migración 20261222170000_reparto_nomina.
    financeGroups: col('finance_groups', 'Grupo', (qb, q: { includeArchived?: boolean }) => {
      if (!q.includeArchived) qb = qb.is('archived_at', null)
      return qb.order('position')
    }),
    financeSubscriptions: col(
      'finance_subscriptions',
      'Suscripción',
      (qb, q: { includeArchived?: boolean }) => {
        if (!q.includeArchived) qb = qb.is('archived_at', null)
        return qb.order('next_date').order('name')
      },
    ),
    transactions: col(
      'finance_transactions',
      'Movimiento',
      (qb, q: TransactionStoreQuery) => {
        if (!q.includeArchived) qb = qb.is('archived_at', null)
        // Ids ya validados (uuid) en el servicio: no rompen la sintaxis de `or()`.
        if (q.accountId) qb = qb.or(`account_id.eq.${q.accountId},to_account_id.eq.${q.accountId}`)
        if (q.categoryId) qb = qb.eq('category_id', q.categoryId)
        if (q.ids) qb = qb.in('id', q.ids)
        if (q.refundOf) qb = qb.eq('refund_of', q.refundOf)
        if (q.refunds) qb = qb.not('refund_of', 'is', null)
        if (q.subscriptionId) qb = qb.eq('subscription_id', q.subscriptionId)
        if (q.kinds) qb = qb.in('kind', q.kinds)
        if (q.from) qb = qb.gte('date', q.from)
        if (q.to) qb = qb.lte('date', q.to)
        for (const w of q.search ? likeWords(q.search) : []) qb = qb.ilike('concept', w)
        // Orden total (con el id): las páginas no se solapan ni se saltan filas.
        qb = qb
          .order('date', { ascending: false })
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
        return q.limit ? qb.limit(q.limit) : qb
      },
      true,
    ),
    projects: Object.assign(
      col<Project, ProjectStoreQuery>('projects', 'Proyecto', (qb, q) => {
        if (q.statuses) qb = qb.in('status', q.statuses)
        if (q.githubRepo) qb = qb.ilike('github_repo', ilikeExact(q.githubRepo))
        return qb.order('position')
      }),
      {
        // Primero las tareas: `tasks.column_id` es `on delete restrict` y, si la cascada del proyecto borrara antes las
        // columnas, fallaría. El resto (columnas, subtareas, actividad, cola de GitHub) se va en cascada (ADR-0065).
        async remove(id: string) {
          const tasks = await client
            .from('tasks')
            .delete()
            .eq('owner_id', ownerId)
            .eq('project_id', id)
          if (tasks.error) throw tasks.error
          const { error } = await client
            .from('projects')
            .delete()
            .eq('owner_id', ownerId)
            .eq('id', id)
          if (error) throw error
        },
      },
    ),
    columns: col('board_columns', 'Columna', (qb, q: ColumnStoreQuery) =>
      qb.in('project_id', q.projectIds).order('position'),
    ),
    // Borrar una tarea (`remove` de `col`) se lleva en cascada sus subtareas y su cola de GitHub; las notas se quedan
    // sin tarea (`on delete set null`) y la actividad no tiene clave ajena a la tarea: se conserva (ADR-0067).
    tasks: col('tasks', 'Tarea', (qb, q: TaskStoreQuery) => {
      if (!q.includeArchived) qb = qb.is('archived_at', null)
      if (q.projectId) qb = qb.eq('project_id', q.projectId)
      if (q.projectIds) qb = qb.in('project_id', q.projectIds)
      if (q.columnIds) qb = qb.in('column_id', q.columnIds)
      if (q.priority) qb = qb.in('priority', q.priority)
      if (q.source) qb = qb.eq('source', q.source)
      if (q.externalId) qb = qb.eq('external_id', q.externalId)
      if (q.dueBefore) qb = qb.lte('due_date', q.dueBefore)
      if (q.search) {
        const filter = allWordsFilter(q.search, ['title', 'description'])
        if (filter) qb = qb.or(filter)
      }
      qb = qb.order('position')
      return q.limit ? qb.limit(q.limit) : qb
    }),
    checklist: col(
      'task_checklist_items',
      'Elemento de checklist',
      (qb, q: { taskIds: string[] }) => qb.in('task_id', q.taskIds).order('position'),
    ),
    noteComments: col<NoteComment, NoteCommentStoreQuery>(
      'note_comments',
      'Comentario',
      (qb, q) => {
        if (!q.includeArchived) qb = qb.is('archived_at', null)
        if (q.noteId) qb = qb.eq('note_id', q.noteId)
        if (q.roots) qb = qb.is('parent_id', null)
        if (q.threadIds) {
          // Ids de la base (uuid): no llevan caracteres que haya que escapar en `or()`.
          const ids = q.threadIds.join(',')
          qb = qb.or(`id.in.(${ids}),parent_id.in.(${ids})`)
        }
        if (q.forAgent !== undefined) qb = qb.eq('for_agent', q.forAgent)
        if (q.status === 'open') qb = qb.is('resolved_at', null)
        else if (q.status === 'resolved') qb = qb.not('resolved_at', 'is', null)
        qb = qb.order('created_at').order('id')
        return q.limit ? qb.limit(q.limit) : qb
      },
    ),
    notes: Object.assign(
      col<Note, NoteStoreQuery>('notes', 'Nota', (qb, q) => {
        if (!q.includeArchived) qb = qb.is('archived_at', null)
        if (q.projectId === null) qb = qb.is('project_id', null)
        else if (q.projectId) qb = qb.eq('project_id', q.projectId)
        if (q.taskId) qb = qb.eq('task_id', q.taskId)
        if (q.parentId === null) qb = qb.is('parent_id', null)
        else if (q.parentId) qb = qb.eq('parent_id', q.parentId)
        if (q.search) {
          const filter = allWordsFilter(q.search, ['title', 'content'])
          if (filter) qb = qb.or(filter)
        }
        qb =
          q.parentId !== undefined
            ? qb.order('position')
            : qb.order('pinned', { ascending: false }).order('updated_at', { ascending: false })
        return q.limit ? qb.limit(q.limit) : qb
      }),
      {
        // En trozos de 100 (los ids van en la URL) y en el orden recibido: el core pasa un subárbol de arriba abajo, así
        // que cada nota cambia de espacio después de su madre y el trigger `enforce_note_tree` no la rechaza.
        async updateMany(ids: string[], patch: Partial<NewRow<Note>>) {
          for (let i = 0; i < ids.length; i += 100) {
            const { error } = await client
              .from('notes')
              .update(toRow(patch))
              .eq('owner_id', ownerId)
              .in('id', ids.slice(i, i + 100))
            if (error) throw error
          }
        },
      },
    ),
  }
}

/**
 * Dueños con alguna fuente activa, para el cron de la Edge Function `news` (con la service role, ADR-0042): la descarga
 * se hace usuario a usuario, cada uno con su store.
 */
export async function listNewsOwners(client: Client): Promise<string[]> {
  const { data, error } = await client
    .from('news_sources')
    .select('owner_id')
    .eq('enabled', true)
    .is('archived_at', null)
  if (error) throw error
  return [...new Set((data as Row[]).map((r) => r.owner_id as string))]
}

/**
 * Limpieza del cron (service role, ADR-0042): artículos no guardados de hace más de `itemDays` y resúmenes de hace más
 * de `digestDays`. Es caché de lo que publican otros, no datos del usuario: lo guardado no se toca nunca.
 */
export async function pruneNews(client: Client, { itemDays = 30, digestDays = 120 } = {}) {
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
  const items = await client
    .from('news_items')
    .delete({ count: 'exact' })
    .is('saved_at', null)
    .lt('fetched_at', ago(itemDays))
  if (items.error) throw items.error
  const digests = await client
    .from('news_digests')
    .delete({ count: 'exact' })
    .lt('date', ago(digestDays).slice(0, 10))
  if (digests.error) throw digests.error
  return { items: items.count ?? 0, digests: digests.count ?? 0 }
}

/** Una fila de `invest_prices` (sin `owner_id`, como `fromRow`); el precio, número aunque llegue como texto. */
const priceRow = (r: Row): InvestPrice => {
  const p = fromRow<InvestPrice>(r)
  return { ...p, price: Number(p.price) }
}

const FX_COLUMNS = 'currency, date, rate, source'
/** PostgREST devuelve `bigint` como número JSON; por si algún día llega como texto. */
const fxRow = (r: Row): FxRate => ({
  currency: r.currency as string,
  date: r.date as string,
  rate: Number(r.rate),
  source: r.source as FxRate['source'],
})

/** El último día con tipos guardados (`null` si la tabla está vacía): la función `fx` decide con él qué fichero pide. */
export async function latestFxDate(client: Client): Promise<string | null> {
  const { data, error } = await client
    .from('fx_rates')
    .select('date')
    .order('date', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data ? (data.date as string) : null
}

/**
 * Guarda tipos del BCE (solo la service role: la tabla no tiene política de escritura). `upsert` por divisa y día, en
 * lotes de 1000: repetir la carga deja lo mismo. Devuelve cuántas filas se mandaron.
 */
export async function upsertFxRates(client: Client, rows: FxRate[]): Promise<number> {
  for (let i = 0; i < rows.length; i += PAGE) {
    const { error } = await client
      .from('fx_rates')
      .upsert(rows.slice(i, i + PAGE).map(toRow), { onConflict: 'currency,date' })
    if (error) throw error
  }
  return rows.length
}

/** Dueños con algún dispositivo suscrito, para el cron de la Edge Function `push` (con la service role, ADR-0040). */
export async function listPushOwners(client: Client): Promise<string[]> {
  const { data, error } = await client.from('push_subscriptions').select('owner_id')
  if (error) throw error
  return [...new Set((data as Row[]).map((r) => r.owner_id as string))]
}

/** Limpieza del cron: el registro de avisos solo hace falta mientras el cobro está cerca. */
export async function prunePushLog(client: Client, { days = 90 } = {}) {
  const { error, count } = await client
    .from('push_log')
    .delete({ count: 'exact' })
    .lt('sent_at', new Date(Date.now() - days * 86_400_000).toISOString())
  if (error) throw error
  return count ?? 0
}

/** Sesiones que el cron del aviso de dispositivo nuevo aún no ha mirado (ADR-0080). Solo con la service role. */
export async function listPendingLogins(client: Client): Promise<PendingLogin[]> {
  const { data, error } = await client.rpc('login_alert_pending')
  if (error) throw error
  const rows = (data ?? []) as Row[]
  // Con el idioma en «automático», el correo va en el del navegador con el que entró (`preferences.browserLocale`), que
  // `login_alert_pending()` no devuelve: se lee aparte, solo para esas cuentas (ADR-0077, fase 5).
  const auto = [
    ...new Set(rows.filter((r) => !isDataLocale(r.locale)).map((r) => r.owner_id as string)),
  ]
  const browser = new Map<string, string>()
  if (auto.length) {
    const res = await client
      .from('user_settings')
      .select('owner_id, browser_locale:preferences->>browserLocale')
      .in('owner_id', auto)
    if (res.error) throw res.error
    for (const s of (res.data ?? []) as unknown as Row[])
      if (isDataLocale(s.browser_locale)) browser.set(s.owner_id as string, s.browser_locale)
  }
  return rows.map((r) => ({
    sessionId: r.session_id as string,
    ownerId: r.owner_id as string,
    createdAt: r.created_at as string,
    userAgent: (r.user_agent as string | null) ?? null,
    ip: (r.ip as string | null) ?? null,
    appName: (r.app_name as string | null) ?? null,
    deviceName: (r.device_name as string | null) ?? null,
    email: (r.email as string | null) ?? null,
    locale: isDataLocale(r.locale)
      ? r.locale
      : (browser.get(r.owner_id as string) ?? (r.locale as string | null) ?? null),
    enabled: r.enabled !== false,
    lastEmailedAt: (r.last_emailed_at as string | null) ?? null,
  }))
}

/** Los dispositivos ya conocidos de esas cuentas (service role). */
export async function listKnownDevices(
  client: Client,
  ownerIds: string[],
): Promise<Array<{ ownerId: string; deviceKey: string }>> {
  if (!ownerIds.length) return []
  const { data, error } = await client
    .from('known_devices')
    .select('owner_id, device_key')
    .in('owner_id', ownerIds)
  if (error) throw error
  return (data as Row[]).map((r) => ({
    ownerId: r.owner_id as string,
    deviceKey: r.device_key as string,
  }))
}

/**
 * Apunta las sesiones miradas y, las que tienen nombre, como dispositivos conocidos (service role). Un mismo dispositivo
 * dos veces en el lote se junta antes del `upsert`: Postgres no deja que un `on conflict` toque la misma fila dos veces.
 */
export async function recordLogins(client: Client, rows: LoginRecord[]) {
  if (!rows.length) return
  const devices = new Map<string, { owner_id: string; device_key: string; last_seen_at: string }>()
  for (const r of rows) {
    if (!r.deviceKey) continue
    const k = `${r.ownerId}\n${r.deviceKey}`
    const prev = devices.get(k)
    if (!prev || prev.last_seen_at < r.seenAt)
      devices.set(k, { owner_id: r.ownerId, device_key: r.deviceKey, last_seen_at: r.seenAt })
  }
  if (devices.size) {
    const known = await client
      .from('known_devices')
      .upsert([...devices.values()], { onConflict: 'owner_id,device_key' })
    if (known.error) throw known.error
  }
  const log = await client.from('login_alert_log').upsert(
    rows.map((r) => ({
      session_id: r.sessionId,
      owner_id: r.ownerId,
      device_key: r.deviceKey,
      emailed_at: r.emailed ? new Date().toISOString() : null,
    })),
    { onConflict: 'session_id', ignoreDuplicates: true },
  )
  if (log.error) throw log.error
}

/** Limpieza del cron: el registro solo hace falta mientras la sesión puede salir en `login_alert_pending()` (24 h). */
export async function pruneLoginAlertLog(client: Client, { days = 30 } = {}) {
  const { error, count } = await client
    .from('login_alert_log')
    .delete({ count: 'exact' })
    .lt('created_at', new Date(Date.now() - days * 86_400_000).toISOString())
  if (error) throw error
  return count ?? 0
}
