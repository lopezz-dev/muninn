# Gotchas · db (`supabase/`)

### `position` necesita `collate "C"`

- **Síntoma:** el orden en Postgres no coincide con el de JavaScript.
- **Causa:** la colación por defecto (`en_US.UTF-8` o ICU) ignora mayúsculas y minúsculas al ordenar.
- **Solución:** toda columna de orden se declara como `position text collate "C" not null`.
- **Ref:** [ADR-0006](../adr/0006-orden-con-fractional-indexing.md)

### Con la service role key, `auth.uid()` es `null`

- **Síntoma:** un insert desde el MCP o un servidor falla con `null value in column "owner_id"`, o
  las filas no aparecen en la app.
- **Causa:** `owner_id` usa `default auth.uid()`, que solo existe con la sesión de un usuario.
- **Solución:** los stores pasan siempre `owner_id` explícito (`createSupabaseStore(client, userId)`).
  Nunca dependas del valor por defecto fuera de la UI.
- **Ref:** [ADR-0004](../adr/0004-multiusuario-con-rls.md)

### Checklist para una tabla nueva

1. `owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade`
2. `enable row level security` y una política `owner_id = (select auth.uid())`. Usa `(select …)` para que no se evalúe por fila.
3. Un trigger `set_updated_at` si tiene `updated_at`.
4. Índices que empiecen por `owner_id` o por la FK por la que se filtra.
5. Si debe sincronizarse entre dispositivos: `alter publication supabase_realtime add table …`.
6. Mapearla en `supabase-store.ts`, usando columnas `snake_case` que se convierten a `camelCase` automáticamente.
7. La política restrictiva del segundo factor (ADR-0062): `create policy require_mfa on <tabla> as restrictive for all to authenticated
   using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()));`. La migración de ADR-0062 solo la puso en las
   tablas que existían. Una función `security definer` que lea datos del usuario se salta el RLS: que llame a `public.mfa_satisfied()`.
   Las de push (`20261028180000_push_subscriptions`) la reciben en `20261029180000_require_mfa_push`.

**Excepción con nombre: `fx_rates`** ([ADR-0085](../adr/0085-divisas-tipos-del-bce-y-exposicion-por-instrumento.md), migración
`20261110120000_fx_rates`). Es un dato de referencia público (tipos del BCE), igual para todos: **sin `owner_id`**, RLS con una sola
política de lectura para `authenticated`, sin permisos de escritura más que para la service role, **sin `require_mfa`** y fuera de
Realtime. No copies este patrón para nada que escriba un usuario: eso va siempre con `owner_id` (los precios de Inversiones también).

### No editar migraciones ya aplicadas

- **Síntoma:** el entorno local y el remoto divergen; `supabase db push` se niega o duplica objetos.
- **Solución:** siempre una migración nueva con un timestamp posterior.

### `activity` es de solo inserción

- **Síntoma:** un `update` o `delete` sobre `activity` no afecta a ninguna fila y no da error.
- **Causa:** con RLS, una operación sin política aplicable no ve filas.
- **Solución:** es intencionado ([ADR-0007](../adr/0007-registro-de-actividad.md)). Para limpiar, usa una
  función o un cron con la service role.

### Trigger `enforce_task_consistency`

- **Síntoma:** `column … does not belong to project …` al insertar o mover una tarea.
- **Causa:** la columna destino es de otro proyecto o de otro dueño. El core ya lo valida; el trigger es la última barrera.
- **Solución:** mover una tarea a otro proyecto requerirá una operación específica (no existe todavía).

### Trigger `enforce_note_tree` (notas en árbol)

- **Síntoma:** `note … is not in the space of its parent …` o `note … would be its own ancestor` al crear o mover una nota.
- **Causa:** la madre es de otro espacio (`project_id`) o de otro dueño, o el movimiento crearía un ciclo. El core ya lo valida;
  el trigger es la última barrera.
- **Ojo:** es un *constraint trigger* `AFTER` (se comprueba al acabar cada sentencia) y solo mira la fila contra su madre, no
  contra sus hijas. Por eso mover un subárbol de espacio se hace **de arriba abajo**: primero la nota (con su madre nueva) y luego
  sus descendientes en orden (`notes.updateMany`, en trozos de 100 y en el orden recibido). Al revés, una hija quedaría en un
  espacio distinto del de su madre y el trigger la rechazaría.
- **Ref:** [ADR-0083](../adr/0083-notas-en-arbol-con-un-espacio-por-proyecto.md)

### Trigger `enforce_note_comment` (comentarios de las notas)

- **Síntoma:** `note does not belong to owner …` o `parent … is not a thread of note …` al comentar o responder.
- **Causa:** la nota es de otro dueño, o la respuesta cuelga de otra respuesta (solo hay un nivel) o de un hilo de otra nota. Además,
  dos `check` impiden ancla o `resolved_at` en una respuesta: solo los lleva el comentario que abre el hilo.
- **Solución:** el core ya lo valida (`m.comments.reply` usa siempre la raíz del hilo); el trigger es la última barrera.
- **Ref:** [ADR-0079](../adr/0079-comentarios-anclados-en-las-notas.md)

### Triggers de Inversiones (`enforce_invest_trade`, `enforce_invest_price`)

- **Síntoma:** `account … is not an investment account of owner …`, `instrument … does not belong to owner …` o
  `instrument … is quoted in EUR: fx_rate must be null` al apuntar una operación o un precio.
- **Causa:** la operación va a una cuenta que no es de tipo `investment` (o de otro dueño), el instrumento es de otro dueño, o lleva
  tipo de cambio un instrumento que cotiza en euros. El core ya lo valida; el trigger es la última barrera
  ([ADR-0086](../adr/0086-inversiones-libro-de-operaciones-y-cartera-derivada.md), migración `20261110180000_inversiones`).
- **Ojo:** la base **no** impide cambiar de tipo una cuenta que ya tiene operaciones (el trigger mira la operación, no la cuenta): eso lo
  frena el core. Si alguien lo hace por SQL, las operaciones siguen ahí y la cuenta deja de valer su cartera.
