# Gotchas · core (`packages/core`)

### `noteText` tiene que coincidir con el editor (comentarios)

- **Síntoma:** al comentar desde la app sale «Ese texto no está en la nota», o un subrayado aparece desplazado.
- **Causa:** el ancla de un comentario se guarda sobre el **texto visible** (`noteText`, en `note-text.ts`), y la app manda la cita tal
  como la ve el editor (TipTap con `@tiptap/markdown`: `doc.textBetween(0, size, '
', leaf)`, con `'
'` en un salto duro y el
  `alt` de una imagen en línea). `noteText` reproduce ese texto con el lexer de marked (el mismo que usa `@tiptap/markdown`): un `
`
  entre bloques (párrafo, título, bloque de código, celda de tabla, elemento de lista), los saltos suaves como `
`, las líneas en
  blanco de más como párrafos vacíos, solo `&lt; &gt; &quot; &amp;` y las numéricas como entidades, y el HTML como texto.
- **Diferencias conocidas:** TipTap tiene su propio tokenizador de listas numeradas y conserva parte de la sangría de las líneas de
  continuación; `noteText` no. Por eso `locateQuote`, si no encuentra la cita tal cual, la busca **sin tener en cuenta el espaciado**. En
  el navegador, TipTap convierte el HTML que reconoce (`<b>`, `<em>`…) en marcas; `noteText` lo deja como texto (en Node, TipTap también).
- **Solución:** si cambias las extensiones del editor (otra lista, imágenes, HTML…), compara `noteText` con lo que da el editor sobre
  el corpus de `test/note-text.test.ts` (sus textos esperados salen de TipTap 3.33) y ajusta los dos a la vez.
- **Ref:** [ADR-0079](../adr/0079-comentarios-anclados-en-las-notas.md)

### `notes.update` vuelve a anclar los comentarios

- Cuando cambia el `content` de una nota, el core relee sus hilos (abiertos y resueltos, no archivados) y llama a `reanchor` con el texto
  visible de antes y el de después; solo escribe los que cambian. Así vale igual para la app, el asistente y el MCP. Un hilo «Sin sitio»
  (`orphaned`) conserva su ancla vieja y, si su cita vuelve (un «Deshacer»), se reancla en el siguiente guardado.
- No escribas `content` en el store directamente: los comentarios se quedarían con anclas viejas.
- La búsqueda aproximada (paso 3 del ADR) es Levenshtein con inicio libre (Sellers) en una zona alrededor de donde estaba la cita: coste
  cita × zona. Citas de más de 2000 caracteres o de menos de 4 no se buscan así.

### Comparar posiciones con `<`, nunca con `localeCompare`

- **Síntoma:** tarjetas que saltan de orden, sobre todo con claves que mezclan mayúsculas y minúsculas (`a0V` vs `a0b`).
- **Causa:** las claves de fractional-indexing se ordenan por bytes. `localeCompare` usa reglas de idioma.
- **Solución:** usa `byPosition` (`store.ts`) o los operadores `<` y `>`.
- **Ref:** [ADR-0006](../adr/0006-orden-con-fractional-indexing.md)

### `positionAt` puede devolver un `rebalance`, y hay que persistirlo

- **Síntoma:** `generateKeyBetween` lanza una excepción, o el orden queda mal tras sincronizar dos dispositivos.
- **Causa:** dos clientes generaron la misma clave a la vez.
- **Solución:** en el servicio, usa siempre `place()`, que aplica el rebalanceo antes de devolver la
  posición. No llames a `generateKeyBetween` directamente.

### No escribir en el store saltándose el servicio

- **Síntoma:** tareas en "Hecho" sin `completedAt`, falta actividad o hay posiciones duplicadas.
- **Causa:** las reglas viven en `createMuninn`, no en el store.
- **Solución:** la UI, el MCP y las integraciones usan `createMuninn`. El store es un detalle interno.
- **Ref:** [ADR-0002](../adr/0002-api-de-dominio-unica.md)

### Zod 4: `z.uuid()` es estricto

- **Síntoma:** un id "válido" se rechaza en la validación.
- **Causa:** `z.uuid()` valida la variante RFC 4122. Los ids hechos a mano en los tests (`'1'`, `'abc'`) no pasan.
- **Solución:** en los tests, usa ids reales (`crypto.randomUUID()`) o los que devuelve el propio store.

