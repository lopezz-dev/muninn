# ADR-0034: Escribir sin conexión con una cola de intenciones persistente e ids generados en el cliente

- **Estado:** Aceptado (por Alex el 01-12-2026, tras la revisión del 30-11; el paso 1 está hecho, el paso 2 va en la 0.14)
- **Fecha:** 2026-10-19 (revisión: 2026-11-30; aceptado: 2026-12-01)
- **Área:** web, core
- **Reemplaza a:** la parte «sin red, solo lectura» de [ADR-0029](0029-tiempo-real-y-cache-sin-conexion.md) (el tiempo real y la caché de
  lectura siguen igual) y la parte de [ADR-0068](0068-vista-calendario-del-tablero.md) que desactiva el calendario sin red (`useOnline`)

## Contexto

Hoy, sin red, Muninn se abre y se consulta, pero toda escritura falla, se deshace y avisa «Sin conexión»
([ADR-0029](0029-tiempo-real-y-cache-sin-conexion.md)); el calendario directamente desactiva arrastrar y cambiar fechas
([ADR-0068](0068-vista-calendario-del-tablero.md)). En el iPhone (metro, avión) eso significa no poder ni apuntar una tarea ni contestar
un comentario. Las escrituras ya son optimistas y van en colas en memoria por clave (`serial` en `lib/mutations.ts`:
`project:<id>`, `note:<id>`, `comments:<nota>`, `finance`, `settings`…, [ADR-0025](0025-escrituras-optimistas-y-deshacer.md)),
pero esas colas se pierden al cerrar la app. Problemas a resolver: ids de lo creado sin red, orden con *fractional indexing*
([ADR-0006](0006-orden-con-fractional-indexing.md)) frente a cambios de otros dispositivos, conflictos, «Deshacer» sobre lo que aún no se
ha enviado y cómo se ve todo eso en pantalla.

Desde la primera redacción se han aceptado cosas que la cola tiene que contemplar:

- **Notas en árbol** ([ADR-0083](0083-notas-en-arbol-con-un-espacio-por-proyecto.md)): `parent_id`, `position`, `kind`, espacios por
  proyecto, `notes.move` (con el subárbol si cambia de espacio) y archivar un subárbol entero.
- **Editor en sitio** ([ADR-0078](0078-editor-de-notas-en-sitio-con-tiptap.md)): guarda cada 700 ms tras la última tecla
  (`useNoteDraft`), así que un rato sin red son decenas de guardados de la misma nota.
- **Comentarios anclados** ([ADR-0079](0079-comentarios-anclados-en-las-notas.md)): `note_comments` con respuestas, «Para Claude»,
  resolver y reabrir; el core **vuelve a anclar** en la misma escritura que cambia el contenido de la nota.
- **Inversiones** ([ADR-0085](0085-divisas-tipos-del-bce-y-exposicion-por-instrumento.md),
  [ADR-0086](0086-inversiones-libro-de-operaciones-y-cartera-derivada.md)): operaciones validadas contra la cartera («no vender más de lo
  que hay»), precios y tipos de cambio que vienen de fuera.
- **Eliminar archivados** ([ADR-0065](0065-eliminar-proyectos-archivados.md), [ADR-0067](0067-eliminar-tareas-archivadas.md)): un borrado
  definitivo con «Deshacer» diferido de 6 s.
- **Estilo nuevo** ([ADR-0087](0087-estilo-nuevo-capsula-radios-y-margenes.md)) e **i18n** ([ADR-0077](0077-i18n-ingles-por-defecto-con-i18next.md)):
  el aviso de «sin conexión» se rehace con píldoras y todos los textos van por i18next.
- **Segundo factor en las tablas** ([ADR-0062](0062-aal2-para-integraciones-sensibles.md)): las políticas `require_mfa` piden una sesión
  válida con `aal2`; al volver la red puede que la sesión haya caducado.

## Decisión

### 1. Una cola de intenciones persistente

En IndexedDB (`muninn-queue`, clave por usuario, como la caché de `lib/offline.ts`). Cada entrada es la **llamada al core** que haría la
acción, no un parche de filas:

