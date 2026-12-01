import { z } from 'zod'
import type { DataLocale } from './defaults'
import {
  type AccountSession,
  type MfaEnrollment,
  type MfaFactor,
  mfaCode,
  mfaFactorName,
  type SignOutScope,
  sessionName,
  signOutScope,
} from './schemas'
import type { AccountStore, Store } from './store'

export interface AccountContext {
  store: Store
  parse: <S extends z.ZodType>(schema: S, value: unknown) => z.output<S>
}

/** El nombre del equipo que añade la app de escritorio a su user agent: `Muninn/0.10.0 (PC-ALEX)` (ADR-0081). */
export function desktopDeviceName(ua: string | null | undefined): string | null {
  return (ua && /\bMuninn\/\S+ \(([^()]{1,40})\)/.exec(ua)?.[1]?.trim()) || null
}

const DEVICE_WORDS = {
  es: {
    connected: 'app conectada',
    unknown: 'Dispositivo desconocido',
    desktopFor: (os: string) => `Muninn para ${os}`,
    desktop: 'Muninn de escritorio',
    program: 'Programa o servidor',
  },
  en: {
    connected: 'connected app',
    unknown: 'Unknown device',
    desktopFor: (os: string) => `Muninn for ${os}`,
    desktop: 'Muninn desktop',
    program: 'Program or server',
  },
} satisfies Record<DataLocale, unknown>

/**
 * «Mac · Chrome», «iPhone · Safari», «Muninn for Windows», «Claude · connected app»: el nombre que enseña la lista de
 * sesiones, en el idioma que se pida (inglés por defecto, ADR-0077). `appName` es la app OAuth que abrió la sesión
 * (claude.ai manda `python-httpx/…`, que no dice nada).
 */
export function sessionDeviceLabel(
  ua: string | null | undefined,
  appName?: string | null,
  locale: DataLocale = 'en',
): string {
  const w = DEVICE_WORDS[locale]
  if (appName) return `${appName} · ${w.connected}`
  if (!ua) return w.unknown
  const os = /iPhone|iPod/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Macintosh|Mac OS X/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows'
            : /Linux|CrOS/.test(ua)
              ? 'Linux'
              : null
  // La app de escritorio (Tauri añade `Muninn/<versión>` al de WebView2 o WKWebView) y clientes que no son un navegador
  // (el MCP, scripts, servidores OAuth como el de claude.ai).
  // Desde la 0.10, la app añade el nombre del equipo: `Muninn/0.10.0 (PC-ALEX)` (ADR-0081).
  if (/\bMuninn\/|Tauri/i.test(ua)) {
    const app = os ? w.desktopFor(os) : w.desktop
    const name = desktopDeviceName(ua)
    return name ? `${name} · ${app}` : app
  }
  if (/^node|undici|Deno|supabase-js-node|curl|python-httpx|python-requests|aiohttp/i.test(ua))
    return w.program
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Firefox\/|FxiOS/.test(ua)
      ? 'Firefox'
      : /Chrome\/|CriOS/.test(ua)
        ? 'Chrome'
        : /Safari\//.test(ua)
          ? 'Safari'
          : null
  if (os && browser) return `${os} · ${browser}`
  return os ?? browser ?? w.unknown
}

/** Las sesiones de una app conectada por OAuth, juntas en una sola fila (ADR-0081). */
export interface AppSessions {
  appName: string
  sessions: AccountSession[]
  /** La más reciente de sus sesiones. */
  lastActiveAt: string
}

/**
 * Separa las sesiones de tus dispositivos de las de apps conectadas (claude.ai, Claude Code…). Cada reconexión de una
 * app abre una sesión nueva, y en la lista salían como filas iguales que no decían nada: aquí van agrupadas por app,
 * de la más reciente a la más antigua. Los dispositivos conservan el orden que traen.
 */
