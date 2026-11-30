# ADR-0088: Iconos Lucide en lugar de Phosphor

- **Estado:** Propuesto
- **Fecha:** 2026-11-30
- **Área:** ui
- **Reemplaza a:** la parte de iconos de [ADR-0016](0016-iconos-phosphor-y-geist.md) (la fuente Geist no cambia) y
  [ADR-0058](0058-iconos-generados-con-los-grosores-que-se-usan.md) entero

## Contexto

Muninn usa Phosphor desde el ADR-0016, elegido por sus grosores. Para no cargar los seis grosores de cada icono, el ADR-0058
añadió un generador (`packages/ui/scripts/build-icons.ts`) que copia solo `regular` y `bold` a `icons.generated.ts` y
`screen-icons.generated.ts`. Eso obliga a regenerar cada vez que se añade un icono, y tiene un test que falla si se olvida.

Alex pide migrar a **Lucide** (30-11-2026). Con el estilo nuevo (ADR-0087: píldoras, cápsula, radios grandes) busca un trazo más
redondeado y más reconocible, el de las apps que toma como referencia. Lucide era la alternativa que descartó el ADR-0016 por tener
un solo grosor, y el ADR-0058 decía que no se reabría. Este ADR la reabre a petición de Alex.

Lo que hoy usa la app: ~60 iconos de interfaz y 24 de pantalla, todos en `regular`, `bold` en 13 sitios (pestaña activa, `notify`,
checks), `fill` en 2 (nota fijada) y `thin` en 1.

## Decisión

- **Iconos: Lucide** (`lucide-react`, versión exacta fijada en `packages/ui`). Cada icono es su propio módulo ESM: el bundler solo
  mete los que se importan, sin generador.
- **La API no cambia:** la app sigue usando `icons` / `<Icon name="…" />` de `@muninn/ui` con los mismos nombres semánticos. Solo
  cambian `icons.tsx` y `screen-icons.tsx`. Ningún fichero fuera de `packages/ui` importa `lucide-react` (gotcha de ui).
- **Grosores como trazo:** `weight` se mantiene en la API y se traduce a `strokeWidth`. `regular` = 1,75, `bold` = 2,5, `thin` =
  1,25. Con `absoluteStrokeWidth` para que el trazo no engorde al crecer el icono. `fill` rellena el trazo con `currentColor` en los
  iconos donde tenga sentido (la chincheta); en el resto se pinta el `bold`.
- **Iconos de marca** (GitHub): Lucide ya no los incluye. Van como SVG propio en `packages/ui`, con la misma interfaz que el resto.
- **Valores por defecto:** 16 px y `regular`, como ahora, con un contexto propio en lugar del `IconContext` de Phosphor.
- **Se retiran** el generador, los dos `*.generated.ts`, su test de sincronización y la dependencia `@phosphor-icons/react`.

## Alternativas consideradas

- **Seguir con Phosphor:** cumple, pero Alex quiere el trazo de Lucide para el estilo nuevo.
- **Lucide con un solo grosor fijo:** más sencillo, pero se perdería el énfasis de la pestaña activa y de los checks, que hoy da
  `bold`. `strokeWidth` lo cubre sin coste.
- **Mezclar las dos librerías durante la migración:** dos estilos de trazo a la vez en pantalla y dos dependencias. Se migra de una
  vez, en una sola PR, porque todo pasa por `icons.tsx`.
- **Tabler:** estilo parecido a Lucide y con grosores, pero comunidad y ritmo de mantenimiento menores.

## Consecuencias

- Positivas: añadir un icono es importarlo y nombrarlo (sin regenerar); menos código propio en `packages/ui`; trazo coherente con
  el estilo nuevo.
- Negativas / costes:
  - Hay que elegir equivalencias para ~85 iconos y revisar que se entiendan igual (sobre todo `projects`, `more`, `agent`,
    `finance`). Repaso visual de todas las pantallas en la demo, en el ordenador y en el teléfono.
  - El peso del JS de arranque hay que medirlo antes y después (ADR-0058 lo dejó en 532,8 kB); si sube, se explica en la PR.
  - El lienzo «Muninn — Inversiones» y los demás dibujan iconos a mano: no se tocan, son referencia.
  - `fill` deja de existir como grosor real: solo los iconos marcados lo rellenan.
- Relacionado: ADR-0016, ADR-0058, ADR-0087, `packages/ui/src/icons.tsx`, `packages/ui/src/screen-icons.tsx`,
  [gotchas/ui](../gotchas/ui.md) («Iconos: importar siempre desde `@muninn/ui`»).
