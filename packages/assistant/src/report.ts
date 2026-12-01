import {
  type DataLocale,
  formatEuros,
  intlLocaleOf,
  type Muninn,
  type NewsDigest,
  type OverviewReport,
  type UpcomingCharge,
  withActor,
} from '@muninn/core'
import { languageName } from './prompt'
import type { ChatProvider } from './provider'

/**
 * Informe de la mañana (ADR-0043): lo que hay que saber al empezar el día, en Markdown. La parte con datos es fija y
 * se calcula sin modelo (se puede comprobar y no inventa nada); el modelo, si está, solo añade una entradilla.
 */

export interface MorningReportData {
  today: string
  /** Sin el módulo de tareas, `null`. */
  overview: OverviewReport | null
  /** Cobros de los próximos días (y vencidos); sin Finanzas, `null`. */
  charges: UpcomingCharge[] | null
  /** El resumen de noticias de hoy; sin Noticias o sin resumen, `null`. */
  digest: NewsDigest | null
  /** Cuándo se genera de verdad y a qué hora tocaba (HH:MM): si va tarde, se dice. */
  generatedAt: Date
  scheduledTime: string
  timeZone?: string
  /** El idioma de la cuenta: el del informe (ADR-0077, fase 5). Por defecto, español. */
  locale?: DataLocale
}

/** Los textos fijos del informe en cada idioma (ADR-0077, fase 5): la nota se guarda en el idioma de la cuenta. */
const REPORT_TEXT = {
  es: {
    title: 'Informe de la mañana',
    late: (at: string, scheduled: string) =>
      `_Hecho a las ${at}: a las ${scheduled} el ordenador estaba apagado o Muninn cerrado._`,
    done: (at: string, date: string) => `_Hecho a las ${at}, ${date}._`,
    tasks: 'Tareas',
    nothing: 'Nada para hoy ni vencido. Buen momento para adelantar algo.',
    overdue: 'Vencidas',
    since: (date: string) => `desde el ${date}`,
    dueToday: 'Para hoy',
    inProgress: 'En curso',
    charges: 'Cobros próximos',
    noCharges: 'Ningún cobro de suscripciones en los próximos días.',
    news: 'Noticias',
    when: (days: number) =>
      days < 0
        ? `vencido hace ${-days} ${days === -1 ? 'día' : 'días'}`
        : days === 0
          ? 'hoy'
          : days === 1
            ? 'mañana'
            : `en ${days} días`,
  },
  en: {
    title: 'Morning report',
    late: (at: string, scheduled: string) =>
      `_Made at ${at}: at ${scheduled} the computer was off or Muninn was closed._`,
    done: (at: string, date: string) => `_Made at ${at}, ${date}._`,
    tasks: 'Tasks',
    nothing: 'Nothing due today or overdue. A good moment to get ahead on something.',
    overdue: 'Overdue',
    since: (date: string) => `since ${date}`,
    dueToday: 'Due today',
    inProgress: 'In progress',
    charges: 'Upcoming charges',
    noCharges: 'No subscription charges in the next few days.',
    news: 'News',
    when: (days: number) =>
      days < 0
        ? `overdue by ${-days} ${days === -1 ? 'day' : 'days'}`
        : days === 0
          ? 'today'
          : days === 1
            ? 'tomorrow'
            : `in ${days} days`,
  },
} satisfies Record<DataLocale, unknown>