### `z.input` frente a `z.infer` en los tipos de entrada

- **Síntoma:** TypeScript exige campos opcionales al llamar al servicio.
- **Causa:** las entradas con `.optional()`, los defaults o los transforms difieren entre la entrada y la salida.
- **Solución:** los tipos `*Input` se exportan con `z.input<>` y los de consulta con `z.infer<>`. Mantén esa convención.

### "Hoy" depende de la zona horaria

- **Síntoma:** una tarea con fecha de hoy aparece como vencida, o al revés, cerca de medianoche.
- **Causa:** `dueDate` es una fecha local (`AAAA-MM-DD`) y "hoy" se calcula con `timeZone`.
- **Solución:** `createMuninn` acepta `timeZone`. En los tests, fíjala (`'UTC'`) junto con `now`.
  En un servidor (Edge Functions, agentes), pasa la zona del usuario y no la del servidor.

### `file-store` solo funciona en Node

- **Síntoma:** el build de la web falla con `node:fs`.
- **Causa:** importar `@muninn/core/file-store` desde el frontend.
- **Solución:** en la web, importa solo `@muninn/core` y `@muninn/core/supabase`.
- **Ref:** [ADR-0012](../adr/0012-paquetes-internos-como-fuente.md)

### `columns.delete` devuelve los ids movidos, incluidas las archivadas

- Para deshacer un borrado de columna hay que devolver sus tareas al orden que tenían. `delete` devuelve
  `{ movedTaskIds }` en el orden de la columna y mueve también las **archivadas**, que el tablero no ve.
- «Deshacer» recrea la columna con **otro id** (el antiguo ya no existe) y mueve las tareas de vuelta una a una.

### `checklist.counts` trocea las consultas

- **Síntoma:** el tablero de un proyecto con cientos de tareas falla al pedir el progreso de las subtareas.
- **Causa:** `in (…)` de PostgREST va en la URL: con unos cientos de ids se pasa de largo.
- **Solución:** el core lo pide de 100 en 100 (`inChunks`, en `service.ts`). Úsalo (`m.checklist.counts(ids)`) y no `checklist.list`
  por tarea. Cualquier lectura nueva con una lista de ids (`projectIds`, `taskIds`…) pasa también por `inChunks`.

### Nada de una consulta por proyecto: las lecturas van en lote

- **Síntoma:** Inicio, el MCP (`list_tasks` sin proyecto) o la pantalla GitHub tardan más cuantos más proyectos hay.
- **Causa:** con Supabase cada lectura del store es un viaje de red. `overview()` y el índice de columnas pedían columnas y tareas
  proyecto a proyecto (1 + 2·N viajes, uno tras otro).
- **Solución:** el store acepta varios proyectos a la vez (`columns.list({ projectIds })`, `tasks.list({ projectIds })`) y el servicio
  reparte en memoria. Desde fuera: `m.columns.listMany(ids)` y, para el tablero, `m.projects.board(id)` (columnas, tareas y subtareas sin
  pedir las columnas dos veces). Las lecturas independientes van con `Promise.all`. La última actividad de cada proyecto sale de
  `activity.latestByProject(ids)`, una sola llamada (en Supabase, la función `activity_latest_by_project`); no la saques con
  `activity.list({ projectId, limit: 1 })` por proyecto, aunque vaya en paralelo. Los tests de `service.test.ts › consultas` cuentan
  las llamadas al store: si añades un bucle de lecturas, fallan.

### `overview()` incluye las archivadas para contar lo hecho

- `completedToday`, `completedTodayTasks` y `completedByDay` salen de **todas** las tareas del proyecto, archivadas o no.
  Lo abierto (`dueToday`, `overdue`, `upcoming`, `inProgress`, `projects[].open/done`) solo cuenta las no archivadas.

### Notas: la tarea manda sobre el proyecto, y el autoguardado no llena la actividad

- **Vínculos:** si una nota tiene `taskId`, su `projectId` es siempre el de esa tarea (`create` lo deduce y falla si
  le dices otro; `update` lo corrige). Cambiar de proyecto o quitarlo **suelta la tarea** (`taskId: null`).
