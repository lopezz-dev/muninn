# ADR-0093: En el teléfono, los menús y los selectores se abren como hoja inferior

- **Estado:** Aceptado
- **Fecha:** 2026-12-23
- **Área:** ui, web
- **Reemplaza a:** —

## Contexto

Los formularios ya son hojas inferiores en el teléfono (`FormSheet`), pero lo que se abre desde ellos no: los desplegables, los menús «⋯»
y el selector de mes flotan junto a su botón, con filas de 32 px y a veces pegados al borde. Hay más de 40 usos repartidos por la app.

## Decisión

- Por debajo de 768 px, `MenuContent`, `MenuSubContent` y `PopoverContent` de `@muninn/ui` salen como **hoja inferior**: a todo el ancho,
  con filas de 48 px, un alto máximo del 75 % de la pantalla y scroll dentro. Desde 768 px siguen junto a su botón.
- Se cierran como las demás hojas: tocando fuera o arrastrando el asa. No llevan botón de cerrar.
- **Es la misma primitiva de Radix**, no un diálogo: conserva teclado, foco, roles y capas (sobre un formulario se cierra solo la de
  arriba). Lo único que cambia es la posición, que anula una regla de `theme.css` por el atributo `data-floating-sheet`.
- `title` en `MenuContent` y `MenuSubContent` dice qué se elige, porque la hoja puede tapar el botón. `SelectMenu` ya lo pone.
- **Excepciones:** el menú de un enlace externo usa `anchored` y sigue junto al enlace ([ADR-0073](0073-menu-de-enlace-externo-en-tactil.md)).
  Los campos de fecha siguen abriendo el selector del sistema en táctil ([ADR-0049](0049-calendario-propio-con-raton-nativo-en-tactil.md)).

## Alternativas consideradas

- **Cambiar de `DropdownMenu` a `Dialog` según el ancho:** dos árboles distintos para lo mismo, habría que rehacer a mano el teclado y los
  submenús, y las pantallas con menús cargarían también el otro.
- **Una hoja propia en cada pantalla:** más de 40 sitios que mantener iguales.
- **Solo filas más altas, sin hoja:** seguirían lejos del pulgar y saliéndose por los bordes.

## Consecuencias

- Positivas: un menú nuevo sale bien en el teléfono sin hacer nada.
- Negativas / costes: depende de `data-radix-popper-content-wrapper`, un atributo interno de Radix; al actualizarlo hay que mirar un menú en
  el teléfono. Los submenús tapan a su menú y se cierran con él.
- Relacionado: [gotchas/ui](../gotchas/ui.md), `packages/ui/src/components/floating-sheet.tsx`, `sheet-handle.tsx`.
