import type { z } from 'zod'
import type { DataLocale } from './defaults'
import { formatEuros } from './finance'
import {
  isPushServiceUrl,
  type PushDevice,
  type PushSubscribeInput,
  pushSubscribeInput,
} from './schemas'
import type { PushSendSummary, Store } from './store'
import { daysBetween } from './subscriptions'

export interface PushContext {
  store: Store
  nowIso: () => string
  today: () => string
  parse: <S extends z.ZodType>(schema: S, value: unknown) => z.output<S>
  /** El idioma de la cuenta (ADR-0077): los avisos se escriben en él. Por defecto, inglés. */
  locale?: () => Promise<DataLocale>
}

/** Un aviso listo para enviar: lo que lee `push-sw.js` (`title`, `body`, `url`, `tag`) y su clave en `push_log`. */
export interface PushAlert {
  key: string
  title: string
  body: string
  url: string
  /** El mismo `tag` sustituye al aviso anterior en el dispositivo en lugar de apilarse. */
  tag: string
}

/**
 * Entrega un aviso a un dispositivo y devuelve el código HTTP del servicio de push (201 si lo aceptó). Lo pone la Edge
 * Function con `web-push` y la clave VAPID; los tests, uno falso.
 */
export type PushSender = (
  device: Pick<PushDevice, 'endpoint' | 'p256dh' | 'auth'>,
  payload: Omit<PushAlert, 'key'>,
) => Promise<number>

/** El servicio de push ya no conoce la suscripción (se desinstaló la PWA o se retiró el permiso): se borra. */
export const isGone = (status: number) => status === 404 || status === 410

export const SUBSCRIPTIONS_URL = '/finance?view=subscriptions'

/** Los textos de los avisos en cada idioma (ADR-0077, fase 5). */
const PUSH_TEXT = {
  es: {
    test: 'Los avisos funcionan en este dispositivo.',
    chargeTitle: 'Próximo cobro',
    today: 'Hoy',
    tomorrow: 'Mañana',
    inDays: (n: number) => `En ${n} días`,
    charge: (when: string, name: string, amount: string) => `${when} te cobran ${name} · ${amount}`,
  },
  en: {
    test: 'Notifications work on this device.',
    chargeTitle: 'Upcoming charge',
    today: 'Today',
    tomorrow: 'Tomorrow',
    inDays: (n: number) => `In ${n} days`,
    charge: (when: string, name: string, amount: string) =>
      `${when}: ${name} charges you ${amount}`,
  },
} satisfies Record<DataLocale, unknown>

/** El aviso de «Probar» en Ajustes › Notificaciones, en el idioma de la cuenta. Sin clave: no se apunta en `push_log`. */
export const testAlert = (locale: DataLocale = 'en'): PushAlert => ({
  key: '',
  title: 'Muninn',
  body: PUSH_TEXT[locale].test,
  url: '/settings/notifications',
  tag: 'test',
})

/** «Hoy», «Mañana» o «En 3 días» («Today», «Tomorrow», «In 3 days»): cuándo es el cobro, para el texto del aviso. */
export function whenText(daysUntil: number, locale: DataLocale = 'en') {
  const t = PUSH_TEXT[locale]
  if (daysUntil <= 0) return t.today
  if (daysUntil === 1) return t.tomorrow
  return t.inDays(daysUntil)
}

/**
 * Avisos push (ADR-0040): los dispositivos de este usuario y los avisos de cobro que tocan. Enviar lo hace la Edge
 * Function `push` (con la clave privada VAPID); aquí solo se decide qué y a quién.
 */