- **Actividad:** `notes.update` no escribe nada si no cambia ningún campo. Las ediciones de título o texto se anotan como
  mucho una cada 10 minutos por actor (`NOTE_EDIT_WINDOW_MS`); fijar/desfijar tienen sus propias acciones (`pinned`,
  `unpinned`) y vincular se anota siempre. Sin esto, el autoguardado del editor escribiría un evento por pausa al teclear.
- **Ref:** [ADR-0007](../adr/0007-registro-de-actividad.md), [ADR-0026](../adr/0026-markdown-marked-a-react-y-textarea.md)

### Notas en árbol: el subárbol se mueve y se archiva junto

- **Espacio:** una hija está siempre en el espacio (`projectId`) de su madre. `notes.move` y cambiar `projectId` con
  `notes.update` se llevan todas las descendientes; si alguna está ligada a una tarea, no se mueve nada (no puede salir del
  proyecto de su tarea). Cambiar de espacio con `update` deja la nota en la raíz del nuevo.
- **Archivar:** `notes.archive` pone **la misma fecha** a la nota y a las descendientes que no estaban archivadas, y
  `notes.restore` devuelve solo las que tienen esa fecha: así un «Deshacer» lo trae todo sin traer lo que ya estaba archivado.
  Si la madre sigue archivada, la nota restaurada va a la raíz de su espacio.
- **Consultas:** `notes.list({ parentId })` devuelve un nivel por `position`; sin `parentId`, fijadas y recientes como siempre.
  `projectId: null` es «General» (sin proyecto); sin `projectId`, todos los espacios.
- **Ref:** [ADR-0083](../adr/0083-notas-en-arbol-con-un-espacio-por-proyecto.md)

### GitHub: el estado de una tarea con envío pendiente no lo cambia GitHub

- **Síntoma:** completas una tarea de GitHub y, al editar alguien la issue en GitHub, la tarea no se reabre; o una tarea «no hace caso» a
  una issue reabierta durante unos minutos.
- **Causa:** es intencionado ([ADR-0031](../adr/0031-sync-github-issues-tareas.md)). Mientras haya una entrada sin procesar en
  `githubOutbox` para la tarea, `m.github.applyIssue` solo actualiza título y descripción: el estado de la issue aún no refleja lo de Muninn.
- **Solución:** nada. Si en tests o en otro cliente necesitas el comportamiento de GitHub, vacía la cola antes (`drainGithubOutbox`).
- **Ojo:** la cola solo la llena un actor que no sea `github`. La Edge Function crea el core con `actor: 'github'`: si lo cambiaras, cada
  cambio que llega de GitHub volvería a GitHub.

### La Edge Function lleva el core empaquetado

- **Síntoma:** un cambio del core (reglas de GitHub, el store) no se nota en la sincronización.
- **Causa:** como el MCP, la función usa una copia empaquetada (`supabase/functions/github/_core/muninn.js`, fuera de git), porque Deno no
  resuelve los imports sin extensión del TS fuente.
- **Solución:** `pnpm --filter @muninn/core build:edge` y vuelve a desplegar la función. `@muninn/core/github` solo usa `fetch` y
  `crypto.subtle`: no importes `node:*` desde ahí ni desde lo que importa.

### La columna del agente nunca es la «por defecto»

- **Síntoma:** una issue nueva o una tarea reabierta acaba en «Para el agente» sin etiqueta (o una tarea manual da el error «Solo las
  tareas de GitHub pueden ir al agente» al reabrirla).
- **Causa:** «la primera columna de tipo `todo`» puede ser la del agente si el usuario la puso delante ([ADR-0032](../adr/0032-columna-para-el-agente.md)).
- **Solución:** `defaultColumn` (core) y `reopenTask` (`apps/web/src/lib/task-actions.ts`) se saltan `project.agentColumnId`. Si
  añades otro sitio que elija columna por su tipo, sáltatela también.

### Finanzas: el saldo no se guarda, y los importes del MCP entran en euros

