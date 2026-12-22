# ADR-0091: Reparto de la nómina en grupos con objetivo, y devoluciones enlazadas a su gasto

- **Estado:** Aceptado (22 de diciembre de 2026, por Alex, en la PR [#181](https://github.com/lopezz-dev/muninn/pull/181))
- **Fecha:** 2026-12-22
- **Área:** core, db, mcp, ui
- **Reemplaza a:** en parte a [ADR-0039](0039-panel-mensual-y-tasa-de-ahorro.md) (la **tasa de ahorro** y el gasto por categoría).
  El resto del ADR-0039 y todo el [ADR-0089](0089-ahorro-inversion-y-libre-como-variacion-neta.md) siguen vigentes
- **Relacionado:** [ADR-0037](0037-modelo-de-datos-de-finanzas.md), [ADR-0018](0018-dinero-en-centimos.md),
  [ADR-0034](0034-escribir-sin-conexion.md), tarea «Finanzas: reparto de la nómina en porcentajes, plantillas y devoluciones»

## Contexto

El Resumen dice cuánto entra y cuánto sale, pero no contesta a la pregunta con la que mucha gente lleva su dinero: **qué parte de mi
sueldo se va en cada cosa y si me estoy pasando** («como mucho un 10 % en ocio, un 30 % en gastos fijos»). Faltan tres piezas:

1. **La base.** Los porcentajes van hoy sobre el gasto total y la tasa de ahorro, sobre todo lo que entra. Alex decidió el 22-12-2026
   que la base es la **nómina**.
2. **Las devoluciones.** Quien adelanta una cena o un regalo de grupo recibe después varios Bizum. Hoy cada uno es un ingreso, y el
   gasto cuenta entero: suben a la vez los ingresos y los gastos, y ninguno de los dos es real.
3. **El objetivo.** No hay dónde decir cuánto quieres gastar como mucho en un grupo de categorías.

El repositorio es público: el ejemplo usa **cifras inventadas**.

| Movimiento | Entra | Sale | Lo que te costó |
|---|---:|---:|---:|
| Nómina | 2.000 € | | |
| Alquiler y transporte | | 500 € | 500 € |
| Cena a medias, con un Bizum de 30 € | 30 € | 60 € | 30 € |
| Otro ocio | | 210 € | 210 € |
| Regalo de grupo, con Bizum por 420 € | 420 € | 400 € | 0 € (y sobran 20 €) |
| Curso | | 160 € | 160 € |
| **Total** | **2.450 €** | **1.330 €** | **900 €** |

Hoy la tasa de ahorro sale (2.450 − 1.330) ÷ 2.450 = **46 %**. Sobre la nómina y con lo que costó de verdad es
(2.000 − 900) ÷ 2.000 = **55 %**. Y el regalo de grupo aparece como el segundo mayor gasto del mes, cuando costó cero.

## Decisión

**El informe del mes tiene dos lecturas, y no se mezclan:**

- **Reparto** (nueva, la protagonista del Resumen): qué parte de la nómina costó cada grupo, frente a su objetivo.
- **Movimiento de tus cuentas** (la de ADR-0089, sin cambios): ingresos, gastos, ahorro, inversión y libre, cada movimiento en su
  fecha. Sigue cuadrando con los saldos.

### 1. Devoluciones: un ingreso enlazado al gasto que compensa

- `finance_transactions.refund_of`: opcional, solo en ingresos, apunta a un **gasto** del mismo dueño. Un gasto admite varias
  devoluciones; una devolución compensa un solo gasto (si un Bizum paga dos cosas, se apunta en dos).
- **Coste neto** = importe del gasto − sus devoluciones, sin bajar de cero. **Lo que sobre** cuenta como otros ingresos.
- La devolución cuenta **en el mes del gasto**, aunque llegue en el siguiente. El coste de un mes cerrado puede bajar cuando te pagan:
  es lo correcto. En el movimiento de tus cuentas sigue en la fecha en que entró.
- No toca saldos: el dinero entró en la cuenta en la que entró, sea o no la del gasto.
- **Muninn sugiere y tú confirmas; nunca enlaza solo.** El core propone gastos recientes a los que les queda importe por devolver,
  ordenados por palabras comunes en el concepto, cercanía de fecha e importe. Sin modelos de IA: igual en la app, sin red y en el MCP.
- Archivar el gasto, o cambiarlo de tipo, deja sus devoluciones sin enlazar a efectos del informe; restaurarlo las recupera.

### 2. La base: las categorías de ingreso tienen un papel

`finance_categories.income_role` (solo en categorías de ingreso):

| Papel | Qué hace | Por defecto |
|---|---|---|
| `base` | Es el 100 % del reparto | Nómina (`key = 'salary'`) |
| `other` | Se enseña aparte; no cambia los porcentajes | Las demás |
| `review` | Sale en «Por revisar» hasta que se enlaza a un gasto o se cambia de categoría | Ninguna; se elige (p. ej. «Bizum») |

Es un papel y no «la categoría Nómina» para que un autónomo pueda usar «Facturas» como base. Una devolución enlazada es una devolución,
sea cual sea el papel de su categoría. Un ingreso sin categoría es `other`.

### 3. A qué mes pertenece la nómina

Quien cobra a final de mes vive el mes **siguiente** con ese dinero. Y si el día de cobro cae en fin de semana, un mes natural puede
llevar dos nóminas y otro ninguna (ya pasó: ver ADR-0089). Con la nómina como base, eso rompería los porcentajes de los dos meses.

- Un ingreso `base` con fecha **igual o posterior al día de corte** cuenta en el reparto del **mes siguiente**. Por defecto, el día
  25; se cambia o se desactiva (es una preferencia de la cuenta). Se deriva de la fecha: no hay nada que rellenar en cada nómina.
- Si el mes aún no tiene base, se usa la última conocida y se dice que es **estimada**. Si no hay ninguna, no hay porcentajes.
- Solo afecta al reparto. El movimiento de tus cuentas usa la fecha real.

### 4. Grupos con objetivo

- Tabla `finance_groups` (`owner_id` + RLS, Realtime): `name`, `color`, `target_pct` (entero, 0–100), `position`, `archived_at`.
  `finance_categories.group_id`, opcional y solo en categorías de gasto.
- Los grupos son **de gasto**. **«Te quedas»** no es un grupo: es la base menos el coste neto, y su objetivo es lo que falta hasta 100.
  Así el plan siempre suma 100 y no se puede configurar mal. El core rechaza objetivos que sumen más de 100.
- Las categorías sin grupo se enseñan juntas en **«Sin grupo»** y cuentan como gasto: nada desaparece del reparto.
- El objetivo es el **actual**, también al mirar meses pasados.
- **Plantillas**, constantes en el código que crean filas normales y editables: **50/30/20** (necesidades 50, deseos 30, te quedas 20),
  **Por objetivos** (fijos 30, ocio 10, formación y regalos 10, te quedas 50) y **desde cero**. Las categorías de serie se colocan por
  su `key`; las propias quedan en «Sin grupo» hasta que las colocas. Aplicar otra plantilla archiva los grupos anteriores, con «Deshacer».
- Nada se crea solo. Sin plan, el Resumen invita a elegir una plantilla y enseña el gasto por categoría sobre la nómina.

### 5. Qué devuelve el informe

`m.finance.report.month()` añade `plan`, con la base (y si es estimada), los grupos (coste neto, porcentaje, objetivo y lo que queda o
sobra en céntimos), lo que te quedas, los otros ingresos y lo que está por revisar. Y cambian dos cifras de ADR-0039:

- **Tasa de ahorro** = (base − coste neto) ÷ base, la misma cifra que «Te quedas». `null` sin base. Una sola tasa en toda la app.
- **Gasto por categoría**: coste neto, y `share` sobre la base en vez de sobre el gasto total.

`income`, `expenses`, `savings`, `investment`, `free` y la identidad de ADR-0089 no cambian. Los porcentajes se redondean solo al pintar.
El MCP y el asistente devuelven lo mismo (`finance_month_report`), y pueden enlazar una devolución al crear o editar un movimiento.

En el ejemplo, con «Por objetivos»: fijos 25 % de 30, ocio 12 % de 10 (**te pasas 40 €**), formación y regalos 8 % de 10 y te quedas
el 55 %, con un mínimo de 50. Aparte, 20 € de otros ingresos. Cuadra con las cuentas: 2.450 − 1.330 = 1.120 = 1.100 + 20.

## Alternativas consideradas

- **Base = todo lo que entra:** no hay que marcar nada, pero cada Bizum mueve los porcentajes. Descartada por Alex.
- **Restar los Bizum del total de gastos, sin enlazar:** arregla el total, pero no el ocio ni los regalos, que es donde está el objetivo.
- **Apuntar solo tu parte del gasto:** la cuenta dejaría de cuadrar con el banco, justo lo que ADR-0037 evita.
- **Un gasto negativo como devolución:** contradice ADR-0018 (importes siempre positivos).
- **Enlazar solo cuando coincide el concepto:** un enlace equivocado cambia tus cifras sin que lo veas. Mismo criterio que ADR-0038.
- **Tabla de enlaces N:M con importes parciales:** cubre un Bizum que paga dos gastos, pero complica el alta para un caso raro.
- **Repartir la devolución por su fecha:** la cena del día 30 contaría entera un mes, y el siguiente tendría un ocio negativo.
- **Un campo «mes de imputación» en cada nómina:** más exacto, pero hay que acordarse cada mes. Si el corte no basta, se añade encima.
- **Guardar el plan en las preferencias (JSON):** sin migración, pero sin claves ajenas ni Realtime por fila, y difícil de usar en el MCP.
- **Histórico de objetivos por mes:** permitiría juzgar cada mes con el plan de entonces. Se puede añadir; hoy no compensa.
- **Límite en euros por categoría:** útil, pero otra función. El porcentaje ya da los euros que quedan.

## Consecuencias

- Positivas: el Resumen contesta «¿voy bien?» con una cifra; adelantar dinero deja de falsear el mes; sirve para otras reglas y para quien
  no tiene nómina; los saldos y el movimiento de las cuentas no cambian.
- Negativas / costes:
  - **La tasa de ahorro de los meses pasados cambia** al desplegarlo, y vuelve a cambiar según se enlacen las devoluciones antiguas.
  - «Te quedas» y «Ingresos − Gastos» son cifras distintas. La interfaz tiene que decir por qué: otros ingresos, lo que está por revisar,
    las devoluciones de otro mes y el corte de la nómina.
  - Una paga extra sube la base del mes en que cuenta. Quien no quiera eso, la apunta en una categoría `other`.
  - El informe tiene que leer también las devoluciones posteriores al mes y las nóminas del final del anterior: no basta con el rango de hoy.
  - Una migración aditiva: `finance_groups`, `refund_of`, `income_role` y `group_id`. La base valida el dueño y el tipo de lo enlazado,
    como `enforce_finance_transaction`.
- Orden: ADR aceptado → lienzo del Resumen → core y migración → web, MCP y guías. El aspecto del Resumen se decide en el lienzo, no aquí.
- Fuera de este ADR: las suscripciones trimestrales, que son un valor más en `frequency` (ADR-0038) y no cambian ninguna decisión.
- Relacionado: `packages/core/src/finance-report.ts`, `packages/core/src/finance.ts`, `packages/assistant/src/tools/finance.ts`,
  `apps/web/src/screens/finanzas/Overview.tsx`, [gotchas/core](../gotchas/core.md).
