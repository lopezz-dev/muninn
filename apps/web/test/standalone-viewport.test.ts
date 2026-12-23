import { describe, expect, it } from 'vitest'
import { screenFit } from '../src/lib/standalone-viewport'

const iphone = { innerWidth: 440, screenWidth: 440, screenHeight: 956 }

describe('screenFit (app instalada en el iPhone)', () => {
  it('mide el hueco cuando el visor sale sin la barra de estado', () => {
    expect(screenFit({ ...iphone, innerHeight: 894 })).toEqual({ screen: 956, gap: 62 })
  })
  it('sin hueco cuando el visor llena la pantalla, por innerHeight o por visualViewport', () => {
    expect(screenFit({ ...iphone, innerHeight: 956 })).toEqual({ screen: 956, gap: 0 })
    expect(screenFit({ ...iphone, innerHeight: 894, visualHeight: 956 })?.gap).toBe(0)
  })
  it('en horizontal compara con el lado corto', () => {
    expect(screenFit({ ...iphone, innerWidth: 956, innerHeight: 440 })).toEqual({
      screen: 440,
      gap: 0,
    })
  })
  it('una ventana mucho más baja (teclado, pantalla partida) no cuenta', () => {
    expect(screenFit({ ...iphone, innerHeight: 600 })).toBeNull()
  })
})