```ts
{ id, op: 'tasks.move', args, entity: 'task:<id>', dependsOn: ['task:<id>'], base, createdAt }
```

Al volver la red se reproducen **en orden de llegada, una a una y por la misma API** (`createMuninn`), así las reglas del core
(`completedAt`, actividad, cola de GitHub de [ADR-0031](0031-sync-github-issues-tareas.md), reanclar comentarios de ADR-0079, archivar el
subárbol de ADR-0083) se aplican igual que con red. **Una sola cola para todo**, no una por clave: una respuesta a un comentario puede
depender de una edición de la nota que va antes. Con red la cola se vacía al momento y todo funciona como hoy; las colas en memoria de
`serial` siguen siendo las que ordenan lo optimista en pantalla.

**Se compactan las ediciones seguidas de lo mismo:** si la última entrada pendiente es un `update` de la misma entidad, la nueva se funde
con ella (los campos nuevos pisan a los viejos y se conserva el `base` de la primera). Así cinco minutos escribiendo una nota sin red
son una entrada, no cuatrocientas.

### 2. Ids generados en el cliente, no provisionales

Las creaciones llevan ya su UUID (`crypto.randomUUID()`). El core acepta un `id` opcional en `create*` (tareas, subtareas, notas,
comentarios y respuestas, movimientos de Finanzas) y el store lo usa en el `insert`. No hay ids provisionales que traducir: lo creado sin
red se puede abrir (su ruta ya es la definitiva), editar, mover, comentar y colgarle hijas sin red.

**Idempotencia:** una entrada solo sale de la cola cuando el core responde bien, así que puede enviarse dos veces (se cortó la red tras
escribir y antes de la respuesta). Reenviar una creación cuyo `id` ya existe cuenta como hecha; mover, editar con los mismos valores,
archivar y resolver son idempotentes por naturaleza.

### 3. Orden: se guarda el ancla, no la clave

Un movimiento en cola guarda «en este contenedor, después de X» (o «al principio»), no la clave de orden ni el índice. El contenedor es
la **columna** para una tarea y la **madre (o la raíz de un espacio)** para una nota. Al reproducirlo, el core calcula la clave con los
vecinos **de ese momento**. Si otro dispositivo movió o archivó X, cae al final del contenedor (o al principio si era «al principio»).
*Fractional indexing* ya hace que solo se reescriba lo movido, así que los cambios de otros dispositivos no se pisan.

Esto pide que `tasks.move` y `notes.move` acepten `after: id | null` además del `index` de hoy. El MCP sigue usando el índice.

### 4. Conflictos: campo a campo y sin perder nada

- **El `base` son los valores, no una fecha.** Cada `update` en cola lleva los campos cambiados y el valor que tenían cuando se editó.
  Al reproducirlo, el core lee la fila: si el valor actual de un campo ya no es el de `base`, **ese campo** está en conflicto (otro
  dispositivo o Claude lo cambió). No hace falta mirar `activity` ni comparar `updatedAt`, y un cambio ajeno en otro campo no molesta.
- **Tareas, subtareas, movimientos:** gana lo de este dispositivo (es lo último que hizo la persona), y se avisa con `notify` y
  **«Deshacer»**, que pone el valor del servidor. Los conflictos de una misma reproducción salen **en un solo aviso** («2 cambios se
  aplicaron sobre otros más recientes»), con un «Deshacer» para todos.
- **Contenido de una nota:** si cambió en otro sitio desde `base`, **no se sobrescribe**: lo escrito sin red se guarda como **nota nueva**,
  **hermana justo después de la original** (misma madre, mismo espacio, mismo `kind`), titulada «Título (sin conexión)» en el idioma de la
  interfaz, y se avisa con un enlace a las dos. Perder un párrafo es peor que tener dos notas. El título, el fijado o el tipo siguen la
  regla general (gana lo de aquí).
- **Comentarios hechos sin red:** van a la nota original. La cita se busca al reproducir, como siempre (ADR-0079): si el texto cambió y ya no
  aparece, el hilo nace «Sin sitio» con su cita. Nunca se pierde.
