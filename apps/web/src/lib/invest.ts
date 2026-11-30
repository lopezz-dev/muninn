import { FX_ONE } from '@muninn/core'
import { intlLocale, t as tr } from '../i18n'
import { amountText } from './finance'

/** Formatos de Inversiones (ADR-0086): participaciones y precios en millonésimas, importes en centésimas de su divisa. */

const plain = (s: string) => s.replace(/ | /g, ' ')

/** Centésimas de `currency` → «1.284,30 $». En euros, como el resto de Finanzas. */
export function moneyIn(cents: number, currency: string) {
  if (currency === 'EUR') return amountText(cents, 'none')
  try {
    return plain(
      new Intl.NumberFormat(intlLocale(), {
        style: 'currency',
        currency,
        useGrouping: 'always',
      }).format(cents / 100),
    )
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`
  }
}

/** Precio en millonésimas → «727,50 €» (con hasta 4 decimales si hacen falta: «0,8917 €»). */
export function priceText(millionths: number, currency: string) {
  const value = millionths / FX_ONE
  const decimals = value < 10 && Math.round(value * 100) !== value * 100 ? 4 : 2
  try {
    return plain(
      new Intl.NumberFormat(intlLocale(), {
        style: 'currency',
        currency,
        minimumFractionDigits: 2,
        maximumFractionDigits: decimals,
        useGrouping: 'always',
      }).format(value),
    )
  } catch {
    return `${value} ${currency}`
  }
}

/** Participaciones en millonésimas → «1,3629» (hasta 6 decimales, sin ceros de sobra). */
export const quantityText = (millionths: number) =>
  plain(
    new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 6, useGrouping: 'always' }).format(
      millionths / FX_ONE,
    ),
  )

/** Porcentaje con `digits` decimales: «2,47 %» (las inversiones se mueven por décimas, no por puntos). */
export const pctText = (ratio: number, digits = 2) =>
  plain(
    new Intl.NumberFormat(intlLocale(), {
      style: 'percent',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(ratio),
  )

/** «+2,47 %» con signo (o «—» sin dato). */
export function signedPct(ratio: number | null) {
  if (ratio === null) return '—'
  const rounded = Math.round(ratio * 10_000) / 10_000
  if (rounded === 0) return pctText(0)
  return `${rounded > 0 ? '+' : '−'}${pctText(Math.abs(rounded))}`
}

/** Clase de color de una ganancia o una pérdida. */
export const toneOf = (n: number) =>
  n > 0 ? 'text-success' : n < 0 ? 'text-danger' : 'text-fg-muted'

/** Colores de la paleta para las divisas y los instrumentos, en orden. */
export const SERIES_COLORS = ['blue', 'teal', 'pink', 'amber', 'violet', 'green', 'gray'] as const

/**
 * Nombre de una divisa en el idioma de la interfaz: «Dólar estadounidense (USD)» para una lista y, con `inline`,
 * «dólar estadounidense» para dentro de una frase. El código si el navegador no lo sabe.
 */
export function currencyName(code: string, { inline = false }: { inline?: boolean } = {}) {
  try {
    const name = new Intl.DisplayNames([intlLocale()], { type: 'currency' }).of(code)
    if (!name || name === code) return code
    return inline ? name : `${name.charAt(0).toUpperCase()}${name.slice(1)} (${code})`
  } catch {
    return code
  }
}

/** «hoy · cierre del 10 nov» o «sin precios todavía». */
export function priceDateText(date: string | null) {
  if (!date) return tr('invest.noPrices', { ns: 'finance' })
  const d = new Date(`${date}T00:00:00Z`)
  const day = new Intl.DateTimeFormat(intlLocale(), {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(d)
  return tr('invest.closeOf', { ns: 'finance', date: day })
}
