import { type DataLocale, isDataLocale } from './defaults'

/**
 * El idioma de la cuenta para lo que sale del servidor o del core sin pasar por la interfaz (ADR-0077, fase 5): avisos
 * push, el aviso de dispositivo nuevo, la nota de una noticia, el informe de la mañana, lo que escribe el asistente.
 *
 * - `preferences.locale` si es `en` o `es`.
 * - Con «automático» (`auto` o sin elegir), `preferences.browserLocale`: el idioma del navegador que la app apunta la
 *   primera vez que entra en la cuenta (al registrarse, en las cuentas nuevas).
 * - Si no, inglés.
 */
export function accountLocale(preferences: Record<string, unknown> | null | undefined): DataLocale {
  const chosen = preferences?.locale
  if (isDataLocale(chosen)) return chosen
  const browser = preferences?.browserLocale
  return isDataLocale(browser) ? browser : 'en'
}

/** Un idioma cualquiera («es-ES», «ES», `null`) a uno de los de Muninn: español si empieza por `es`, si no inglés. */
export const toDataLocale = (value: string | null | undefined): DataLocale =>
  value?.toLowerCase().startsWith('es') ? 'es' : 'en'

/** El `Intl` de cada idioma: `es-ES` y, para el inglés, `en-GB` (día antes que el mes, como el aviso por correo). */
export const intlLocaleOf = (locale: DataLocale) => (locale === 'es' ? 'es-ES' : 'en-GB')