- **Destino desaparecido** (tarea o nota archivada o borrada en otro sitio, columna borrada):
  - Editar, completar o comentar algo que ya no está: la entrada se descarta y se avisa.
  - Mover a una columna borrada: va a la columna por defecto. Colgar una nota de una madre archivada: va a la raíz de su espacio (como
    restaurar en ADR-0083).
- **Lo que el core rechaza** por una regla de dominio (`ValidationError`): la entrada se descarta, la caché se repone y se avisa con
  el motivo. No se reintenta. Un fallo de red o de servidor (`5xx`), en cambio, deja la entrada y se reintenta.

### 5. Qué se puede hacer sin red

| Sí, va a la cola | No, sigue avisando «Necesitas conexión» |
|---|---|
| **Tareas:** crear, editar, mover (tablero, lista y calendario), cambiar fecha, completar, reabrir, archivar, restaurar | Crear, borrar o reordenar **columnas**; crear, archivar o borrar **proyectos**; cambiar **módulos** |
| **Subtareas:** crear, editar, marcar, reordenar, quitar | **Eliminar** archivados (ADR-0065, ADR-0067): es definitivo, no se encola |
| **Notas:** crear (página o carpeta), editar en sitio o como Markdown, mover en el árbol (también a otro espacio, con su subárbol), fijar, archivar (con su subárbol) y restaurar | **Inversiones:** operaciones, instrumentos y precios (validan contra la cartera y dependen de datos de fuera) |
| **Comentarios:** abrir hilo, responder, «Para Claude», resolver, reabrir, archivar | **Ajustes**, cuenta, seguridad, GitHub, noticias y todo lo que conecta algo externo |
| **Finanzas:** apuntar, editar y archivar movimientos en cuentas y categorías que ya existen | El **asistente** y sus herramientas (piden lecturas frescas; el MCP vive en el servidor y no cambia) |

Lo que no va a la cola se **desactiva** sin red, con el motivo al pasar por encima o al tocar (lo que ADR-0068 hace hoy en el calendario),
en lugar de dejar intentarlo y deshacerlo.

### 6. «Deshacer» sobre lo pendiente

Si la acción aún está en la cola, «Deshacer» **no encola la inversa**: quita la entrada, o la corrige si se compactó con otras (vuelve a
poner esos campos a su `base`; si todo queda como estaba, la entrada desaparece). Si quitarla deja colgando otras que dependen de ella
(`dependsOn`: editar, mover, comentar o colgar hijas de algo creado sin red), se quitan también. La caché vuelve a como estaba. Si ya se
envió, la inversa de siempre (ADR-0025).

### 7. Reproducir

- Al volver la red (`online`), al enfocar la app y cada 30 s con espera creciente si falla.
- **Una sola pestaña o ventana** reproduce (`navigator.locks.request('muninn-queue')`); las demás ven la misma cola. Vale igual en la PWA
  y en Tauri.
- **Sesión antes que nada:** si el token caducó, primero se renueva. Si no se puede (hay que volver a entrar o pide el segundo factor,
  ADR-0062), la cola **espera** y el aviso lo dice; no se descarta nada. Al volver a entrar **el mismo usuario**, sigue donde estaba.
- El tiempo real espera a que no haya escrituras propias pendientes (`isBusy` mira también la cola persistente), así que no pisa lo
  optimista ni adopta en el editor una versión de fuera mientras haya cambios de esa nota sin enviar (ADR-0078).
- Al acabar, un aviso: «3 cambios enviados» (con los conflictos y descartes, si los hubo, en el mismo aviso).

### 8. Cómo se ve

- **El aviso de abajo** (`OfflineNotice`) pasa al estilo nuevo: una **píldora** (`rounded-full`, `glass-raised`, sobre la barra en el
  teléfono y abajo a la derecha en el ordenador) con un icono de `@muninn/ui`. Dice «Sin conexión», «Sin conexión · 3 cambios por
  enviar», «Enviando 3 cambios…» o «3 cambios sin enviar · vuelve a entrar». Al tocarla, abre la lista de pendientes. Plurales con
  i18next (`count`), en inglés y en español.
