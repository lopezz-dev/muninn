import type { Muninn } from '@muninn/core'
import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '../src/i18n'
import { browserLocalePatch, connectServerLocale } from '../src/lib/mail-locale'

/** Un cliente de Supabase con lo justo: la sesión (con `user_metadata.locale`) y `updateUser`. */
function fakeClient(locale?: string) {
  const updateUser = vi.fn(async (_: { data: { locale: string } }) => ({ error: null }))
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { user_metadata: locale ? { locale } : {} } } },
      }),
      updateUser,
    },
  } as unknown as SupabaseClient
  return { client, updateUser }
}

function fakeMuninn() {
  const update = vi.fn(async () => ({}))
  return { m: { settings: { update } } as unknown as Muninn, update }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('el idioma de la cuenta para el servidor (ADR-0077, fase 5)', () => {
  afterEach(() => i18n.changeLanguage('es'))

  it('pone el idioma en user_metadata (correos de Supabase) y lo sigue al cambiar', async () => {
    const { client, updateUser } = fakeClient('en')
    const { m } = fakeMuninn()
    const stop = connectServerLocale(client, m, { locale: 'es', browserLocale: 'es' })
    await flush()
    expect(updateUser).toHaveBeenLastCalledWith({ data: { locale: 'es' } })
    await i18n.changeLanguage('en')
    await flush()
    // La sesión del cliente falso sigue diciendo «en»: no hace falta escribir.
    expect(updateUser).toHaveBeenCalledTimes(1)
    stop()
    await i18n.changeLanguage('es')
    await flush()
    expect(updateUser).toHaveBeenCalledTimes(1)
  })

  it('no escribe si ya está al día', async () => {
    const { client, updateUser } = fakeClient('es')
    const stop = connectServerLocale(client, fakeMuninn().m, { locale: 'es', browserLocale: 'es' })
    await flush()
    expect(updateUser).not.toHaveBeenCalled()
    stop()
  })

  it('apunta el idioma del navegador una sola vez', async () => {
    const { client } = fakeClient('es')
    const { m, update } = fakeMuninn()
    connectServerLocale(client, m, { locale: 'es' })()
    expect(update).toHaveBeenCalledWith({
      preferences: { browserLocale: expect.stringMatching(/^(en|es)$/) },
    })
    // Sin idioma guardado, va con la primera escritura del idioma (`connectLocale`), no aparte.
    update.mockClear()
    connectServerLocale(client, m, {})()
    expect(update).not.toHaveBeenCalled()
    expect(browserLocalePatch({})).toEqual({ browserLocale: expect.stringMatching(/^(en|es)$/) })
    expect(browserLocalePatch({ browserLocale: 'es' })).toEqual({})
    expect(browserLocalePatch(undefined)).toEqual({})
  })
})