/** «08:30» en la zona del usuario (igual en los dos idiomas). */
export function clockOf(d: Date, timeZone?: string) {
  return new Intl.DateTimeFormat('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).format(d)
}

/** Minutos entre la hora a la que tocaba y la de verdad; positivo si va tarde. */
export function minutesLate(scheduled: string, actual: string) {
  const [sh = 0, sm = 0] = scheduled.split(':').map(Number)
  const [ah = 0, am = 0] = actual.split(':').map(Number)
  return ah * 60 + am - (sh * 60 + sm)
}

const atNoon = (iso: string) => new Date(`${iso}T12:00:00Z`)

/** «19 oct» / «19 Oct» de una fecha `AAAA-MM-DD`. */
export function shortDate(iso: string, locale: DataLocale = 'es') {
  return new Intl.DateTimeFormat(intlLocaleOf(locale), {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(atNoon(iso))
}

/** «jueves, 22 de octubre de 2026» / «Thursday 22 October 2026». */
function longDate(iso: string, locale: DataLocale) {
  return new Intl.DateTimeFormat(intlLocaleOf(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(atNoon(iso))
}

/** El título de la nota: «Informe de la mañana · jueves, 22 oct» / «Morning report · Thursday 22 Oct». */
export function reportTitle(today: string, locale: DataLocale = 'es') {
  const day = new Intl.DateTimeFormat(intlLocaleOf(locale), {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(atNoon(today))
  return `${REPORT_TEXT[locale].title} · ${day}`
}

/** El cuerpo del informe, solo con datos. Las secciones de módulos desactivados no salen. */
export function buildMorningReport(data: MorningReportData): string {
  const locale = data.locale ?? 'es'
  const t = REPORT_TEXT[locale]
  const out: string[] = []
  const at = clockOf(data.generatedAt, data.timeZone)
  const late = minutesLate(data.scheduledTime, at)
  out.push(late > 15 ? t.late(at, data.scheduledTime) : t.done(at, longDate(data.today, locale)))

  if (data.overview) {
    const o = data.overview
    out.push('', `## ${t.tasks}`)
    if (!o.dueToday.length && !o.overdue.length && !o.inProgress.length) {
      out.push(t.nothing)
    }
    if (o.overdue.length) {
      out.push('', `**${t.overdue} (${o.overdue.length})**`)
      for (const task of o.overdue.slice(0, 8))
        out.push(
          `- ${task.title} · ${task.projectName}${task.dueDate ? ` · ${t.since(shortDate(task.dueDate, locale))}` : ''}`,
        )
    }
    if (o.dueToday.length) {
      out.push('', `**${t.dueToday} (${o.dueToday.length})**`)
      for (const task of o.dueToday.slice(0, 8)) out.push(`- ${task.title} · ${task.projectName}`)
    }
    if (o.inProgress.length) {
      out.push('', `**${t.inProgress} (${o.inProgress.length})**`)
      for (const task of o.inProgress.slice(0, 5)) out.push(`- ${task.title} · ${task.projectName}`)
    }
  }

  if (data.charges) {
    out.push('', `## ${t.charges}`)
    if (!data.charges.length) out.push(t.noCharges)
    for (const c of data.charges)
      out.push(`- ${c.name} · ${formatEuros(c.amount, locale)} · ${t.when(c.daysUntil)}`)
  }

  if (data.digest) {
    out.push('', `## ${t.news}`, data.digest.content.trim())
  }
  return out.join('\n')
}

/**
 * Una entradilla de una o dos frases escrita por el modelo a partir del informe (sin herramientas). Si falla o tarda
 * más de `timeoutMs`, `null`: el informe sale igual, sin ella.
 */
export async function reportIntro(
  provider: ChatProvider,
  body: string,
  timeoutMs = 60_000,
  locale: DataLocale = 'es',
): Promise<string | null> {
  const signal = AbortSignal.timeout(timeoutMs)
  let text = ''
  try {
    for await (const chunk of provider.chat({
      signal,
      messages: [
        {
          role: 'system',
          content: `Eres Muninn, el asistente personal del usuario. Con su informe de la mañana, escribe UNA o DOS frases en ${languageName(locale)}, de tú, con lo más importante del día (lo urgente primero). Sin saludos largos ni listas, y sin inventar nada que no esté en el informe.`,
        },
        { role: 'user', content: body },
      ],
    })) {
      if (chunk.type === 'text') text += chunk.text
    }
  } catch {
    return null
  }
  const clean = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  return clean ? clean.slice(0, 500) : null
}

/**
 * Guarda el informe como **nota fijada** (se lee en cualquier dispositivo y la busca el MCP) con actor `assistant`, y
 * desfija el del día anterior para que solo quede arriba el último. Devuelve la nota.
 */
export async function saveMorningReport(
  app: Muninn,
  report: { title: string; content: string; previousNoteId?: string | null },
) {
  const assistant = withActor(app, 'assistant', { activityContext: () => ({ report: 'morning' }) })
  const note = await assistant.notes.create({
    title: report.title,
    content: report.content,
    pinned: true,
  })
  if (report.previousNoteId && report.previousNoteId !== note.id) {
    await assistant.notes.update(report.previousNoteId, { pinned: false }).catch(() => {})
  }
  return note
}