- **Lo pendiente se distingue** en su sitio: una tarjeta, una fila del árbol de notas, un comentario o un movimiento con cambios sin
  enviar lleva un icono pequeño de «pendiente» (en `text-fg-muted`, con su `aria-label`). Sin colores ni animaciones nuevos: cuando se
  envía, desaparece.
- **Ajustes › Datos** enseña la lista de cambios pendientes (qué, sobre qué y cuándo, en lenguaje de persona: «Mover "Comprar pan" a
  Hecho») y deja **descartar** cada uno, con «Deshacer».
- **Cerrar sesión con cambios sin enviar** no se hace en silencio: se avisa con la acción «Cerrar sesión igualmente» (sin diálogo,
  [ADR-0019](0019-feedback-con-notificaciones.md)). La cola se borra con el resto de datos del usuario (`forgetUserData`) al cerrar sesión
  o cambiar de usuario, no cuando la sesión caduca sola.

### 9. Caducidad

Una entrada que no se consigue enviar se guarda **7 días**, como la caché sin conexión; pasado ese tiempo se descarta y se avisa de
cuántas eran. Si la caché de lectura caduca antes que la cola, la cola manda: lo creado sin red sigue en la caché hasta enviarse.

### 10. En dos pasos

- **Paso 1:** la cola, los ids del cliente, el ancla en `tasks.move`, conflictos, «Deshacer» sobre lo pendiente, el aviso y la lista
  en Ajustes, para **tareas, subtareas y el contenido y el título de las notas** (lo que más se echa en falta en el metro).
- **Paso 2:** el árbol de notas (crear hijas, mover con ancla, archivar subárbol), los **comentarios** y los **movimientos de Finanzas**.
  Hasta entonces, eso sigue desactivado sin red.

## Alternativas consideradas

- **Base local-first** (PowerSync, ElectricSQL, RxDB, Replicache): resuelven sincronización y conflictos, pero cambian el backend o añaden un
  servicio, y saltarían `createMuninn` y sus reglas ([ADR-0002](0002-api-de-dominio-unica.md), [ADR-0003](0003-stores-intercambiables-supabase.md)).
- **CRDT** (Yjs, Automerge) para todo: perfecto para texto colaborativo, excesivo para un tablero de un usuario; se podría usar solo para las
  notas si un día se editan a la vez (y entonces ADR-0079 también se reemplaza).
- **Fusionar el texto de las notas** (diff de tres vías entre `base`, el servidor y lo de aquí): resolvería la mayoría de choques sin
  duplicar la nota, pero un mal *merge* en silencio es peor que dos notas a la vista. Se puede añadir después sin cambiar la cola.
- **Detectar conflictos por `updatedAt` y `activity`** (la primera redacción): `activity` no registra todos los campos ni todas las
  entidades (notas, comentarios, movimientos) y `updatedAt` cambia con cualquier campo. Comparar con los valores de `base` es exacto y
  no pide nada nuevo.
- **Una cola por clave, como `serial`:** se reproduciría en paralelo, pero se pierde el orden entre entidades que dependen unas de otras
  (crear una nota, colgarle una hija, comentarla).
- **Ids provisionales** que se cambian al confirmar: obligan a reescribir cada referencia en la cola y en la caché (rutas abiertas, madres
  del árbol, notas vinculadas, hilos). Con UUID del cliente no hace falta.
- **Encolar también las operaciones de inversión:** se podría, pero «vender más de lo que hay» o un precio que llegó por el MCP harían
  fallar al reproducir algo que en pantalla ya parecía hecho. Apuntarlas puede esperar a tener red.
- **Background Sync del service worker:** no existe en Safari de iOS, que es justo donde más se necesita.
- **Guardar parches de filas** en lugar de llamadas al core: se saltaría la lógica de dominio y duplicaría el cálculo de orden en el cliente.

## Consecuencias

- Cambios en el core: `id` opcional en las creaciones que van a la cola (y en los stores, que lo usan si llega) y `after` al mover.
  Reenviar una creación ya aplicada devuelve la que existe.
- En la web, `lib/offline-queue.ts` (diferido, como `offline.ts` y `sync.ts`) **envuelve el `Muninn` de la app**: las acciones
  (`task-actions`, `note-actions`…) no cambian, siguen siendo optimistas y llaman al core como siempre; es el envoltorio el que, sin red o
  con algo en cola, guarda la llamada y devuelve lo que devolvería el core. `isBusy` mira también la cola.
