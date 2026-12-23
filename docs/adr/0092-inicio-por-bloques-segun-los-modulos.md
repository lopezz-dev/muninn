# ADR-0092: Inicio se compone de bloques, y cada módulo activo aporta los suyos

- **Estado:** Aceptado
- **Fecha:** 2026-12-22
- **Área:** web
- **Reemplaza a:** en parte a [ADR-0028](0028-modulos-activables-solo-en-la-interfaz.md) (solo la consecuencia «Inicio, con `tasks` desactivado, es
  una pantalla casi vacía»). Todo lo demás del ADR-0028 sigue vigente
- **Amplía a:** [ADR-0050](0050-scroll-dentro-de-la-pantalla-en-escritorio.md): los paneles también caben en el teléfono

## Contexto

Inicio está escrito alrededor de los proyectos. De los módulos solo mira `finance`, para «Próximos cobros»; las tareas, los proyectos,
la semana y el botón «Nueva tarea» salen siempre. Quien usa Muninn solo para sus finanzas entra y lee «Empieza por un proyecto», de un
módulo que tiene apagado. Ya hay una persona usándolo así, desde el teléfono.

El ADR-0028 lo asumía «hasta tener widgets configurables». Esos widgets siguen en el backlog, y no hace falta esperarlos para que
Inicio hable de lo que cada uno usa.

Y una regla que pidió Alex al ver el primer diseño, que en el teléfono medía más de dos pantallas: **un panel se mira de un vistazo**. Lo
que queda bajo el scroll es como si no estuviera.

## Decisión

### Un panel cabe en una pantalla

Vale para Inicio y para cualquier panel de resumen que se haga o se rehaga; las listas (movimientos, notas, un tablero) no son paneles.

- **Medidas de referencia:** cabe entero, sin scroll, en un teléfono de 390 × 844 y en una ventana de 1280 × 720. En pantallas más
  pequeñas, o con la letra ampliada, hace scroll como cualquier otra pantalla: nunca se corta nada.
- **Los bloques no crecen con los datos.** Cada uno enseña las filas que le caben, las más urgentes primero, y dice cuántas hay si se
  deja alguna («Ver las 5»). Tampoco hace scroll por dentro: esconde igual.
- **Si no cabe todo, sobran bloques, no falta sitio.** En el teléfono se quedan fuera los secundarios que ya están a un toque en su
  sección.

### Inicio por bloques

- **Inicio es una lista de bloques, y cada bloque declara su módulo** (como `SECTION_MODULE` en `shell/nav.ts`). Un bloque de un módulo
  apagado ni se pinta **ni pide sus datos**.
- **Lo que aporta cada módulo:**

  | Módulo | Bloques | Acción de crear |
  |---|---|---|
  | `tasks` | Mis tareas, En curso, Próximos días, Proyectos, Últimos 7 días | Nueva tarea |
  | `finance` | Este mes (lo que te quedas de la nómina), Próximos cobros, Últimos movimientos | Nuevo movimiento |
  | `notes` | Notas: las fijadas y las últimas que has tocado | Nueva nota |
  | `news` | Noticias: los tres titulares más recientes | — |
  | `github` | Ninguno por ahora: sus tareas ya salen en los bloques de `tasks` | — |

- **El orden es fijo:** primero lo que pide algo de ti (Próximos cobros); después, el bloque **principal** de cada módulo (Mis tareas,
  Este mes, Notas) y, al final, los secundarios (En curso, Próximos días, Proyectos, Últimos 7 días, Noticias).
- **En el teléfono, con varios módulos:** el próximo cobro en una línea, Mis tareas, Este mes y Notas a media anchura, y En curso si
  cabe. Los demás secundarios no salen.
- **En el ordenador, con varios módulos,** todos los bloques en una rejilla de cuatro columnas y tres filas; Mis tareas ocupa cuatro
  celdas.