- **Síntoma:** buscas una columna `balance` en `finance_accounts` y no está; o un modelo apunta 2.490 € en vez de 24,90 €.
- **Causa:** el saldo se deriva siempre de los movimientos no archivados ([ADR-0037](../adr/0037-modelo-de-datos-de-finanzas.md)):
  `m.finance.accounts.list()` lo calcula con `store.accountTotals()`. Y los modelos se equivocan al multiplicar por cien.
- **Solución:** no guardes saldos ni los «corrijas» a mano: archiva o edita el movimiento. En el borde (MCP, importaciones), convierte con
  `centsFromEuros` (acepta `24.9`, `'24,90'`, `'1.284,30'`) y muestra con `formatEuros`; dentro del core todo son céntimos.
- **Ojo:** «Ahorro» e «Inversión» no son tipos de movimiento: son traspasos a una cuenta `savings` o `investment`. Los informes los
  sacan del tipo de la cuenta de destino (`accountGroup`).

### Finanzas: las categorías de serie se siembran al leerlas

- `m.finance.categories.list()` crea las de serie si el usuario no tiene **ninguna** (ni archivada). Dentro de una instancia del core las
  llamadas a la vez esperan a la misma siembra; entre dispositivos, el índice único `(owner_id, key)` rechaza las repetidas y el core lo
  ignora. Si en un test cuentas categorías, recuerda que la primera lectura ya trae `DEFAULT_CATEGORIES`.
- Cambiar el tipo de un movimiento quita lo que deja de encajar (la categoría al pasar a traspaso, el destino al dejar de serlo, una
  categoría del otro tipo): `updateTransaction` lo hace solo; no lo repitas en la UI.

### Suscripciones: `charge` con la fecha esperada, y `revert` para deshacer

- **Síntoma:** un cobro apuntado dos veces (dos dispositivos, o un doble clic), o al deshacer «Saltar» la suscripción cambia de día de ciclo.
- **Causa:** `charge` y `skip` adelantan `nextDate`; si se llaman dos veces sobre el mismo cobro, la segunda apuntaría el periodo siguiente.
  Y `update({ nextDate })` mueve también `anchorDate` (elegir otra fecha a mano cambia el ciclo).
- **Solución:** pasa siempre `expected` (la fecha que se ve en pantalla): si ya no es la próxima, `charge`/`skip` fallan con «ya está apuntado
  o saltado». Para deshacer, `revert(id, { previousDate, transactionId })`, que vuelve a la fecha sin tocar el ciclo y archiva el gasto.
  Las fechas siguientes salen de `nextChargeDate(anchor, actual, frecuencia)` (con tests): no sumes meses a mano.
- **Ref:** [ADR-0038](../adr/0038-suscripciones-avisan-y-se-confirman.md)

### Panel mensual: la tasa de ahorro no es «ahorro ÷ ingresos»

- En `m.finance.report.month()`, `savingsRate` es (nómina − gasto neto) ÷ nómina, lo que la web llama «Te quedas»
  ([ADR-0091](../adr/0091-reparto-de-la-nomina-y-devoluciones.md), que cambia la base de [ADR-0039](../adr/0039-panel-mensual-y-tasa-de-ahorro.md)); sin
  nómina es `null`. No la «corrijas» con `savings`: ahorro e inversión salen de los traspasos que cruzan de grupo de cuenta (`totalsOf`).
- Pide los movimientos del primer mes del histórico al último en **una** consulta y reparte en memoria: no llames a `transactions.list`
  por mes.

### Reparto de la nómina: el gasto de un mes cambia cuando llega su devolución

- **Síntoma:** el informe de un mes ya cerrado enseña menos gasto que ayer, o el gasto por categoría no cuadra con la suma de la lista.
- **Causa:** una devolución (`refundOf`) resta en el mes **del gasto**, no en el del ingreso ([ADR-0091](../adr/0091-reparto-de-la-nomina-y-devoluciones.md)).
  `plan` y `byCategory` van en neto; `income`, `expenses`, `savings` y `free` siguen siendo el movimiento de las cuentas, sin netear.
- **Solución:** no mezcles las dos lecturas en una misma suma. Para el coste neto usa `planLedger`/`monthPlan`; y si calculas un mes por tu cuenta,
  pide también las devoluciones de esos gastos con cualquier fecha (`refundOf`), no solo las del mes.