- **Ojo:** `external_id` es único **por cuenta** en las operaciones (`invest_trades_external_uq`, también entre las archivadas: lo que
  archivas no vuelve con la siguiente carga) y **por dueño** en los instrumentos. Una repetida da `23505`; el store de memoria lanza
  `DuplicateError` con el mismo código, y el core los reconoce igual con `isDuplicate`.
- **Ojo:** `exposure` se valida en la base con `invest_exposure_ok` (objeto con claves ISO en mayúsculas, enteros de 1 a 10 000 que suman
  10 000 como mucho). `{}` es «sin reparto». Las claves ajenas de las operaciones a cuentas e instrumentos no tienen `on delete`, como
  las de los movimientos (ver «Finanzas: la vista de saldos…»); los precios se van con su instrumento.
- **Últimos precios:** `invest_latest_prices(owner, instrument_ids, on_or_before, per_instrument)` (`security invoker`, el dueño como
  parámetro) da los N últimos de cada instrumento en una llamada; no pidas precios instrumento a instrumento.

### Inversiones: tablas nuevas (pasos manuales)

- **Síntoma:** la app o el MCP fallan con `relation "public.invest_instruments" does not exist` o
  `Could not find the function public.invest_latest_prices`.
- **Solución:** aplica `supabase/migrations/20261110180000_inversiones.sql` **después** de `20261110120000_fx_rates` (no depende de ella,
  pero van en ese orden). Lleva RLS por dueño, `require_mfa` y las tres tablas en `supabase_realtime`. Si usas `apply_migration` del MCP
  de Supabase, alinea la versión (arriba). Hasta la pantalla de Inversiones, la web no se suscribe a estas tablas (`SYNC_TABLES`):
  se añaden con la pantalla, cuando la migración ya esté aplicada.
- **Probado:** la migración pasó en PGlite (Postgres 17 en WASM) sobre todas las anteriores, con *stubs* de `auth` y de los roles de
  Supabase: RLS por dueño, `require_mfa` con `aal1`/`aal2`, los `check`, los triggers, los índices únicos, `invest_latest_prices` y el
  borrado en cascada de un usuario. **Aplicada en remoto el 12-11-2026** (las tres tablas, la RPC y Realtime, comprobados).

### Comentarios de las notas (pasos manuales)

- **Síntoma:** la app o el MCP fallan al comentar con `relation "public.note_comments" does not exist`, o las herramientas
  `list_note_comments`… no salen en claude.ai.
