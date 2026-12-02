import type { Muninn } from '@muninn/core'
import { useLoaderData, useRouteContext } from '@tanstack/react-router'
import { currentLocale } from '../i18n'
import { connectAppearance } from './appearance'
import type { AppAuthState } from './auth'
import { loadSupabase } from './auth'
import { connectLocale } from './locale-pref'
import { browserLocalePatch, connectServerLocale } from './mail-locale'
import { keys } from './queries'
import { queryClient } from './query-client'

let instance: { key: string; muninn: Promise<Muninn> } | undefined

/** Lo que hay que parar al cambiar de usuario: la caché sin conexión y el canal de tiempo real. */
let teardown: (() => void)[] = []

function stopBackground() {
  for (const stop of teardown) stop()
  teardown = []
}

async function create(auth: AppAuthState): Promise<Muninn> {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  // Lo que el core crea por su cuenta (columnas, categorías) sale en el idioma de la interfaz (ADR-0077).
  const locale = currentLocale
  if (auth.kind === 'demo') {
    const [{ createMemoryStore, createMuninn }, queue] = await Promise.all([
      import('@muninn/core'),
      import('./offline-queue'),
    ])
    connectAppearance(null)
    connectLocale(null)
    const core = createMuninn(createMemoryStore(), { timeZone, locale })
    // Solo en desarrollo: `?seed` llena la demo con datos de ejemplo para revisar la interfaz.
    if (import.meta.env.DEV && new URLSearchParams(location.search).has('seed')) {
      await (await import('../dev/seed-demo')).seedDemo(core)
    }
    queryClient.setQueryData(keys.settings, await core.settings.get())
    // También en la demo se puede escribir sin conexión (ADR-0034); la cola vive en memoria, como los datos.
    const q = await queue.createOfflineQueue({
      core,
      qc: queryClient,
      storage: queue.memoryStorage(),
      listen: true,
    })
    teardown.push(q.dispose)
    return q.muninn
  }
  const [{ createMuninn }, { createSupabaseStore }, client, offline, sync, queue] =
    await Promise.all([
      import('@muninn/core'),
      import('@muninn/core/supabase'),
      loadSupabase(),
      import('./offline'),
      import('./sync'),
      import('./offline-queue'),
    ])
  const core = createMuninn(createSupabaseStore(client, auth.account.id), { timeZone, locale })
  // Lo último que vio este usuario, antes del primer pintado (ADR-0029); lo nuevo llega por detrás.
  teardown.push(await offline.enableOfflineCache(queryClient, auth.account.id))
  // Lo que se escribió sin conexión espera en una cola persistente y se envía al volver la red (ADR-0034).
  const q = await queue.createOfflineQueue({
    core,
    qc: queryClient,
    storage: queue.idbStorage(auth.account.id),
    listen: true,
  })
  teardown.push(q.dispose)
  const m = q.muninn
  // La apariencia de la cuenta manda sobre la caché local; si falla la red, seguimos con la caché.
  const settings = await m.settings.get().catch(() => null)
  // Los módulos activos mandan en el menú desde el primer pintado: sin esto, parpadearía.
  if (settings) queryClient.setQueryData(keys.settings, settings)
  connectAppearance(
    (appearance) => m.settings.update({ preferences: { appearance: { ...appearance } } }),
    settings?.preferences.appearance,
  )
  // El idioma de la cuenta manda (ADR-0077); si no hay, se sube el de este dispositivo.
  let firstBrowser = browserLocalePatch(settings?.preferences)
  connectLocale((locale) => {
    // Solo en la primera escritura: `browserLocale` es el del navegador con el que se entró por primera vez.
    const extra = firstBrowser
    firstBrowser = {}
    return m.settings.update({ preferences: { locale, ...extra } })
  }, settings?.preferences.locale)
  // Lo que sale del servidor (correos, avisos) en tu idioma: el de la cuenta en Supabase Auth y el del navegador.
  teardown.push(connectServerLocale(client, m, settings?.preferences))
  // Cambios de otros dispositivos al momento.
  teardown.push(sync.startSync(client, auth.account.id, queryClient))
  return m
}

/**
 * Instancia del servicio para la UI, cargada en diferido: `@muninn/core` arrastra zod, que es de lo
 * más pesado del bundle. La pide el loader de la ruta `/_app` en paralelo con el chunk de la pantalla.
 * Con sesión, sobre Supabase con RLS (`createSupabaseStore(supabase, user.id)`); en modo demo, en
 * memoria (se pierde al recargar). Cambiar de usuario crea una instancia nueva.
 */
export function loadMuninn(auth: AppAuthState): Promise<Muninn> {
  const key = auth.kind === 'user' ? auth.account.id : 'demo'
  if (instance?.key !== key) {
    stopBackground()
    const muninn = create(auth)
    instance = { key, muninn }
    // Si falla (red, chunk), el siguiente intento vuelve a empezar.
    muninn.catch(() => {
      if (instance?.muninn === muninn) instance = undefined
    })
  }
  return instance.muninn
}

/** La instancia ya creada, sin crear otra (para limpiar al cerrar sesión). */
export const currentMuninn = () => instance?.muninn

/** Olvida la instancia actual (al cerrar sesión o salir de la demo). */
export function resetMuninn() {
  instance = undefined
  stopBackground()
}

/**
 * Acceso a la API de dominio desde cualquier componente. Toda lectura y escritura pasa por aquí. Solo es `null` en la
 * documentación pública (sin sesión, ADR-0076), cuyas pantallas no lo llaman.
 */
export const useMuninn = (): Muninn => useLoaderData({ from: '/_app' }) as Muninn

/** Quién está usando la app (o el modo demo), desde el contexto de la ruta raíz. */
export const useAuth = () =>
  useRouteContext({ from: '__root__', select: (c) => c.auth }) as AppAuthState