- **Ojo:** el enlace se comprueba al crearlo o cambiarlo. Archivar el gasto no lo borra: la devolución pasa a contar como otro ingreso.

### El asistente escribe con `withActor`, no con otro store

- **Síntoma:** lo que hace el asistente sale en la actividad como «Tú», o «Deshacer» de un cambio del asistente queda como suyo.
- **Causa:** el actor se fija al crear el core ([ADR-0007](../adr/0007-registro-de-actividad.md)). El asistente necesita el mismo store (la sesión
  del usuario) con actor `assistant` y su contexto ([ADR-0041](../adr/0041-asistente-local-con-catalogo-unico.md)).
- **Solución:** `withActor(app, 'assistant', { activityContext })` devuelve otro core sobre el mismo store; `runAssistant` ya lo hace. Lo que
  devuelve `activityContext()` se guarda en `payload.context` de cada evento (se lee en cada escritura, así que puede cambiar entre
  herramientas). «Deshacer» se ejecuta con el core de la UI (`change.undo(app)`), que es `user`.
- **Ojo:** `withActor` va fuera de `createMuninn` (con un `WeakMap`) porque como método el tipo `Muninn` se referiría a sí mismo. Solo
  funciona con cores creados por `createMuninn`.

### Noticias: `ingest` no deja actividad y `refresh` va fuente a fuente

- `m.news.ingest` (lo usa la Edge Function cada hora) no escribe en `activity`: sería ruido. Las acciones del usuario (fuentes,
  resumen) sí. `m.news.refresh(fetch)` descarga **de una en una**: un feed lento no tumba a los demás y su error queda en `lastError`.
- El lector (`news-feed.ts`) no es un parser XML completo: saca título, enlace, id, fecha, autor y un resumen en texto plano (sin HTML).
  Si un feed real se lee mal, añade su XML como caso en `test/news.test.ts` antes de tocar las expresiones.
- La UI no importa valores del core: lo que necesita (`relatedProjects`) está en `m.news.related`.
- **Nunca** llames a `fetch` con la URL de una fuente sin pasar por `fetchFeed`: es la que comprueba que la dirección es pública, también tras
  cada redirección (`assertPublicUrl`, con tests). `resolve` (DNS) es **obligatorio** en `fetchFeed` y `refresh` para que tampoco valgan
  nombres que apuntan a IPs internas; si el entorno no puede resolver, `resolve` lanza y la fuente queda con ese error: nunca pases un
  resolver que devuelva una IP fija para «que funcione». Si una fuente legítima usa otro puerto, la regla es a propósito: no la relajes
  sin otro ADR.
- En IPv6 solo vale el unicast global (`2000::/3`); NAT64 y 6to4 se juzgan por la IPv4 que llevan dentro. Las IPv4 mapeadas
  (`::ffff:…`) no valen nunca, ni con IP pública: no hacen falta para leer feeds.
- **Riesgo que queda (rebinding DNS):** `fetch` vuelve a resolver el nombre después de la comprobación, así que un DNS malicioso con TTL 0
  podría contestar una IP pública a `resolve` y una interna a `fetch`. Deno no deja fijar la IP conectando con el nombre original (SNI),
  así que no se puede cerrar del todo en código. Lo acotan: el cuerpo tiene que parecer un RSS/Atom, solo se guardan título, enlace y
  resumen en texto, sin cabeceras ni credenciales, 10 s y 3 MB. Si algún día hace falta cerrarlo, la vía es un proxy de salida que
  bloquee rangos privados (ADR nuevo).
- **Ref:** [ADR-0042](../adr/0042-noticias-rss-con-descarga-en-servidor.md)

### Divisas: `rate` va «por 1 EUR», y para pasar a euros se divide

- **Síntoma:** 100 $ salen como 112,14 € en vez de 89,17 €, o un importe grande en millonésimas pierde el último dígito.
- **Causa:** los tipos del BCE son **unidades de la divisa por 1 EUR** (1 EUR = 1,1214 USD), en millonésimas
  ([ADR-0085](../adr/0085-divisas-tipos-del-bce-y-exposicion-por-instrumento.md)). Pasar a euros es dividir, no multiplicar. Y
  cantidad × precio o importe × tipo, los dos en millonésimas, se salen de 2^53 enseguida.