- **Causa:** la tabla llega con la migración `20261106120000_comentarios_en_notas`, y las herramientas con el MCP recompilado.
- **Solución:** aplica la migración en Supabase (lleva RLS y `require_mfa`, y añade la tabla a `supabase_realtime`) y vuelve a desplegar la
  función `mcp` (`pnpm --filter @muninn/mcp build:edge` y el `functions deploy` de [gotchas/mcp](mcp.md#mcp-remoto-pasos-manuales)). En
  claude.ai, el conector puede tardar en ver las herramientas nuevas: desconéctalo y vuelve a conectarlo.
- **Probado:** la migración pasó en PGlite (Postgres 17 en WASM) con *stubs* de `auth` y de las funciones de Supabase: RLS por dueño,
  `require_mfa`, los triggers, los `check` y el borrado en cascada con la nota. Ya está aplicada en remoto (comprobado el 12-11-2026).

### `or()` de PostgREST y caracteres especiales

- **Síntoma:** una búsqueda con comas, paréntesis o comillas rompe la consulta.
- **Causa:** esos caracteres forman parte de la sintaxis del filtro `or=(…)`.
- **Solución:** `likeWords()` en `supabase-store.ts` los elimina y parte la búsqueda en palabras; `allWordsFilter()` monta el
  `and(or(…),or(…))` para que cada palabra esté en alguna columna. Reutilízalas en las búsquedas nuevas (una columna: un `ilike`
  por palabra). El `memory-store` busca con el mismo criterio.

### `apply_migration` (MCP de Supabase) pone su propia versión

- **Síntoma:** `supabase db push` quiere volver a aplicar una migración que ya está en remoto, o
  `list_migrations` muestra versiones que no coinciden con los ficheros de `supabase/migrations/`.
- **Causa:** la herramienta `apply_migration` registra la migración con la hora actual
  (`20261019115552_init`), no con el timestamp del nombre del fichero.
- **Solución:** tras aplicarla, alinea la versión con el fichero:
  `update supabase_migrations.schema_migrations set version = '<timestamp del fichero>' where name = '<nombre>';`
- **Ojo:** si la pegas en el **SQL Editor**, no queda registrada en absoluto: `supabase db push` y la integración de GitHub intentarán
  aplicarla otra vez (ver la entrada siguiente). Para registrarla sin volver a ejecutarla:
  `insert into supabase_migrations.schema_migrations (version, name) values ('<timestamp>', '<nombre>');`

### El check «Supabase Preview» falla en `main` con «already exists»

- **Síntoma:** en cada push a `main` (release) el check de la integración de Supabase sale en rojo con, por ejemplo,
  `column "session_id" of relation "push_subscriptions" already exists (SQLSTATE 42701)`, y `list_branches` muestra la rama `main`
  en `MIGRATIONS_FAILED`. Las PRs a `develop` sí pasan.
- **Causa:** la integración de GitHub, al llegar algo a `main`, aplica **en producción** los ficheros de `supabase/migrations/` que no
  tienen fila en `supabase_migrations.schema_migrations`. Las ramas de preview de las PRs parten de una base vacía y aplican todo
  desde cero, por eso no fallan. Si una migración se aplicó a mano en el SQL Editor (sin fila en el historial), el check la ejecuta
  otra vez y choca con lo que ya existe; mientras no se repare, las de detrás tampoco se aplican.
  A 30-11-2026 estaban así las siete de la `20261031120000_push_por_sesion` a la `20261110180000_inversiones`, todas aplicadas
  de verdad en producción (comprobado objeto a objeto, solo en lectura).
- **Solución:** registrar el historial, **no** hacer idempotentes los ficheros ni editarlos. Varias no se pueden repetir sin efectos
  (copian datos, borran funciones, añaden a la publicación de Realtime), y un `create or replace` repetido pisaría en silencio lo que
  haya en producción si difiere del fichero. Primero comprueba en lectura que los objetos de cada migración existen; después, en el
  SQL Editor:

  ```sql
  insert into supabase_migrations.schema_migrations (version, name) values
    ('20261031120000', 'push_por_sesion'),
    ('20261105150000', 'nombre_de_sesion'),
    ('20261105180000', 'aviso_dispositivo_nuevo'),
    ('20261106090000', 'notas_en_arbol'),
    ('20261106120000', 'comentarios_en_notas'),
    ('20261110120000', 'fx_rates'),
    ('20261110180000', 'inversiones')
  on conflict (version) do nothing;
  ```

  `list_migrations` debe listar entonces todos los ficheros. El check lo confirma en la siguiente PR `develop` → `main`: ya no
  vuelve a ejecutar estas siete y solo aplica las nuevas de esa release.
- **Para que no vuelva a pasar:** una migración que pegas a mano en producción se registra en el historial en ese mismo momento,
  con el timestamp y el nombre de su fichero. Mejor aún, que la aplique la integración al fusionar en `main`.

### Funciones RPC que leen datos del usuario: `security invoker` y el dueño como parámetro

- **Síntoma:** una RPC devuelve filas de otros usuarios, o no devuelve nada cuando la llama el MCP.
- **Causa:** `security definer` se salta el RLS; y con la service role (MCP) `auth.uid()` es `null`, así que filtrar por él no sirve.
- **Solución:** para lecturas, `security invoker` (el RLS de la tabla, segundo factor incluido, sigue mandando) y el `owner` como
  parámetro, que el store pasa siempre (`activity_latest_by_project(owner, project_ids)`). Los ids van en el cuerpo de la RPC, no en
  la URL: no hace falta trocearlos con `inChunks`. Si es «el último por grupo», `cross join lateral (… order by … desc limit 1)`
  sobre un índice `(grupo, fecha desc)` lee una fila por grupo.

### Funciones con `search_path` fijo

- **Síntoma:** el asesor de seguridad avisa de *Function Search Path Mutable*.
- **Solución:** toda función lleva `set search_path = ''` y califica los objetos (`public.board_columns`).
  `now()` y demás funciones de `pg_catalog` no necesitan prefijo.

### El correo de acceso lleva el código, no un enlace

- **Síntoma:** al pedir el código llega un correo con un enlace «Log In» y ningún número, o el enlace abre
  Safari en lugar de la PWA.
- **Causa:** las plantillas por defecto de Supabase (*Magic link* y *Confirm sign up*) solo traen
  `{{ .ConfirmationURL }}`. El primer acceso de un correo nuevo usa *Confirm sign up*; los siguientes, *Magic link*.
- **Solución:** en **Authentication › Emails › Templates**, pega `supabase/templates/acceso.html` en *Magic link*
  y `registro.html` en *Confirm sign up*, con los asuntos de `supabase/templates/README.md`. Al cambiarlas, pruébalas
  sirviéndolas con Vite (`http://localhost:5173/@fs/<ruta del repo>/supabase/templates/acceso.html`).
- **Ref:** [ADR-0022](../adr/0022-auth-y-sesion.md)

### Correos de Supabase Auth en el idioma de la cuenta (paso manual)

- **Síntoma:** el código de entrada llega en inglés a una cuenta en español (o al revés), o el asunto sale con
  `{{ if … }}` a la vista.
- **Causa:** Supabase no tiene plantillas por idioma ni las lee del repo en el proyecto alojado: hay una sola por tipo, y
  se pega a mano. El idioma lo decide la propia plantilla con `user_metadata.locale` (`{{ .Data.locale }}`), que pone la
  app (`sendEmailCode` al crear la cuenta y `mail-locale.ts` al entrar o cambiar de idioma). Una cuenta que no ha vuelto a
  abrir la app desde el cambio no lo tiene y recibe el correo en inglés.
- **Solución:** pega `acceso.html` y `registro.html` **y sus asuntos** (los de `supabase/templates/README.md`, en una
  línea; el asunto también es una plantilla). Antes de guardar, mira la vista previa del panel: un error de sintaxis de
  Go no se ve hasta que se envía. Para probar: Ajustes › Apariencia › Idioma en español, cierra sesión y pide el código.
- **Ojo:** `eq .Data.locale "es"` a secas falla si la cuenta no tiene `locale`; por eso va con `with .Data` y `printf "%v"`.
- **Ref:** [ADR-0077](../adr/0077-i18n-ingles-por-defecto-con-i18next.md)

### Activar GitHub OAuth (paso manual)

- **Síntoma:** en la pantalla de entrada no sale «Continuar con GitHub».
- **Causa:** el botón solo aparece si `GET /auth/v1/settings` dice que GitHub está activado, y eso se configura en el panel de
  Supabase y en GitHub; no se puede hacer desde el código.
- **Solución:**
  1. En GitHub: **Settings › Developer settings › OAuth Apps › New OAuth App**. Nombre «Muninn»; *Homepage URL* = la de la PWA (de
     momento, `http://localhost:5173`); *Authorization callback URL* = `https://yjzzubpxikpvukymgfkt.supabase.co/auth/v1/callback`
     (la misma que enseña Supabase en el paso 2). Registra la app y pulsa **Generate a new client secret**: copia el *Client ID* y el secreto.
  2. En Supabase (proyecto `muninn`): **Authentication › Sign In / Providers › GitHub**: actívalo, pega el *Client ID* y el *Client Secret*
     y guarda.
  3. En **Authentication › URL Configuration**, comprueba que *Redirect URLs* tiene `http://localhost:5173/**`, `http://localhost:5174/**` y la
     dirección de la PWA publicada (ver «Site URL y Redirect URLs»).
  4. Prueba: en la web (no en Tauri) sale «Continuar con GitHub»; al volver, Ajustes › Cuenta dice «GitHub».
- **Ojo:** si el correo de tu cuenta de GitHub es el mismo con el que entras con código, comprueba que ves tus mismos datos; si ves una
  cuenta vacía, Supabase creó un usuario distinto (vincula las identidades en **Authentication › Users**).
- **Ref:** [ADR-0022](../adr/0022-auth-y-sesion.md)

### SMTP de serie: solo envía al equipo y con límite

- **Síntoma:** `Email address not authorized` al pedir el código con un correo cualquiera, o
  `over_email_send_rate_limit` tras unos pocos intentos.
- **Causa:** sin SMTP propio, Supabase solo envía a los miembros del equipo de la organización y tiene un
  límite bajo de correos por hora.
- **Solución:** SMTP propio en **Authentication › Emails › SMTP Settings**. Usamos **Resend** (región eu-west-1):
  host `smtp.resend.com`, puerto `465`, usuario `resend`, contraseña = API key de Resend con *Sending access*
  solo para el dominio, y remitente `Muninn <no-reply@<dominio verificado>>`. El dominio se verifica en
  Resend con sus registros DNS (MX y SPF en `send.<dominio>`, DKIM en `resend._domainkey`, y un DMARC).
  Con SMTP propio, el límite sube a 30 correos por hora (ajustable en **Authentication › Rate Limits**).
- **Ojo:** sin SMTP propio, el panel tampoco deja guardar las plantillas de correo.

### Realtime: la tabla debe estar en la publicación

- **Síntoma:** una tabla se sincroniza entre dispositivos en unas y en otras no; `user_settings` no lo hacía.
- **Causa:** Supabase Realtime solo emite los cambios de las tablas de `supabase_realtime`. El esquema inicial añadió cinco; los
  ajustes se añadieron después (`20261019150000_realtime_user_settings`).
- **Solución:** `alter publication supabase_realtime add table …` en una migración nueva, con la guarda de la existente
  (si la tabla ya está, `add table` da error). Comprueba con
  `select tablename from pg_publication_tables where pubname = 'supabase_realtime'`. Y añádela a `SYNC_TABLES` en la web.
- **Ojo:** con la identidad de réplica por defecto, un `delete` solo trae la clave primaria; por eso la UI archiva.

### Site URL y Redirect URLs

- **Síntoma:** al volver de GitHub se acaba en `http://localhost:3000` o en la URL equivocada.
- **Causa:** Supabase solo redirige a direcciones de la lista permitida; si no está, usa la *Site URL*.
- **Solución:** en **Authentication › URL Configuration**, *Site URL* con la dirección principal y en
  *Redirect URLs* `http://localhost:5173/**`, `http://localhost:5174/**`, la del despliegue de la PWA y
  `muninn://auth/callback` (GitHub en la app de escritorio, [ADR-0059](../adr/0059-deep-links-para-oauth-en-escritorio.md)).

### Probar RLS sin crear usuarios

- Simula una sesión en SQL dentro de una transacción:
  `begin; set local role authenticated; set local request.jwt.claims = '{"sub":"<uuid>","role":"authenticated"}'; select … ; rollback;`
  Con un `sub` que no es el dueño, las consultas devuelven 0 filas y los `insert` con su `owner_id` fallan
  con *new row violates row-level security policy*. Con `set local role anon`, todo devuelve 0 filas.

### Probar el segundo factor en el servidor

- **Síntoma:** con el segundo factor activado, la app (o claude.ai) ve listas vacías, o al vincular un repo sale *Conectar GitHub
  requiere el segundo factor*.
- **Causa:** es lo esperado con un token `aal1` (ADR-0062): la política `require_mfa` filtra todas las filas y no da error en los
  `select`. Solo pasa si la cuenta tiene un factor `verified` en `auth.mfa_factors`; vincular GitHub exige `aal2` siempre.
- **Solución:** completar el segundo factor (la app lo pide al entrar). Para comprobar la migración sin tocar datos, en el editor SQL:
  `begin;`, crea en `auth.users` dos usuarios de prueba, a uno dale un factor `totp` `verified` en `auth.mfa_factors`, un proyecto a
  cada uno, y con `set local role authenticated; set local request.jwt.claims = '{"sub":"<id>","role":"authenticated","aal":"aal1"}';`
  comprueba: con factor y `aal1`, `select count(*) from projects` da 0 y `list_my_sessions()` falla con 42501; con `aal2`, da 1 y
  vincular un repo funciona; sin factor y `aal1`, ve su proyecto y lo renombra, pero vincular un repo falla y desvincularlo no. Termina
  con `rollback;`.

### `github_outbox` antes que cualquier tarea de GitHub

- **Síntoma:** completar o reabrir una tarea con la insignia GitHub falla con `relation "github_outbox" does not exist` y se deshace.
- **Causa:** el core apunta en `github_outbox` cada cambio de estado de una tarea de GitHub ([ADR-0031](../adr/0031-sync-github-issues-tareas.md)),
  y la tabla llega con la migración `20261020000000_github_outbox`.
- **Solución:** aplica esa migración **antes** de desplegar la función (paso 1 de abajo). Las tareas manuales no tocan la tabla.

### Una Edge Function que llama el navegador necesita CORS

- **Síntoma:** desde la app, `functions.invoke` falla con *Failed to send a request to the Edge Function* (o un error de CORS en la
  consola), pero con `curl` la función responde bien.
- **Causa:** `functions.invoke` manda `Authorization` y `apikey`, así que el navegador hace antes un `OPTIONS` (preflight). Si la función
  no lo contesta con las cabeceras `access-control-allow-*`, el navegador corta la petición. `curl` no hace preflight.
- **Solución:** contesta `OPTIONS` con 204 y pon las mismas cabeceras en todas las respuestas, también en las de error. Mira `cors` en
  `supabase/functions/github/index.ts`. Compruébalo con `curl -i -X OPTIONS <url>`.

### Sincronización con GitHub (pasos manuales)

- **Síntoma:** en Ajustes › Integraciones sale «Aún no ha llegado ninguna issue» aunque el proyecto tenga repositorio.
- **Causa:** la sincronización necesita un token, secretos, una Edge Function desplegada, el webhook en GitHub y un cron; nada de eso se
  puede hacer desde el código ([ADR-0031](../adr/0031-sync-github-issues-tareas.md)).
- **Solución**, en este orden:
  1. **Migración.** Aplica `supabase/migrations/20261020000000_github_outbox.sql` (SQL Editor o `supabase db push`). Si usas `apply_migration`
     del MCP de Supabase, alinea la versión (ver «`apply_migration` pone su propia versión»).
  2. **Token de GitHub.** GitHub › **Settings › Developer settings › Personal access tokens › Fine-grained tokens › Generate new token**:
     nombre «Muninn sync», caducidad de un año como mucho (apúntate renovarlo), *Repository access* = **Only select repositories** (los que
     vincules), *Permissions › Repository › Issues* = **Read and write** (*Metadata: Read* se añade solo). Copia el token.
  3. **Secretos de la función.** Supabase (proyecto `muninn`) › **Edge Functions › Secrets** (o `supabase secrets set NOMBRE=valor`):
     - `GITHUB_TOKEN` = el token del paso 2.
     - `GITHUB_WEBHOOK_SECRET` = una cadena aleatoria (`openssl rand -hex 32`).
     - `MUNINN_SYNC_SECRET` = otra cadena aleatoria distinta.
     - `MUNINN_USER_ID` = tu id de usuario (**Authentication › Users**, columna UID).
     - `MUNINN_TIME_ZONE` = `Europe/Madrid` (opcional; es el valor por defecto).
     `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` ya los pone Supabase.
  4. **Desplegar.** Con la CLI de Supabase iniciada (`supabase login`):
     `pnpm --filter @muninn/core build:edge` y después
     `supabase functions deploy github --no-verify-jwt --project-ref yjzzubpxikpvukymgfkt`.
     `--no-verify-jwt` es necesario: GitHub y el cron no mandan un JWT; la función comprueba su propia firma o secreto.
  5. **Webhook.** En cada repo vinculado: **Settings › Webhooks › Add webhook**. *Payload URL* =
     `https://yjzzubpxikpvukymgfkt.supabase.co/functions/v1/github/webhook`, *Content type* = `application/json`, *Secret* =
     `GITHUB_WEBHOOK_SECRET`, *Which events* = **Let me select individual events › Issues** (desmarca *Pushes*). Al guardar, en
     **Recent Deliveries** el `ping` debe dar 200.
  6. **Cron.** En **Database › Extensions**, activa `pg_cron` y `pg_net`. En el SQL Editor (cambia `<MUNINN_SYNC_SECRET>`):
     ```sql
     select vault.create_secret('<MUNINN_SYNC_SECRET>', 'muninn_sync_secret');
     select cron.schedule('muninn-github-sync', '*/5 * * * *', $$
       select net.http_post(
         url := 'https://yjzzubpxikpvukymgfkt.supabase.co/functions/v1/github/sync',
         headers := jsonb_build_object(
           'content-type', 'application/json',
           'x-muninn-sync-secret',
           (select decrypted_secret from vault.decrypted_secrets where name = 'muninn_sync_secret')
         ),
         body := '{}'::jsonb,
         timeout_milliseconds := 30000
       );
     $$);
     ```
  7. **En la app.** Activa el módulo GitHub (Ajustes › Módulos) y vincula el repo en **Ajustes › Integraciones**.
- **Verificar:** lanza una sincronización a mano con
  `curl -X POST -H "x-muninn-sync-secret: <MUNINN_SYNC_SECRET>" https://yjzzubpxikpvukymgfkt.supabase.co/functions/v1/github/sync`:
  responde con lo creado por repo (`repos[].created`) y la cola (`outbox`). Los fallos de la función salen en **Edge Functions › github ›
  Logs**; los de la cola, en `github_outbox.last_error` (`select * from github_outbox where processed_at is null`). Las comprobaciones de
  uso real están en la pila «Pruebas finales» del [ROADMAP](../ROADMAP.md).
- **Mantenimiento:** la cola guarda lo procesado. De vez en cuando (o con otro `cron.schedule`):
  `delete from github_outbox where processed_at < now() - interval '30 days';`
- **Selector de repos:** Integraciones pide la lista a `GET /github/repos` ([ADR-0035](../adr/0035-repos-de-github-desde-la-funcion.md)).
  Si sale «No se pudo cargar la lista de repositorios», mira **Edge Functions › github › Logs**: un 401 es que la sesión no es la de
  `MUNINN_USER_ID`; un 500 con `Listar repositorios: 401`, que el token ha caducado. Si sale «El token no tiene acceso a …» al elegir
  un repo, edita el token en GitHub y añade el repo en *Repository access*.
- **Ojo:** la lista trae **todos** los repos públicos de la cuenta aunque el token sea *fine-grained* y no los tenga: todo token lee los
  públicos. Por eso, al elegir uno público, la app pregunta a `GET /github/access?repo=…`, que intenta crear una issue sin título (422 =
  tiene permiso; 403/404 = no). No lo «arregles» filtrando con `permissions` del repo: ese es el permiso del usuario, no el del token.
- **Ojo:** si renombras el repo en GitHub, cambia también su `github_repo` en Integraciones; las tareas ya importadas siguen con el id del
  nombre antiguo y la siguiente sincronización crearía otras nuevas (archiva las viejas).

### Finanzas: la vista de saldos y el límite de 1000 filas

- **Síntoma:** el saldo de una cuenta no cuadra con la lista de movimientos, o la lista se corta en 1000.
- **Causa:** PostgREST devuelve como mucho `max-rows` filas por petición (1000 en Supabase). Sumar en el cliente con una sola petición
  perdería movimientos.
- **Solución:** el saldo lo suma la vista `finance_account_totals` (`security_invoker = true`: RLS de `finance_transactions` manda; sin esa
  opción, la vista vería las filas de todos). La lista de movimientos sin `limit` se pide por páginas de 1000 (`paged` en
  `supabase-store.ts`), ordenada por `date`, `created_at` e `id` para que las páginas no se solapen. Si algún día bajas `max-rows` del
  proyecto por debajo de 1000, baja también `PAGE`.
- **Ojo:** las claves ajenas de `finance_transactions` a cuentas y categorías no tienen `on delete` (`no action`, que se comprueba al
  final de la sentencia): no las cambies a `restrict`, o borrar un usuario fallaría según el orden de la cascada.
- **Ref:** [ADR-0037](../adr/0037-modelo-de-datos-de-finanzas.md)

### Suscripciones: un cobro, un movimiento

- `finance_transactions_subscription_date_uq` es único en `(subscription_id, date)` **entre los movimientos sin archivar**: apuntar el mismo
  cobro dos veces a la vez da `23505`, pero tras archivarlo («Deshacer») se puede volver a apuntar. Si añades otra forma de crear cobros
  (un cron que apunte solo), cuenta con ese índice en lugar de comprobar antes en el cliente.
- **Ref:** [ADR-0038](../adr/0038-suscripciones-avisan-y-se-confirman.md), migración `20261021140000_finance_subscriptions`

### Noticias: descarga con la Edge Function (pasos manuales)

- **Síntoma:** en Noticias, «Actualizar» dice «Las noticias aún no se descargan desde aquí» y no llegan artículos.
- **Causa:** la descarga la hace la Edge Function `news` con un cron ([ADR-0042](../adr/0042-noticias-rss-con-descarga-en-servidor.md)), y está
  **desplegada desde el 26 de octubre** (cron `muninn-news-fetch`, minuto 7 de cada hora). Si vuelve a pasar, revisa que siga
  desplegada y sus logs. Las tablas (`20261022140000_news`) ya están aplicadas (22 de octubre, versión alineada).
- **Solución** (fase final), en este orden:
  1. **Empaquetar:** `pnpm --filter @muninn/core build:edge` (genera `supabase/functions/news/_core/muninn.js`, fuera de git).
  2. **Desplegar** con la CLI (`npx supabase@2 login` una vez):
     `npx supabase@2 functions deploy news --no-verify-jwt --project-ref yjzzubpxikpvukymgfkt --use-api`. `--no-verify-jwt` porque el cron no
     manda JWT; la función comprueba su secreto o la sesión. Usa los secretos que ya existen: `MUNINN_SYNC_SECRET` (el mismo del cron de
     GitHub) y, opcional, `MUNINN_TIME_ZONE`. `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY` los pone Supabase.
  3. **Probar a mano:** `curl -X POST -H "x-muninn-sync-secret: <MUNINN_SYNC_SECRET>" https://yjzzubpxikpvukymgfkt.supabase.co/functions/v1/news/fetch`
     responde `{ users, results: [{ sources, added, notModified, errors }], pruned }`. Sin secreto ni sesión, 401.
  4. **Cron cada hora** (en el SQL Editor; `pg_cron`, `pg_net` y el secreto `muninn_sync_secret` del Vault ya existen por GitHub):
     ```sql
     select cron.schedule('muninn-news-fetch', '7 * * * *', $$
       select net.http_post(
         url := 'https://yjzzubpxikpvukymgfkt.supabase.co/functions/v1/news/fetch',
         headers := jsonb_build_object(
           'content-type', 'application/json',
           'x-muninn-sync-secret',
           (select decrypted_secret from vault.decrypted_secrets where name = 'muninn_sync_secret')
         ),
         body := '{}'::jsonb,
         timeout_milliseconds := 60000
       );
     $$);
     ```
  5. **En la app:** activa Noticias (Ajustes › Módulos), añade una fuente y pulsa «Actualizar»: llegan los artículos y la fuente pierde el
     aviso en rojo. Los errores de una fuente se ven bajo su nombre (`news_sources.last_error`); los de la función, en **Edge Functions ›
     news › Logs**.
- **Ojo:** el cron borra los artículos **no guardados** de más de 30 días y los resúmenes de más de 120 (`pruneNews`). Es la única limpieza
  automática de datos de usuario: si cambias los plazos, cambia también el ADR.

### Divisas: tipos del BCE con la Edge Function (pasos manuales)

- **Síntoma:** `fx_rate` (MCP o asistente) dice «No hay tipo del BCE…» para el dólar, o la app falla con
  `relation "public.fx_rates" does not exist`.
- **Causa:** los tipos los trae la Edge Function `fx` con un cron ([ADR-0085](../adr/0085-divisas-tipos-del-bce-y-exposicion-por-instrumento.md));
  ni la tabla ni la función están en remoto hasta hacer estos pasos (subtarea 11 de «Inversiones I»).
- **Estado (12-11-2026):** todo hecho: migración aplicada, `fx` desplegada, histórico cargado (93 984 filas, del 02-01-2015
  al 11-11-2026), los dos crons activos y `mcp` redesplegado (versión 8) con `fx_rate`. Los pasos quedan para un entorno nuevo.
- **Ojo:** tras redesplegar `mcp`, un cliente que ya estaba conectado sigue con la lista de herramientas de antes (y su primera
  llamada puede dar 400 por la sesión vieja). Para ver `fx_rate`, abre una conversación nueva o desconecta y vuelve a conectar el
  conector.
- **Primera carga sin sacar el secreto:** en vez del `curl`, desde el SQL Editor con el del Vault (es asíncrona; la respuesta, en
  `net._http_response` con el id que devuelve):
  `select net.http_post(url := '…/functions/v1/fx/fetch', headers := <las mismas del cron>, body := '{}'::jsonb, timeout_milliseconds := 150000);`
- **Solución**, en este orden:
  1. **Migración:** aplica `supabase/migrations/20261110120000_fx_rates.sql`. Si usas `apply_migration` del MCP de Supabase, alinea la
     versión (arriba).
  2. **Empaquetar:** `pnpm --filter @muninn/core build:edge` (genera `supabase/functions/fx/_core/muninn.js`, fuera de git).
  3. **Desplegar:** `npx supabase@2 functions deploy fx --no-verify-jwt --project-ref yjzzubpxikpvukymgfkt --use-api`. Solo usa
     `MUNINN_SYNC_SECRET` (el del cron de GitHub); `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` los pone Supabase.
  4. **Primera carga (histórico desde 2015):** `curl -X POST -H "x-muninn-sync-secret: <MUNINN_SYNC_SECRET>"
     https://yjzzubpxikpvukymgfkt.supabase.co/functions/v1/fx/fetch`. Con la tabla vacía pide `eurofxref-hist.xml` (unos 8 MB) y guarda
     unas 94 000 filas en lotes de 1000; responde `{ file: "history", previous: null, latest, days, rows }`. Se puede repetir:
     es un `upsert` por divisa y día. Para forzar el histórico otra vez, cuerpo `{"history": true}`.
  5. **Cron de lunes a viernes** (SQL Editor). El BCE publica hacia las 16:00 de Fráncfort (14:00 o 15:00 UTC según el horario); el
     segundo pase cubre un retraso:
     ```sql
     select cron.schedule('muninn-fx-fetch', '20 15 * * 1-5', $$
       select net.http_post(
         url := 'https://yjzzubpxikpvukymgfkt.supabase.co/functions/v1/fx/fetch',
         headers := jsonb_build_object(
           'content-type', 'application/json',
           'x-muninn-sync-secret',
           (select decrypted_secret from vault.decrypted_secrets where name = 'muninn_sync_secret')
         ),
         body := '{}'::jsonb,
         timeout_milliseconds := 120000
       );
     $$);
     select cron.schedule('muninn-fx-fetch-late', '20 18 * * 1-5', $$ <el mismo cuerpo> $$);
     ```
  6. **Comprobar:** `select currency, date, rate from fx_rates where currency = 'USD' order by date desc limit 3;` y, desde Claude,
     «¿a cuánto está el dólar?» (`fx_rate`, tras redesplegar `mcp`).
- **Ojo:** los ficheros del BCE no son iguales: el diario va con comillas simples y una línea por divisa; los históricos, con comillas
  dobles y todo en una línea. `parseEcbRates` acepta los dos (tests con recortes reales). Si el cron se para, la siguiente pasada ve
  el hueco y pide `eurofxref-hist-90d.xml` (más de 4 días) o el histórico (más de 85): no hay que rellenar a mano.
- **Ojo:** el BCE no publica todas las divisas (falta TWD, por ejemplo). Lo que falte se queda sin tipo y el core devuelve `null`.

### Noticias: un artículo repetido no entra, aunque cambie el título

- `news_items` es único por `(source_id, guid)`: si la fuente edita un artículo (título o resumen), Muninn conserva el primero. Es a
  propósito (el `guid` es lo estable). Si una fuente no da `guid` ni `id`, el enlace hace de id: si cambia el enlace, sale otro artículo.

### Storage: la primera carpeta de la ruta es el dueño

- **Síntoma:** subir una imagen de proyecto falla con `new row violates row-level security policy`, o
  `createSignedUrl` devuelve `Object not found` aunque el archivo existe.
- **Causa:** las políticas de `storage.objects` del bucket `project-images` comparan
  `(storage.foldername(name))[1]` con `auth.uid()`. Una ruta que no empiece por el id del usuario no se puede escribir ni
  leer, y con la service role key `auth.uid()` es `null`.
- **Solución:** sube siempre con la sesión del usuario y con la ruta `<owner_id>/<project_id>/<archivo>`
  (`projectImages.upload` en `supabase-store.ts` ya la construye). Un bucket nuevo necesita sus propias políticas en
  una migración: Storage no hereda las de las tablas.
- **Ref:** [ADR-0055](../adr/0055-imagen-de-proyecto-en-storage.md)

### Sesiones de la cuenta: `auth.sessions` solo con las funciones

- **Síntoma:** Ajustes › Cuenta dice «No se pudo cargar la lista de sesiones», o la consola muestra
  `Could not find the function public.list_my_sessions`.
- **Causa:** el cliente no puede leer `auth.sessions` (el esquema `auth` no está expuesto). La lista y el cierre van por
  `list_my_sessions()` y `revoke_my_session(uuid)`, `security definer` y limitadas a `auth.uid()`
  (migración `20261029120000_account_sessions`). Sin la migración aplicada no existen.
- **Solución:** aplica la migración. Si cambias las funciones, que sigan sin devolver tokens y filtrando por `auth.uid()`, con
  `execute` solo para `authenticated`.
- **Ojo:** cerrar una sesión borra su fila y sus *refresh tokens*, pero su token de acceso sigue valiendo hasta que caduca (una hora
  como mucho, el *JWT expiry* del proyecto). Por eso la app dice «saldrá en menos de una hora». `is_current` compara con el claim
  `session_id` del JWT de quien pregunta.
- **Ojo:** las sesiones que abre el servidor OAuth (claude.ai) llevan el user agent de su backend (`python-httpx/…`), no el del
  navegador. Por eso `list_my_sessions()` devuelve también `app_name` (`auth.oauth_clients.client_name` por
  `auth.sessions.oauth_client_id`, migración `20261029170000_sesiones_con_app`); para cambiar sus columnas hay que hacer
  `drop function` + `create` y volver a dar los permisos. La app de escritorio se reconoce por `Muninn/<versión>` en el user agent,
  que añade `apps/desktop/src-tauri/src/lib.rs` (WebView2 manda el de Edge tal cual); desde la 0.10 lleva también el nombre del
  equipo, `Muninn/<versión> (PC-ALEX)` ([ADR-0081](../adr/0081-nombre-del-equipo-y-apps-agrupadas-en-sesiones.md)).
- **Ojo:** el nombre puesto a mano ([ADR-0082](../adr/0082-nombre-puesto-a-mano-en-cada-sesion.md)) vive en `session_names` y llega
  como `device_name` (migración `20261105150000_nombre_de_sesion`, que vuelve a crear `list_my_sessions`). Sin ella, la lista carga
  pero el lápiz falla con `Could not find the function public.name_my_session`. Aplícala **después** de `sesiones_con_app`.
- **Ref:** [ADR-0061](../adr/0061-seguridad-de-la-cuenta.md)

### Avisos push: la sesión la pone un trigger y cerrarla borra la fila

- **Síntoma:** un dispositivo desaparece de Ajustes › Notificaciones sin que nadie lo quite, o activar los avisos falla con
  «La sesión de este dispositivo está cerrada» (`hint` `session_closed`).
- **Causa:** `push_subscriptions.session_id` referencia `auth.sessions (id) on delete cascade` (migración `20261031120000_push_por_sesion`,
  [ADR-0074](../adr/0074-avisos-push-atados-a-la-sesion.md)). Cerrar esa sesión, por cualquier camino (fila, «En los demás», «En todos»,
  quitar una app, caducidad), borra la fila. El trigger `push_subscriptions_session` copia el `session_id` del JWT en cada escritura y
  rechaza la de un token cuya sesión ya no existe (vale hasta una hora tras cerrarla).
- **Solución:** es intencionado. No mandes `session_id` desde el cliente ni lo pongas en el `upsert` del store: lo pone el trigger. Con la
  service role (sin `session_id` en el JWT) el trigger no toca la columna. Las filas de antes de la migración quedan con `null` y no se
  borran en cascada.

### Con el segundo factor activado, el MCP remoto no ve nada

- **Síntoma:** al activar el segundo factor, claude.ai (o cualquier cliente del MCP remoto por OAuth) responde vacío o «Proyecto … no
  existe». Reconectar el conector no lo arregla.
- **Causa:** el servidor exige `aal2` en RLS desde el 29 de octubre ([ADR-0062](../adr/0062-aal2-para-integraciones-sensibles.md)), y los
  tokens del servidor OAuth de Supabase son `aal1`, también al reconectar después de activarlo (`auth.sessions.aal` de la sesión con
  `oauth_client_id`). Comprobado en la fase final, paso 4d, con el consentimiento servido por `main`, que aún no pide el código: falta
  ver si con el de `develop` cambia.
- **Solución:** [ADR-0064](../adr/0064-apps-oauth-aprobadas-con-segundo-factor.md) y [ADR-0066](../adr/0066-aprobacion-oauth-atada-a-una-sesion.md),
  migración `20261029200000_oauth_mfa_grants`: `/oauth/consent` con una sesión `aal2` apunta la **autorización** en `oauth_mfa_grants`; el
  trigger `oauth_mfa_grants_bind` de `auth.sessions` ata la fila a la sesión que nace al canjear el código, y `mfa_satisfied()` solo deja
  pasar esa sesión. Hasta aplicar la migración y publicar `develop` en `main`, no actives el segundo factor en una cuenta que use el MCP
  remoto. Una sesión sin fila (app conectada antes de activarlo, o Supabase que vuelve sin preguntar porque ya diste permiso): **Quitar
  acceso** y reconectar. Prueba la migración con `supabase/tests/oauth_mfa_grants.sql` (deshace todo al acabar).
- **Ojo:** no atar la fila a la **app** (`client_id`) sin más: quien solo tenga el código del correo puede aprobar por la API de Auth,
  sin pasar por `/oauth/consent`, desde su propia cuenta de la misma app (ADR-0066). Las funciones de sesiones usan
  `mfa_satisfied_strict()` (sin la excepción OAuth); una función `security definer` nueva que no deba abrirse a las apps, igual.
  `mfa_satisfied()` lee `oauth_mfa_grants`, que tiene `require_mfa`: no se repite en bucle porque la función es de `postgres`, que se
  salta el RLS; si cambias el dueño, cambia eso. Si Supabase cambia `auth.sessions` u `oauth_authorizations`, el trigger avisa
  (`raise warning`) y la sesión nace sin acceso, sin romper la entrada.
- **Ojo:** cerrar la sesión de claude.ai en **Sesiones y dispositivos**, «En los demás» o «En todos», y desactivar el segundo factor
  invalidan el conector: hay que reconectarlo en claude.ai. Al reconectar, cierra antes la sesión de Muninn en el navegador (o usa una
  ventana privada): si no, el consentimiento se aprueba (200 en los logs de Auth) pero claude.ai nunca canjea el código y dice «Error
  Starting Authentication». MFA TOTP se activa en **Authentication › Multi-Factor** (lo está por
  defecto); quitar un factor confirmado exige una sesión `aal2`, por eso «Desactivar» pide un código antes.

### Aviso de dispositivo nuevo (pasos manuales)

- **Síntoma:** entras desde otro dispositivo y no llega ningún correo, o la función `security` responde 500 con «Faltan los secretos…».
- **Causa:** el aviso ([ADR-0080](../adr/0080-aviso-por-correo-de-dispositivo-nuevo.md)) necesita la migración, la Edge Function
  `security`, tres secretos y un cron. Sin el cron no se mira ninguna sesión: no hay *trigger* en `auth.sessions`, a propósito.
- **Solución,** en este orden:
  1. **Migración:** aplica `supabase/migrations/20261105180000_aviso_dispositivo_nuevo.sql` (SQL Editor o `npx supabase@2 db push`). Si
     usas `apply_migration` del MCP de Supabase, alinea la versión (arriba).
  2. **Secretos** (Supabase › **Edge Functions › Secrets**): `RESEND_API_KEY` (la misma clave de Resend que la contraseña del SMTP;
     necesita *Sending access*), `MUNINN_MAIL_FROM` (p. ej. `Muninn <avisos@send.<dominio>>`, del dominio verificado en Resend) y
     `MUNINN_APP_URL` (la URL publicada, sin barra final). Reutiliza `MUNINN_SYNC_SECRET` y, opcional, `MUNINN_TIME_ZONE`.
  3. **Desplegar:** `pnpm --filter @muninn/core build:edge` (genera `supabase/functions/security/_core/muninn.js`, fuera de git) y
     `npx supabase@2 functions deploy security --no-verify-jwt --project-ref yjzzubpxikpvukymgfkt --use-api`.
  4. **Cron cada 5 minutos** (SQL Editor):
     ```sql
     select cron.schedule('muninn-login-alerts', '*/5 * * * *', $$
       select net.http_post(
         url := 'https://yjzzubpxikpvukymgfkt.supabase.co/functions/v1/security/login-alerts',
         headers := jsonb_build_object(
           'content-type', 'application/json',
           'x-muninn-sync-secret',
           (select decrypted_secret from vault.decrypted_secrets where name = 'muninn_sync_secret')
         ),
         body := '{}'::jsonb,
         timeout_milliseconds := 30000
       );
     $$);
     ```
  5. **Comprobar:** la primera pasada apunta en silencio tus dispositivos con nombre de las últimas 24 h (`select * from
     known_devices`). Entra desde un navegador sin nombre (otro navegador, una ventana privada): entre 2 y 7 minutos después llega el
     correo, y `login_alert_log.emailed_at` tiene fecha. Ponle nombre a esa sesión y vuelve a entrar desde ahí: no avisa. La respuesta de
     la función está en `net._http_response`.
- **Ojo:** como mucho un correo al día por cuenta (Resend gratuito): para repetir la prueba el mismo día, borra el `emailed_at` de tu
  última fila en `login_alert_log`. Una sesión de hace más de 24 h que no se miró (cron parado) ya no se avisa nunca.
