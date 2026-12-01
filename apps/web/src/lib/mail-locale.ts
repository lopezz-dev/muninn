import type { Muninn } from '@muninn/core'
import type { SupabaseClient } from '@supabase/supabase-js'
import { currentLocale, i18n } from '../i18n'
import { browserLocale, isLocale } from '../i18n/locale'

/**
 * Lo que necesita el servidor para escribirte en tu idioma (ADR-0077, fase 5):
 * - `user_metadata.locale`: el idioma de la interfaz, que leen las plantillas de correo de Supabase Auth
 *   (`{{ .Data.locale }}`, en supabase/templates). Se pone al registrarse (`sendEmailCode`) y se actualiza aquí al entrar
 *   y al cambiar de idioma.
 * - `preferences.browserLocale`: el idioma del navegador la primera vez que entras (al registrarte, en las cuentas
 *   nuevas). Lo usa el servidor con el idioma en «automático» (`accountLocale` del core).
 * Si falla, no pasa nada: el servidor escribe en inglés y se reintenta en la siguiente entrada.
 */
export function connectServerLocale(
  client: SupabaseClient,
  m: Muninn,
  preferences: Record<string, unknown> | undefined,
): () => void {
  // Sin idioma guardado, `connectLocale` ya sube el de este dispositivo junto con `browserLocale` (`browserLocalePatch`):
  // dos escrituras a la vez de `preferences` se pisarían.
  if (preferences && preferences.locale != null && !isLocale(preferences.browserLocale)) {
    m.settings.update({ preferences: { browserLocale: browserLocale() } }).catch(() => {})
  }
  let sent: string | undefined
  const sync = async () => {
    const locale = currentLocale()
    if (locale === sent) return
    sent = locale
    try {
      const { data } = await client.auth.getSession()
      const user = data.session?.user
      if (!user || user.user_metadata?.locale === locale) return
      const { error } = await client.auth.updateUser({ data: { locale } })
      if (error) sent = undefined
    } catch {
      sent = undefined
    }
  }
  void sync()
  i18n.on('languageChanged', sync)
  return () => i18n.off('languageChanged', sync)
}

/** `browserLocale` para la primera escritura del idioma, si la cuenta aún no lo tiene. */
export const browserLocalePatch = (
  preferences: Record<string, unknown> | undefined,
): Record<string, string> =>
  preferences && !isLocale(preferences.browserLocale) ? { browserLocale: browserLocale() } : {}
