import { useEffect, useState } from 'react'

/** Hueco máximo que se tiene en cuenta: la barra de estado más alta de un iPhone (62 pt) con margen. */
const MAX_GAP = 80

interface Sizes {
  innerWidth: number
  innerHeight: number
  /** Alto de `visualViewport`, si lo hay. */
  visualHeight?: number
  screenWidth: number
  screenHeight: number
}

/** Alto de la pantalla y cuánto le falta al visor para llenarla; `null` si no es la app a pantalla completa. */
export function screenFit(s: Sizes): { screen: number; gap: number } | null {
  const portrait = s.innerHeight >= s.innerWidth
  // iOS no gira `screen`: el lado que toca se elige por la orientación.
  const screen = portrait
    ? Math.max(s.screenWidth, s.screenHeight)
    : Math.min(s.screenWidth, s.screenHeight)
  const gap = Math.round(screen - Math.max(s.innerHeight, s.visualHeight ?? 0))
  return gap >= 0 && gap <= MAX_GAP ? { screen, gap } : null
}

/**
 * App instalada en iOS (`navigator.standalone`): a veces, al abrirla, el visor mide la pantalla menos la barra de estado.
 * Lo que queda por debajo **no se pinta**, así que nada se puede bajar ahí. iOS lo corrige cuando la página es más alta que
 * el visor: `--screen-h` da al shell el alto de la pantalla (con el visor bien no añade scroll, porque miden lo mismo).
 * Devuelve el hueco que quede, para no sumar márgenes de más. iOS no avisa siempre con `resize`: se mide también al cambiar
 * de pantalla, al volver a la app y un poco después. Ver docs/gotchas/web.md.
 */
export function useStandaloneViewport(resetKey: string) {
  const [gap, setGap] = useState(0)
  useEffect(() => {
    void resetKey
    if ((navigator as { standalone?: boolean }).standalone !== true) return
    const root = document.documentElement
    const measure = () => {
      const fit = screenFit({
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        visualHeight: window.visualViewport?.height,
        screenWidth: window.screen.width,
        screenHeight: window.screen.height,
      })
      if (fit) root.style.setProperty('--screen-h', `${fit.screen}px`)
      else root.style.removeProperty('--screen-h')
      setGap(fit?.gap ?? 0)
    }
    measure()
    const timers = [250, 1000].map((ms) => setTimeout(measure, ms))
    const onVisible = () => {
      if (document.visibilityState === 'visible') measure()
    }
    window.addEventListener('resize', measure)
    window.addEventListener('pageshow', measure)
    window.visualViewport?.addEventListener('resize', measure)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      for (const t of timers) clearTimeout(t)
      window.removeEventListener('resize', measure)
      window.removeEventListener('pageshow', measure)
      window.visualViewport?.removeEventListener('resize', measure)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [resetKey])
  return gap
}