- **La franja de cifras desaparece:** lo de hoy y lo vencido ya lo dice la frase bajo el saludo.
- **«Saltar» un cobro** pasa al detalle de la suscripción; en Inicio queda «Apuntar», que es lo habitual.
- **El primer módulo activo sale en grande y los demás se resumen.** Con tareas y finanzas, las tareas siguen siendo lo primero: «Este mes» se queda en la cifra y su barra, y Últimos movimientos no sale. Sin tareas, manda Finanzas. Es la misma pieza con dos tamaños.
- **El botón principal crea en el primer módulo activo con acción**, en ese mismo orden. Con varios, el resto sigue a un toque en su
  sección. Sin ninguno, no hay botón de crear.
- **La frase bajo el saludo** también sale de ese primer módulo: «2 tareas para hoy» o «2 cobros en los próximos días».
- **Los estados vacíos son de cada bloque.** «Empieza por un proyecto» solo sale con `tasks` activo. Sin ningún módulo que aporte
  bloques, Inicio invita a elegirlos en Ajustes › Módulos.
- **Mientras no se sepa qué módulos hay (`null`), Inicio enseña el esqueleto**, no todos los bloques: aquí enseñarlo todo sería un
  parpadeo de contenido ajeno. El resto del shell sigue como dice el ADR-0028.
- **Las cifras son las de su pantalla.** «Este mes» sale del informe del mes de `m.finance` ([ADR-0091](0091-reparto-de-la-nomina-y-devoluciones.md));
  Inicio no calcula nada propio.
- El código se parte en `screens/inicio/`, un fichero por módulo; qué bloques salen y con cuántas filas lo decide `layout.ts`, lógica pura con tests. Los bloques que no son de `tasks` se cargan en diferido.

## Alternativas consideradas

- **Esperar a los widgets configurables:** resuelven esto y más, pero obligan a configurar para que la pantalla tenga sentido. Con buenos
  valores por defecto casi nadie tendrá que tocarlos. Estos bloques son su base: solo faltaría guardar el orden y lo que ocultas.
- **Entrar directamente en el único módulo activo:** Inicio desaparecería como sitio y cambiaría de comportamiento al activar otro.
- **Pantallas de Inicio distintas según el caso** (una de finanzas, una de proyectos): con cinco módulos hay demasiadas combinaciones.
- **Una fila de tarjetas iguales, una por módulo:** ordenada, pero todas dirían poco y las tareas perderían el sitio que tienen.
- **Dejar que la página haga scroll en el teléfono,** como hasta ahora (ADR-0050): cabe todo, pero nadie sabe que hay más abajo.
- **Páginas que se deslizan a los lados:** esconden lo mismo, en otra dirección.
- **Un menú de crear con todas las acciones:** añade un toque a lo que se hace a diario.

## Consecuencias

- Positivas: Inicio sirve desde el primer día a quien usa un solo módulo; un módulo nuevo entra añadiendo su bloque; menos consultas
  para quien tiene módulos apagados.
- Negativas / costes:
  - **Quien tenga Finanzas activo verá dinero al abrir la app**, también con gente delante. Hoy no hay modo de ocultar importes; si
    molesta, será una función de toda la app y no de Inicio.
  - Hay más combinaciones que probar: solo finanzas, solo notas, solo tareas, varias y ninguna, en los tres tamaños del
    [ADR-0054](0054-shell-responsive-en-tres-tamanos.md).
  - Se ven menos filas de cada cosa, y hay que medir cada panel nuevo en los tamaños de referencia.
  - Finanzas › Resumen se adaptó aparte, con su propio diseño ([lienzo](https://claude.ai/artifact/FzrKypjre3he4rEc8g18o5)): las filas
    del plan son las que caben, y el detalle se abre en una hoja.
- Fuera de este ADR: ordenar u ocultar bloques, y los widgets de otras pestañas.
- Relacionado: `apps/web/src/screens/Inicio.tsx`, `apps/web/src/lib/modules.ts`, `apps/web/src/screens/finanzas/PlanPanel.tsx`. El
  aspecto se decide en el lienzo, no aquí.
