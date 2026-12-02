# ADR-0090: En el teléfono, el Asistente se abre como hoja sobre la pantalla en la que estás

- **Estado:** Aceptado
- **Fecha:** 2026-12-02
- **Área:** web

## Contexto

El lienzo «Muninn — Móvil 2.0» dibuja el Asistente del teléfono como una hoja que sube desde abajo, no como una
pantalla más. Hasta ahora, «Preguntar a Muninn» en el buscador y el acceso de «Tu cuenta» llevaban a `/assistant`: dejabas
lo que estabas mirando (un tablero, un mes de Finanzas) para preguntar algo sobre ello, y para volver había que deshacer
el camino. El ADR-0072 sigue mandando: mientras el Asistente no conteste en el móvil, no va en el dock.

## Decisión

- Por debajo de 768 px (el corte del shell, ADR-0021), el Asistente se abre como **hoja desde abajo** (92 % del alto)
  sobre la pantalla actual. En el ordenador sigue siendo su pantalla.
- Una sola forma de abrirlo: `useShell().openAssistant(pregunta?)`. Decide hoja o pantalla según el ancho. La usan el
  buscador («Preguntar a Muninn», con la pregunta ya enviada) y la casilla del Asistente en «Tu cuenta» (app de escritorio
  y de móvil).
- La conversación es un componente (`AssistantChat`) con dos variantes, `page` y `sheet`. En la hoja, las conversaciones
  anteriores se ven dentro de la misma hoja, porque otra hoja encima sería una de más. La caja de escribir se pega al pie
  de la hoja.
- Si tocas un enlace de una respuesta (una tarea, una nota), vas allí y la hoja se cierra.
- `/assistant` sigue existiendo también en el teléfono, para los enlaces directos.

## Alternativas consideradas

- **Dejarlo como pantalla:** obliga a salir de lo que estás mirando para preguntar por ello, y no sigue el diseño.
- **Hoja también en el ordenador:** allí hay sitio para la conversación con su historial al lado; una hoja lo
  escondería.
- **Redirigir `/assistant` a la hoja en el teléfono:** rompería los enlaces directos y el «atrás» del navegador, y no
  aporta nada.

## Consecuencias

- Positivas: preguntas sin perder la pantalla en la que estás, y el móvil se parece al diseño.
- Negativas / costes: hay dos variantes de la conversación que mantener (comparten todo menos la cabecera y el
  historial). Cerrar la hoja empieza de cero la próxima vez; las conversaciones se guardan en el dispositivo y se
  recuperan desde el historial.
- Relacionado: ADR-0041 (Asistente local), ADR-0072 (dock y «Tu cuenta»), ADR-0021 (corte de 768 px),
  `apps/web/src/screens/asistente/AssistantChat.tsx`, `apps/web/src/shell/AssistantSheet.tsx`.
