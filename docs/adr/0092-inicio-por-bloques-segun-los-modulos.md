# ADR-0092: Inicio se compone de bloques, y cada módulo activo aporta los suyos

- **Estado:** Propuesto
- **Fecha:** 2026-12-22
- **Área:** web
- **Reemplaza a:** en parte a [ADR-0028](0028-modulos-activables-solo-en-la-interfaz.md) (solo la consecuencia «Inicio, con `tasks` desactivado, es
  una pantalla casi vacía»). Todo lo demás del ADR-0028 sigue vigente

## Contexto

Inicio está escrito alrededor de los proyectos. De los módulos solo mira `finance`, para «Próximos cobros»; las tareas, los proyectos,
la semana y el botón «Nueva tarea» salen siempre. Quien usa Muninn solo para sus finanzas entra y lee «Empieza por un proyecto», de un
módulo que tiene apagado. Ya hay una persona usándolo así, desde el teléfono.

El ADR-0028 lo asumía «hasta tener widgets configurables». Esos widgets siguen en el backlog, y no hace falta esperarlos para que
Inicio hable de lo que cada uno usa.

## Decisión

- **Inicio es una lista de bloques, y cada bloque declara su módulo** (como `SECTION_MODULE` en `shell/nav.ts`). Un bloque de un módulo
  apagado ni se pinta **ni pide sus datos**.
- **Lo que aporta cada módulo:**

  | Módulo | Bloques | Acción de crear |
  |---|---|---|
  | `tasks` | Los de hoy: cifras, Mis tareas, En curso, Próximos días, Proyectos, Últimos 7 días | Nueva tarea |
  | `finance` | Este mes (lo que te quedas de la nómina), Próximos cobros, Últimos movimientos | Nuevo movimiento |
  | `notes` | Notas: las fijadas y las últimas que has tocado | Nueva nota |
  | `news` | Noticias: los tres titulares más recientes | — |
  | `github` | Ninguno por ahora: sus tareas ya salen en los bloques de `tasks` | — |

- **El orden es fijo:** primero lo que pide algo de ti (Próximos cobros); después, el bloque **principal** de cada módulo (Mis tareas
  con sus cifras, Este mes, Notas) y, al final, los secundarios (En curso, Próximos días, Proyectos, Últimos 7 días, Noticias). Así, en
  el teléfono, ningún módulo queda debajo de las seis tarjetas de otro.
- **Con un solo módulo, sus bloques llenan la pantalla; con varios, `finance` y `notes` se resumen** para que las tareas sigan siendo lo
  primero: «Este mes» se queda en la cifra y su barra, y Últimos movimientos no sale. Es la misma pieza con dos tamaños.
- **El botón principal crea en el primer módulo activo con acción**, en ese mismo orden. Con varios, el resto sigue a un toque en su
  sección. Sin ninguno, no hay botón de crear.
- **La frase bajo el saludo** también sale de ese primer módulo: «2 tareas para hoy» o «2 cobros en los próximos días».
- **Los estados vacíos son de cada bloque.** «Empieza por un proyecto» solo sale con `tasks` activo. Sin ningún módulo que aporte
  bloques, Inicio invita a elegirlos en Ajustes › Módulos.
- **Mientras no se sepa qué módulos hay (`null`), Inicio enseña el esqueleto**, no todos los bloques: aquí enseñarlo todo sería un
  parpadeo de contenido ajeno. El resto del shell sigue como dice el ADR-0028.
- **Las cifras son las de su pantalla.** «Este mes» sale del informe del mes de `m.finance` ([ADR-0091](0091-reparto-de-la-nomina-y-devoluciones.md));
  Inicio no calcula nada propio.
- El código se parte en `screens/inicio/`, un fichero por módulo. Los bloques que no son de `tasks` se cargan en diferido.

## Alternativas consideradas

- **Esperar a los widgets configurables:** resuelven esto y más, pero obligan a configurar para que la pantalla tenga sentido. Con buenos
  valores por defecto casi nadie tendrá que tocarlos. Estos bloques son su base: solo faltaría guardar el orden y lo que ocultas.
- **Entrar directamente en el único módulo activo:** Inicio desaparecería como sitio y cambiaría de comportamiento al activar otro.
- **Pantallas de Inicio distintas según el caso** (una de finanzas, una de proyectos): con cinco módulos hay demasiadas combinaciones.
- **Una fila de tarjetas iguales, una por módulo:** ordenada, pero todas dirían poco y las tareas perderían el sitio que tienen.
- **Un menú de crear con todas las acciones:** añade un toque a lo que se hace a diario.

## Consecuencias

- Positivas: Inicio sirve desde el primer día a quien usa un solo módulo; un módulo nuevo entra añadiendo su bloque; menos consultas
  para quien tiene módulos apagados.
- Negativas / costes:
  - **Quien tenga Finanzas activo verá dinero al abrir la app**, también con gente delante. Hoy no hay modo de ocultar importes; si
    molesta, será una función de toda la app y no de Inicio.
  - Hay más combinaciones que probar: solo finanzas, solo notas, solo tareas, varias y ninguna, en los tres tamaños del
    [ADR-0054](0054-shell-responsive-en-tres-tamanos.md).
  - En el ordenador, la rejilla que cabe en la ventana ([ADR-0050](0050-scroll-dentro-de-la-pantalla-en-escritorio.md)) gana una fila si hay
    varios módulos: con ventanas bajas hará scroll `<main>`, que es lo previsto.
- Fuera de este ADR: ordenar u ocultar bloques, y los widgets de otras pestañas.
- Relacionado: `apps/web/src/screens/Inicio.tsx`, `apps/web/src/lib/modules.ts`, `apps/web/src/screens/finanzas/PlanPanel.tsx`. El
  aspecto se decide en el lienzo, no aquí.
