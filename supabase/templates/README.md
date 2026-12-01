# Plantillas de correo de Supabase Auth

Se pegan a mano en el panel: **Authentication › Emails › Templates** (proyecto `muninn`). Supabase no las lee del repo
en el proyecto alojado (`config.toml` solo vale para el entorno local), así que cada cambio aquí es un paso manual.

| Plantilla en Supabase | Fichero | Asunto |
|---|---|---|
| Magic link | [`acceso.html`](acceso.html) | ver abajo |
| Confirm sign up | [`registro.html`](registro.html) | ver abajo |

Asuntos (se pegan tal cual, en una línea):

- *Magic link*:
  `{{ $es := false }}{{ with .Data }}{{ if eq (printf "%v" .locale) "es" }}{{ $es = true }}{{ end }}{{ end }}{{ if $es }}{{ .Token }} es tu código de Muninn{{ else }}{{ .Token }} is your Muninn code{{ end }}`
- *Confirm sign up*:
  `{{ $es := false }}{{ with .Data }}{{ if eq (printf "%v" .locale) "es" }}{{ $es = true }}{{ end }}{{ end }}{{ if $es }}{{ .Token }} es tu código para crear tu cuenta de Muninn{{ else }}{{ .Token }} is your code to create your Muninn account{{ end }}`

- **En el idioma de la cuenta** ([ADR-0077](../../docs/adr/0077-i18n-ingles-por-defecto-con-i18next.md), fase 5): las
  dos plantillas leen `user_metadata.locale` (`{{ .Data.locale }}`). Con `es`, en español; si no, en inglés. La app lo
  pone al pedir el código para crear la cuenta (`sendEmailCode`, con el idioma de la pantalla) y lo pone al día al entrar
  y al cambiar de idioma (`apps/web/src/lib/mail-locale.ts`).
- `printf "%v"` y el `with` evitan que la plantilla falle si la cuenta aún no tiene `locale` (cuentas de antes de esto).
- Solo llevan el **código** (`{{ .Token }}`), sin enlace: el enlace no inicia sesión en la PWA de iPhone ni en
  el escritorio ([ADR-0022](../../docs/adr/0022-auth-y-sesion.md)).
- HTML de correo: tablas y estilos en línea (Gmail y Outlook ignoran casi todo el CSS de `<style>`), sin SVG
  ni imágenes externas, y ancho máximo de 480 px.
- Las demás plantillas (*Change email address*, *Reset password*, *Invite user*, *Reauthentication*) no se usan: Muninn
  no tiene contraseñas, invitaciones ni cambio de correo. Si alguna se empieza a usar, se escribe aquí con el mismo
  patrón de idioma.