export function createPush({
  store,
  nowIso,
  today,
  parse,
  locale = async () => 'en',
}: PushContext) {
  const devices = () => store.pushDevices.list()

  /** Guarda (o refresca) la suscripción de este navegador. Volver a activar en el mismo dispositivo no duplica. */
  async function subscribe(input: PushSubscribeInput): Promise<PushDevice> {
    const data = parse(pushSubscribeInput, input)
    return store.pushDevices.upsert({
      endpoint: data.endpoint,
      p256dh: data.keys.p256dh,
      auth: data.keys.auth,
      userAgent: data.userAgent ?? null,
      label: data.label ?? null,
      lastSeenAt: nowIso(),
    })
  }

  /** Quita un dispositivo: deja de recibir avisos. «Deshacer» es `subscribe` con sus mismos datos (`restore`). */
  const unsubscribe = (id: string) => store.pushDevices.remove(id)

  /** Vuelve a guardar un dispositivo quitado, con sus claves y su nombre. */
  const restore = (device: PushDevice) =>
    subscribe({
      endpoint: device.endpoint,
      keys: { p256dh: device.p256dh, auth: device.auth },
      userAgent: device.userAgent,
      label: device.label,
    })

  /** Olvida una suscripción por su dirección: el navegador ya no la reconoce (404/410) o se cerró la sesión. */
  const forget = (endpoint: string) => store.pushDevices.removeEndpoint(endpoint)

  /**
   * Los avisos de cobro que tocan hoy y aún no se enviaron: uno por suscripción sin archivar cuyo próximo cobro está
   * dentro de sus días de aviso (`remind_days`), sin contar las ya vencidas (esas se ven en Inicio). La clave lleva la
   * fecha del cobro: tras «Apuntar» o «Saltar», el siguiente ciclo vuelve a avisar.
   */
  async function chargeAlerts(): Promise<PushAlert[]> {
    const t0 = today()
    const due = (await store.financeSubscriptions.list({}))
      .filter((s) => !s.archivedAt)
      .map((s) => ({ s, daysUntil: daysBetween(t0, s.nextDate) }))
      .filter(({ s, daysUntil }) => daysUntil >= 0 && daysUntil <= s.remindDays)
    if (!due.length) return []
    const lang = await locale()
    const t = PUSH_TEXT[lang]
    const alerts = due.map(({ s, daysUntil }) => ({
      key: `charge:${s.id}:${s.nextDate}`,
      title: t.chargeTitle,
      body: t.charge(whenText(daysUntil, lang), s.name, formatEuros(s.amount, lang)),
      url: SUBSCRIPTIONS_URL,
      tag: `charge:${s.id}`,
    }))
    const sent = new Set(await store.pushLog.sent(alerts.map((a) => a.key)))
    return alerts.filter((a) => !sent.has(a.key))
  }

  /** Apunta los avisos como enviados (tras entregarlos a algún dispositivo). */
  const markSent = (keys: string[]) => store.pushLog.record(keys)

  /**
   * Envía cada aviso a cada dispositivo. Los que respondan 404 o 410 se borran; un aviso queda apuntado como enviado
   * si llegó al menos a un dispositivo (si todos fallan, se reintenta en la siguiente pasada del cron).
   */
  async function deliver(alerts: PushAlert[], send: PushSender): Promise<PushSendSummary> {
    const summary: PushSendSummary = { sent: 0, removed: 0, failed: 0 }
    if (!alerts.length) return summary
    let targets = await devices()
    const delivered = new Set<string>()
    for (const { key, ...payload } of alerts) {
      const alive = []
      for (const device of targets) {
        // Segunda barrera contra SSRF: una fila escrita sin pasar por `subscribe` tampoco se envía; se borra.
        const status = isPushServiceUrl(device.endpoint)
          ? await send(device, payload).catch(() => 0)
          : 410
        if (isGone(status)) {
          await forget(device.endpoint)
          summary.removed++
          continue
        }
        alive.push(device)
        if (status >= 200 && status < 300) {
          summary.sent++
          if (key) delivered.add(key)
        } else summary.failed++
      }
      targets = alive
    }
    if (delivered.size) await markSent([...delivered])
    return summary
  }

  /** El aviso de prueba en el idioma de la cuenta: lo envía la Edge Function `push` (`/push/test`). */
  const testAlertForAccount = async () => testAlert(await locale())

  /** Aviso de prueba a todos tus dispositivos. Sin la función `push` (modo demo), no hay con qué enviarlo. */
  const canTest = () => Boolean(store.pushDelivery)
  async function test() {
    if (!store.pushDelivery) throw new Error('Los avisos de prueba solo salen con una cuenta')
    return store.pushDelivery.test()
  }

  return {
    devices,
    subscribe,
    unsubscribe,
    restore,
    forget,
    chargeAlerts,
    markSent,
    deliver,
    testAlert: testAlertForAccount,
    canTest,
    test,
  }
}
