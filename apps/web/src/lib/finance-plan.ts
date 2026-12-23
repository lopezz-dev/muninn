import type { MonthPlan, PlanGroup, SavePlanInput } from '@muninn/core'
import { currentLocale } from '../i18n'
import { amountText, monthLabel, percentText } from './finance'

/** Lógica pura del reparto de la nómina (ADR-0091): lo que enseñan el Resumen y el editor del plan. Con tests. */

/** Euros redondos para leer de un vistazo («1.100 €»); por debajo de uno, con céntimos. Siempre sin signo. */
export function eurosText(cents: number) {
  const abs = Math.abs(cents)
  const exact = amountText(abs, 'none')
  if (abs > 0 && abs < 100) return exact
  return amountText(Math.round(abs / 100) * 100, 'none').replace(/[.,]00(?!\d)/, '')
}

/** Un mes dentro de una frase: en español va en minúscula. */
export const monthInText = (month: string) =>
  currentLocale() === 'es' ? monthLabel(month).toLowerCase() : monthLabel(month)

/** Puntos enteros de una parte de la nómina: lo mismo que se lee en pantalla. */
export const points = (share: number) => Math.round(share * 100) || 0

/** «55 %», y «−12 %» con el signo menos de verdad. */
export function shareText(share: number) {
  const pct = points(share)
  return `${pct < 0 ? '−' : ''}${percentText(Math.abs(pct) / 100)}`
}

/** Los trozos de la barra apilada, de 0 a 1. Si gastas más que la nómina, el total es el gasto y no queda nada. */
export function planSegments(
  plan: MonthPlan,
): { key: string; color: string | null; part: number }[] {
  const total = Math.max(plan.base ?? 0, plan.cost)
  if (total <= 0) return []
  const out: { key: string; color: string | null; part: number }[] = plan.groups
    .filter((g) => g.amount > 0)
    .map((g) => ({ key: g.groupId ?? 'none', color: g.color, part: g.amount / total }))
  const keep = plan.keep?.amount ?? 0
  if (keep > 0) out.push({ key: 'keep', color: null, part: keep / total })
  return out
}

/** Escala común de las barras de los grupos: caben el mayor gasto y el mayor objetivo, con algo de aire. */
export const meterMax = (groups: PlanGroup[]) =>
  Math.max(0.1, ...groups.flatMap((g) => [g.share ?? 0, (g.target ?? 0) / 100])) * 1.25

/** Los grupos en los que te pasas, primero: es lo que hay que ver si no caben todos. El resto, en el orden del plan. */
export const byUrgency = (groups: PlanGroup[]) =>
  [...groups].sort((a, b) => Number((b.left ?? 0) < 0) - Number((a.left ?? 0) < 0))

export type OverviewSize = 'phone' | 'tablet' | 'desktop'

/**
 * Cuántas filas enseña la lista del Resumen para que la pantalla quepa entera (ADR-0092). Cada aviso y cada línea de más
 * le quita una. En el ordenador no se calcula: se mide lo que cabe (`useFit`).
 */
export function overviewRows(state: {
  size: 'phone' | 'tablet'
  /** Avisos de «Pendiente» que se enseñan. */
  notices: number
  hasPlan: boolean
  /** La nómina es estimada: una línea más bajo la barra. */
  estimated: boolean
  /** Has gastado más que la nómina: su frase baja a otra línea. */
  overspent: boolean
  /** No hay ninguna nómina: en vez de la cifra salen un texto y un botón. */
  noSalary: boolean
  /** Teléfono de menos de 900 px: la barra de estado y la de gestos del iPhone se comen una fila. */
  short?: boolean
}) {
  const most = state.size === 'phone' ? 7 : 9
  const taken =
    state.notices +
    (state.hasPlan ? 0 : 1) +
    (state.estimated ? 1 : 0) +
    (state.overspent ? 1 : 0) +
    (state.noSalary ? 2 : 0) +
    (state.short ? 1 : 0)
  return Math.max(2, most - taken)
}

// ─── Editor del plan ─────────────────────────────────────────────────────────

export interface DraftGroup {
  /** Clave de React; el `id` solo lo tienen los ya guardados. */
  key: string
  id?: string
  name: string
  color: string
  targetPct: number
  categoryIds: string[]
}

export const draftTotal = (groups: DraftGroup[]) => groups.reduce((s, g) => s + g.targetPct, 0)

/** Sube o baja un objetivo sin bajar de 0 ni pasar de 100 entre todos. */
export function stepTarget(groups: DraftGroup[], key: string, delta: number): DraftGroup[] {
  const room = 100 - draftTotal(groups)
  return groups.map((g) =>
    g.key === key
      ? { ...g, targetPct: Math.max(0, g.targetPct + Math.min(delta, Math.max(0, room))) }
      : g,
  )
}

/** Pone o quita una categoría de un grupo. Está como mucho en uno: al ponerla, sale del que la tenía. */
export function toggleCategory(groups: DraftGroup[], key: string, categoryId: string) {
  const had = groups.find((g) => g.key === key)?.categoryIds.includes(categoryId)
  return groups.map((g) => {
    const rest = g.categoryIds.filter((c) => c !== categoryId)
    return { ...g, categoryIds: g.key === key && !had ? [...rest, categoryId] : rest }
  })
}

export const draftInput = (groups: DraftGroup[]): SavePlanInput => ({
  groups: groups.map((g) => ({
    id: g.id,
    name: g.name.trim(),
    color: g.color as NonNullable<SavePlanInput['groups'][number]['color']>,
    targetPct: g.targetPct,
    categoryIds: g.categoryIds,
  })),
})