- **Solución:** usa `m.fx.convert(importe, de, a, fecha)` o, sin store, `convertCents`/`toEuroCents` de `fx.ts`: hacen el producto con
  `BigInt` y redondean **una vez** (`divRound`, el medio lejos de cero). Para leer un tipo escrito (`'1,0876'` no; `'1.0876'` sí), usa
  `millionthsFromDecimal`, que no pasa por coma flotante. `safeNumber` lanza antes que devolver un número redondeado sin avisar.
- **Ojo:** `m.fx.rate` devuelve el del día **o el último anterior**, con su fecha: enséñala. `convert` devuelve `null` si falta alguna de
  las dos divisas (el BCE no publica TWD, por ejemplo): no la cambies por 0 ni por el tipo de otro día lejano. El euro no tiene serie
  (`series` devuelve `[]`).
- **Demo y tests:** el store de memoria (y el de fichero, que se apoya en él) trae tipos generados (`demoFxRate`, deterministas,
  ±5 % de los del BCE del 10-11-2026, sin fines de semana ni los festivos fijos, nunca del futuro). En un test, pasa los tuyos con
  `createMemoryStore(undefined, { fxRates })` y fija `now`. No van en el snapshot: el fichero del MCP no guarda tipos.

### Inversiones en los stores: el índice único también en memoria

- `investTrades` e `investInstruments` imitan en el store de memoria (y en el de fichero) los índices únicos de `external_id` de Supabase:
  una repetida rechaza la promesa con `DuplicateError` (código `23505`, el de Postgres) y el lote entero no escribe nada. Comprueba con
  `isDuplicate(err)`, que vale para los dos stores; no compares el mensaje.
- `investPrices` no es una colección: no se archiva ni deja actividad. `upsert` sustituye el del mismo instrumento y día, y
  `latest(ids, fecha, n)` da los `n` últimos de cada uno en una lectura (en Supabase, la RPC `invest_latest_prices`).
- Los ficheros del MCP de antes de Inversiones no traen estas listas: el store de memoria las crea vacías.
- **Ref:** [ADR-0086](../adr/0086-inversiones-libro-de-operaciones-y-cartera-derivada.md)

### Inversiones: suma `value`, no `balance`, y la cartera se deriva siempre

- **Síntoma:** el total de cuentas no cuadra con lo que dice el bróker, o una cuenta de inversión sale con lo aportado en vez de
  con lo que vale. O una venta que el bróker aceptó aquí da «No puedes vender más participaciones de las que tienes».
- **Causa:** en una cuenta de inversión **con operaciones**, `balance` es lo aportado (saldo inicial + traspasos, ADR-0037) y
  `value` es efectivo + posiciones (ADR-0086). Sin operaciones, los dos son iguales. Y el core comprueba el libro en orden de
  fecha y alta: una venta no puede ir antes de su compra, ni archivar una compra puede dejar una venta sin participaciones.
- **Solución:**
  - Para totales y «¿cuánto tengo?», `value`; para «¿cuánto he metido?», `balance` (o `investment.contributed`).
  - `m.finance.accounts.list` solo valora la cartera si hay alguna cuenta de inversión entre las pedidas, y `accountValues`
    no lee nada más si no hay ninguna operación: quien no use Inversiones no paga la lectura.
  - Si el bróker registra la venta antes de la compra el mismo día, pon la compra con una fecha anterior o créala antes.
  - Una operación en otra divisa guarda el tipo del BCE de su fecha (o el último anterior) si no se da otro: el coste en euros
    no cambia aunque cambie el tipo. Sin tipo del BCE para esa fecha, la operación se rechaza hasta que se indique.
  - El efecto divisa (`fxEffect`) es `valor × (1 − tipo final ÷ tipo inicial)` por divisa de **exposición**: el tipo va
    «por 1 EUR», así que si baja, el euro compra menos dólares y la parte en dólares sube.
  - La evolución (`history`) no llama a `portfolio` por día: lee una vez operaciones, cierres, tipos y movimientos y recorre los
    días. Cada punto tiene que dar lo mismo que `portfolio({ date })` (los tests lo comprueban día a día): si cambias cómo se
    valora una posición, cámbialo en los dos (`applyTrade` ya es común). `portfolio` con una fecha pasada descuenta de lo aportado
    los movimientos posteriores (`contributionsAt`); sin fecha, o con la de hoy, no lee nada más.
