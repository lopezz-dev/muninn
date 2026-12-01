import { describe, expect, it } from 'vitest'
import {
  accountLocale,
  createMemoryStore,
  createMuninn,
  formatEuros,
  newsNoteContent,
  toDataLocale,
} from '../src'

describe('idioma de la cuenta (ADR-0077, fase 5)', () => {
  it('el elegido; con «automático», el del navegador con el que entró; si no, inglés', () => {
    expect(accountLocale({ locale: 'es' })).toBe('es')
    expect(accountLocale({ locale: 'en', browserLocale: 'es' })).toBe('en')
    expect(accountLocale({ locale: 'auto', browserLocale: 'es' })).toBe('es')
    expect(accountLocale({ browserLocale: 'es' })).toBe('es')
    expect(accountLocale({ locale: 'auto' })).toBe('en')
    expect(accountLocale({ locale: 'auto', browserLocale: 'fr' })).toBe('en')
    expect(accountLocale(undefined)).toBe('en')
  })

  it('toDataLocale: español si empieza por «es»', () => {
    expect(toDataLocale('es-ES')).toBe('es')
    expect(toDataLocale('ES')).toBe('es')
    expect(toDataLocale('en-GB')).toBe('en')
    expect(toDataLocale('auto')).toBe('en')
    expect(toDataLocale(null)).toBe('en')
  })

  it('settings.locale lee las preferencias de la cuenta', async () => {
    const app = createMuninn(createMemoryStore())
    expect(await app.settings.locale()).toBe('en')
    await app.settings.update({ preferences: { locale: 'auto', browserLocale: 'es' } })
    expect(await app.settings.locale()).toBe('es')
    await app.settings.update({ preferences: { locale: 'en' } })
    expect(await app.settings.locale()).toBe('en')
  })

  it('formatEuros en los dos idiomas', () => {
    expect(formatEuros(128430).replace(/\s/g, ' ')).toBe('1.284,30 €')
    expect(formatEuros(128430, 'es').replace(/\s/g, ' ')).toBe('1.284,30 €')
    expect(formatEuros(128430, 'en')).toBe('€1,284.30')
  })
})

describe('nota desde una noticia', () => {
  const item = { summary: 'Sale Tauri 3.', url: 'https://example.com/a' }

  it('resumen y enlace en el idioma de la cuenta', () => {
    expect(newsNoteContent(item, 'The Verge', 'es')).toBe(
      'Sale Tauri 3.\n\n[Leer en The Verge](https://example.com/a)',
    )
    expect(newsNoteContent(item, 'The Verge', 'en')).toBe(
      'Sale Tauri 3.\n\n[Read on The Verge](https://example.com/a)',
    )
  })

  it('sin resumen ni fuente', () => {
    expect(newsNoteContent({ summary: '', url: 'https://x.dev' }, undefined, 'es')).toBe(
      '[Leer en la fuente](https://x.dev)',
    )
    expect(newsNoteContent({ summary: '', url: 'https://x.dev' }, null)).toBe(
      '[Read on the source](https://x.dev)',
    )
  })
})