- La comprobación de `base` la hace la cola al reproducir, leyendo por el core (`tasks.get`, `notes.get`, `checklist.list`) justo antes de
  escribir: el core no cambia para ello.
- La cola y su reproducción tienen tests (`packages/core/test/offline-writes.test.ts`, `apps/web/test/offline-queue.test.ts`) y hay que
  probarla en un iPhone real (modo avión): entra en «Pruebas finales» ([fase final](../fase-final.md)).
- `CACHE_VERSION` no sube: la caché guarda lo creado sin red con la misma forma que lo demás.
- La guía de usuario («sin conexión», en `docs/user/en` y `docs/user/es`) cambia en cada paso.
- Preguntas abiertas, respondidas el 21 de octubre: los conflictos se resumen en un aviso (punto 4), las entradas caducan a los 7 días
  (punto 9) y la cola se ve en Ajustes › Datos (punto 8).

### Cómo quedó el paso 1 (01-12)

- Va a la cola: crear, editar, mover (también en el calendario), completar, reabrir, archivar y restaurar tareas; añadir, marcar,
  reordenar y quitar subtareas; el título y el texto de las notas. Lo demás de la tabla del punto 5 que aún no está en la cola (el paso 2
  y lo que nunca irá) **sigue como hoy**: se intenta, falla, se deshace y avisa «Sin conexión». Desactivarlo de antemano en cada pantalla
  queda para el paso 2.
- Cada pestaña guarda su cola en su propia clave de IndexedDB (`muninn-queue`, `queue:<usuario>:<pestaña>`) y, al arrancar, se queda con
  las que dejaron las anteriores: así dos pestañas no se pisan. Si las dos siguen abiertas, algo puede enviarse dos veces; reenviar es
  idempotente.
- Reintento: al volver la red, al enfocar la app y, si falla, a los 30 s con espera creciente (hasta 5 min).
- La marca de pendiente es el icono de reloj de `@muninn/ui`; la nota que espera en la cola dice «Guardada en este dispositivo».
- El ancla `after` está en `tasks.move`; en `notes.move`, con el paso 2.

### Qué cambia en esta revisión (30-11)

- Una sola cola en orden y compactación de ediciones seguidas (por el guardado cada 700 ms del editor, ADR-0078).
- Conflictos por los valores de `base`, no por `updatedAt` + `activity`; rechazos del core, descartados con aviso.
- Ancla también para mover notas en el árbol (ADR-0083); destino de una nota cuya madre ya no está; copia en conflicto como hermana.
- Entran comentarios (ADR-0079) y movimientos de Finanzas; quedan fuera Inversiones (ADR-0086), eliminar archivados (ADR-0065, 0067),
  Ajustes y el asistente.
- Sesión caducada o que pide el segundo factor: la cola espera (ADR-0062).
- Aviso con el estilo nuevo (ADR-0087), marca de pendiente en cada elemento y textos con i18next (ADR-0077).
- Reemplaza también la parte de ADR-0068 que desactiva el calendario sin red.
- Plan en dos pasos.

- Relacionado: [ADR-0006](0006-orden-con-fractional-indexing.md), [ADR-0025](0025-escrituras-optimistas-y-deshacer.md),
  [ADR-0029](0029-tiempo-real-y-cache-sin-conexion.md), [ADR-0068](0068-vista-calendario-del-tablero.md),
  [ADR-0078](0078-editor-de-notas-en-sitio-con-tiptap.md), [ADR-0079](0079-comentarios-anclados-en-las-notas.md),
  [ADR-0083](0083-notas-en-arbol-con-un-espacio-por-proyecto.md), [ADR-0086](0086-inversiones-libro-de-operaciones-y-cartera-derivada.md),
  [ADR-0087](0087-estilo-nuevo-capsula-radios-y-margenes.md), `apps/web/src/lib/offline.ts`, `apps/web/src/lib/mutations.ts`,
  `apps/web/src/shell/OfflineNotice.tsx`.