export function groupSessions(list: AccountSession[]): {
  devices: AccountSession[]
  apps: AppSessions[]
} {
  const devices: AccountSession[] = []
  const byApp = new Map<string, AccountSession[]>()
  for (const s of list) {
    if (s.appName && !s.current) byApp.set(s.appName, [...(byApp.get(s.appName) ?? []), s])
    else devices.push(s)
  }
  const apps = [...byApp].map(([appName, sessions]) => ({
    appName,
    sessions,
    lastActiveAt: sessions.map((s) => s.lastActiveAt).reduce((a, b) => (a > b ? a : b)),
  }))
  apps.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
  return { devices, apps }
}

/**
 * Seguridad de la cuenta (ADR-0061): dónde está abierta la sesión y cerrarla. Es Supabase Auth, no datos del usuario,
 * pero pasa por el core igual que lo demás: la UI no habla con Supabase y la demo lo simula en memoria.
 */
export function createAccount({ store, parse }: AccountContext) {
  const auth = (): AccountStore => {
    if (!store.account)
      throw new Error('La seguridad de la cuenta solo está disponible con una cuenta')
    return store.account
  }

  /** Si hay sesiones y seguridad que enseñar (con cuenta o en la demo; no en el fichero local del MCP). */
  const available = () => Boolean(store.account)

  /** Sesiones abiertas: la de este dispositivo primero y el resto de la más reciente a la más antigua. */
  async function sessions(): Promise<AccountSession[]> {
    const list = await auth().sessions()
    return [...list].sort(
      (a, b) =>
        Number(b.current) - Number(a.current) ||
        (a.lastActiveAt < b.lastActiveAt ? 1 : a.lastActiveAt > b.lastActiveAt ? -1 : 0),
    )
  }

  /**
   * Cierra la sesión de otro dispositivo. La de este no: para eso está «Cerrar sesión», que además limpia lo guardado
   * aquí. No hay «Deshacer»: una sesión cerrada solo se recupera volviendo a entrar en ese dispositivo.
   */
  async function revokeSession(id: string) {
    const current = (await auth().sessions()).find((s) => s.current)
    if (current?.id === id)
      throw new Error('Esta es la sesión de este dispositivo: usa «Cerrar sesión»')
    return auth().revokeSession(id)
  }

  /**
   * Pone nombre a una sesión tuya («Portátil del curro», ADR-0082), también a la de este dispositivo; vacío lo quita.
   * Devuelve el nombre que tenía, para «Deshacer». Lanza si la sesión ya no existe.
   */
  async function renameSession(id: string, name: string | null): Promise<string | null> {
    const clean = parse(sessionName, name)
    const before = (await auth().sessions()).find((s) => s.id === id)
    if (!before || !(await auth().renameSession(id, clean)))
      throw new Error('Esa sesión ya no está abierta')
    return before.deviceName
  }

  /** Cierra la sesión en los demás dispositivos (`others`) o en todos, este incluido (`global`). */
  const signOut = async (scope: SignOutScope) => auth().signOut(parse(signOutScope, scope))

  // ─── Segundo factor (TOTP) ───────────────────────────────────────────────

  /** Factores TOTP de la cuenta, el confirmado primero. Muninn ofrece uno: una app de códigos. */
  async function factors(): Promise<MfaFactor[]> {
    const list = await auth().mfa.factors()
    return [...list].sort(
      (a, b) => Number(b.status === 'verified') - Number(a.status === 'verified'),
    )
  }

  /** El factor confirmado, si lo hay: con él, la cuenta pide el código al entrar. */
  const active = async () => (await factors()).find((f) => f.status === 'verified') ?? null

  /**
   * Empieza el alta: devuelve el QR y el secreto. No cuenta hasta `confirm` con un primer código. Un alta anterior que se
   * quedó a medias se borra antes (Supabase no deja dos factores con el mismo nombre).
   */
  async function enroll(name = 'App de códigos'): Promise<MfaEnrollment> {
    const label = parse(mfaFactorName, name)
    const list = await factors()
    if (list.some((f) => f.status === 'verified'))
      throw new Error('Ya tienes el segundo factor activado')
    for (const f of list) await auth().mfa.unenroll(f.id)
    return auth().mfa.enroll(label)
  }

  /** Confirma el alta con el primer código de la app. Desde ese momento, entrar pide el código. */
  const confirm = async (factorId: string, code: string) =>
    auth().mfa.verify(factorId, parse(mfaCode, code))

  /**
   * Desactiva el segundo factor. Pide un código actual, para que quien tenga la sesión abierta sin el móvil no pueda
   * quitarlo (y porque Supabase exige `aal2` para borrar un factor confirmado). No hay «Deshacer»: volver a activarlo
   * es darlo de alta otra vez, con otro secreto.
   */
  async function disable(code: string) {
    const token = parse(mfaCode, code)
    const factor = await active()
    if (!factor) throw new Error('No tienes el segundo factor activado')
    await auth().mfa.verify(factor.id, token)
    // Antes que la app: los códigos de recuperación no pueden quedarse como único factor (Supabase lo rechaza con
    // `mfa_recovery_codes_sole_factor`) y, sin `aal2`, ya no se podrían borrar.
    if (await auth().mfa.recoveryCodes.status()) await auth().mfa.recoveryCodes.remove()
    await auth().mfa.unenroll(factor.id)
  }

  const assurance = () => auth().mfa.assurance()

  // ─── Códigos de recuperación (ADR-0075) ──────────────────────────────────

  /** Cuántos códigos hay y cuántos quedan sin usar; `null` si aún no se han generado. */
  const recoveryStatus = () => auth().mfa.recoveryCodes.status()

  /**
   * Genera diez códigos de un solo uso para entrar sin la app (si se pierde el móvil). Los anteriores dejan de valer. Solo
   * con el segundo factor activado, y es la única vez que se ven: hay que guardarlos ya. No hay «Deshacer»: los anteriores
   * no se pueden recuperar.
   */
  async function generateRecoveryCodes() {
    if (!(await active()))
      throw new Error('Los códigos de recuperación son para el segundo factor: actívalo antes')
    return auth().mfa.recoveryCodes.generate()
  }

  // ─── Apps con acceso (OAuth) ─────────────────────────────────────────────

  /** Apps a las que diste acceso a tu cuenta (claude.ai y otros clientes del MCP remoto), la más reciente primero. */
  async function apps() {
    const list = await auth().oauthGrants.list()
    return [...list].sort((a, b) =>
      a.grantedAt < b.grantedAt ? 1 : a.grantedAt > b.grantedAt ? -1 : 0,
    )
  }

  /**
   * Apunta en el servidor que esta autorización se aprueba con el segundo factor (ADR-0064, ADR-0066): con él activado, la
   * sesión que nazca de ella (con tokens que Supabase emite `aal1`) ve los datos; otra sesión de la misma app, no. La llama
   * la pantalla de autorización justo antes de aprobar. Si esta sesión no pasó el segundo factor, no hace nada y devuelve
   * `false`.
   */
  async function approveAppWithMfa(authorizationId: string) {
    const id = parse(z.string().trim().min(1).max(200), authorizationId)
    return auth().oauthGrants.approveWithMfa(id)
  }

  /**
   * Quita el acceso a una app: sus sesiones se cierran y sus tokens dejan de valer. No hay «Deshacer»: el permiso solo se
   * da desde la propia app, pasando por la pantalla de autorización (ADR-0036).
   */
  async function revokeApp(clientId: string) {
    const id = parse(z.uuid(), clientId)
    await auth().oauthGrants.revoke(id)
  }

  return {
    available,
    sessions: { list: sessions, revoke: revokeSession, rename: renameSession, signOut },
    mfa: {
      factors,
      active,
      enroll,
      confirm,
      disable,
      assurance,
      recoveryCodes: { status: recoveryStatus, generate: generateRecoveryCodes },
    },
    apps: { list: apps, approveWithMfa: approveAppWithMfa, revoke: revokeApp },
  }
}