- **Ref:** [ADR-0086](../adr/0086-inversiones-libro-de-operaciones-y-cartera-derivada.md), `packages/core/src/invest.ts`

### Borrar en el store de memoria: la cascada es a mano

- **Síntoma:** en la demo o en los tests, tras eliminar una tarea quedan subtareas huérfanas, notas que apuntan a una tarea que no
  existe o entradas de la cola de GitHub sin tarea; en Supabase, en cambio, todo cuadra.
- **Causa:** en Supabase lo hacen las claves ajenas (`on delete cascade` / `set null`). `MemoryCollection.remove` solo quita la fila.
- **Solución:** `tasks.remove` y `projects.remove` del store de memoria pasan por `dropTask`, que imita las claves ajenas (subtareas y
  cola fuera, notas sin tarea, actividad intacta). Si añades una tabla que cuelga de las tareas, añádela ahí también. Y
  `m.tasks.delete` solo acepta tareas archivadas ([ADR-0067](../adr/0067-eliminar-tareas-archivadas.md)).

### Columnas y categorías de serie: en el idioma de quien las crea, y con «automático» en inglés

- **Síntoma:** un proyecto que crea Claude por el MCP sale con «To do» aunque uses la app en español; o un test que busca la columna
  «Pendiente» o la categoría «Supermercado» no la encuentra.
- **Causa:** las columnas de un proyecto nuevo y las categorías de Finanzas se crean en un idioma (ADR-0077, `defaults.ts`). Lo
  elige `options.locale` de `createMuninn` (la web pasa el de la interfaz, `currentLocale`) y, sin él, `preferences.locale` de
  la cuenta (`accountLocale`). Con «automático», el del navegador con el que se entró por primera vez
  (`preferences.browserLocale`, que apunta la app); sin él, inglés.
- **Solución:**
  - Una cuenta anterior a la fase 5 en «Automático» no tiene `browserLocale` hasta que vuelve a abrir la app: hasta entonces, inglés.
  - En los tests que resuelven columnas o categorías por su nombre en español, `createMuninn(store, { locale: () => 'es' })`.
  - Se lee al crear: cambiar de idioma no renombra lo que ya existe (son filas normales). La `key` de las categorías es la misma en
    los dos idiomas: no compares por nombre.
  - Un dato de serie nuevo va en `defaults.ts`, con su nombre en los dos idiomas.
- **Ref:** [ADR-0077](../adr/0077-i18n-ingles-por-defecto-con-i18next.md)

### Lo que sale del servidor, en el idioma de la cuenta

- **Síntoma:** un aviso push, el informe de la mañana o un cambio del asistente sale en español a una cuenta en inglés (o al
  revés); o, tras cambiar de idioma, una app conectada que ya conocías vuelve a avisar como «dispositivo nuevo».
- **Causa:** lo que el core escribe para el usuario sin pasar por i18next (ADR-0077, fase 5) necesita el idioma explícito:
  `app.settings.locale()` (`accountLocale`) en el core, `currentLocale()` en la web, `ToolContext.locale` en el catálogo. Y la
  clave de `known_devices` de una app conectada es su etiqueta («Claude · app conectada»): si saliera en el idioma de la cuenta,
  dejaría de coincidir con la guardada.
- **Solución:**
  - Un texto nuevo para el usuario lleva sus dos idiomas al lado (`PUSH_TEXT`, `REPORT_TEXT`, `say(locale, es, en)`), con test
    en los dos. Lo que va al modelo (descripciones, errores, resultados) sigue en español.
  - `loginDeviceKey` pide la etiqueta siempre en español (`sessionDeviceLabel(null, app, 'es')`); el correo usa la del idioma.
  - Un título de herramienta nuevo va también en `TOOL_TITLES_EN` (un test avisa si falta).
- **Ref:** [ADR-0077](../adr/0077-i18n-ingles-por-defecto-con-i18next.md), [ADR-0080](../adr/0080-aviso-por-correo-de-dispositivo-nuevo.md)
