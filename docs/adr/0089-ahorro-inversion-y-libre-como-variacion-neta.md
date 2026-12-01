# ADR-0089: Ahorro, inversión y libre como la variación neta de sus cuentas en el mes

- **Estado:** Aceptado (1 de diciembre de 2026, por Alex, en la PR [#169](https://github.com/lopezz-dev/muninn/pull/169), con el código)
- **Fecha:** 2026-11-30
- **Área:** core
- **Reemplaza a:** en parte a [ADR-0039](0039-panel-mensual-y-tasa-de-ahorro.md) (las definiciones de **ahorro**, **inversión** y
  **libre**) y la frase de [ADR-0037](0037-modelo-de-datos-de-finanzas.md) que los presenta solo como traspasos. Lo demás de los dos
  (tipos de movimiento, saldo derivado, tasa de ahorro, cálculo en el core, gráficos) sigue vigente
- **Relacionado:** [ADR-0086](0086-inversiones-libro-de-operaciones-y-cartera-derivada.md), [ADR-0018](0018-dinero-en-centimos.md),
  tarea «Resumen: el ahorro sale negativo cuando la nómina entra en la cuenta de ahorro» del tablero de Muninn

## Contexto

El panel mensual (ADR-0039) calcula **Ahorro** e **Inversión** como el neto de los **traspasos que cruzan** al grupo de cuentas
`savings` o `investment`, y **Libre** como `ingresos − gastos − ahorro − inversión`. La idea de fondo era «la nómina entra en la
corriente y desde ahí apartas»: cualquier ingreso o gasto se suponía del día a día.

Con los movimientos reales de noviembre de 2026 eso no se cumple. El usuario cobra la nómina **directamente en la hucha** (una
cuenta remunerada de tipo `savings`) y desde ahí rellena la corriente justo antes de cada gasto. El ingreso que entra en la hucha no
suma a Ahorro (no es un traspaso), pero cada traspaso que sale de ella sí resta. El resultado es absurdo: el panel dice que el ahorro
**bajó** y que quedaron **libres** en la corriente varios miles de euros, cuando la hucha creció y la corriente terminó el mes casi
igual.

Esto no es un caso raro: muchos bancos (y mucha gente) usan la cuenta remunerada como cuenta principal. La regla tiene que salir
bien sea cual sea la cuenta en la que entra el dinero.

### Un mes así, movimiento a movimiento

El repositorio es público, así que el ejemplo usa **cifras redondeadas e inventadas con la misma forma** que el noviembre real
(las reales, con el detalle de cada movimiento, están en la tarea del tablero y en la nota «Reajustes y decisiones · 0.13»).

| Cuenta | Entra (ingresos) | Sale (gastos) | Traspasos | Variación neta |
|---|---:|---:|---|---:|
| Hucha (ahorro) | 2.000 € (nómina) | 50 € (un Bizum y una suscripción) | −1.300 a la corriente (18 traspasos) · −400 al bróker · +80 de la corriente (una devolución) | **+330 €** |
| Corriente (día a día) | 800 € (Bizums, transferencias) | 1.950 € | +1.300 de la hucha · −80 a la hucha | **+70 €** |
| Bróker (inversión, dos cuentas) | — | — | +400 de la hucha | **+400 €** |
| **Total** | **2.800 €** | **2.000 €** | se anulan entre sí | **+800 €** |

`2.800 − 2.000 = 800 = 330 + 400 + 70`: la identidad cuadra.

| | Ingresos | Gastos | Ahorro | Inversión | Libre | Tasa de ahorro |
|---|---:|---:|---:|---:|---:|---:|
| **Hoy (ADR-0039)** | 2.800 € | 2.000 € | **−1.620 €** | 400 € | **2.020 €** | 29 % |
| **Propuesta** | 2.800 € | 2.000 € | **+330 €** | 400 € | **70 €** | 29 % |

Hoy: Ahorro = −1.300 + 80 − 400 = −1.620 (solo traspasos) y Libre = 2.800 − 2.000 + 1.620 − 400 = 2.020. Con las cifras reales de
noviembre pasa exactamente lo mismo, con el signo del ahorro al revés y casi todo lo no gastado contado como «libre».

### Las dos nóminas de noviembre

El noviembre real tiene **dos nóminas**, las dos en la hucha: una el lunes 02-11 y otra el lunes 30-11. Octubre no tiene ninguna, y
el 31-10-2026 fue **sábado**: lo más probable es que la empresa pague el último día del mes (o el siguiente hábil si cae en fin de
semana), que la del 02-11 sea **la de octubre** y la del 30-11 **la de noviembre**, y no una de diciembre adelantada como suponía
la tarea. Alex lo confirma mirando las nóminas.

Sea cual sea, noviembre lleva dos sueldos, y eso dobla los ingresos y la tasa de ahorro (en el ejemplo: ingresos 4.800 €, Ahorro
+2.330 €, tasa 58 % en vez de 29 %; con las cifras reales, 59 % en vez de 29 %). Es un problema **distinto** (en qué mes cuenta un
ingreso) que este ADR no resuelve: ver «Alternativas».

## Decisión

**Cada grupo de cuentas es la variación neta de sus cuentas en el mes.** Los grupos son los de `accountGroup` (`finance.ts`):
**ahorro** (`savings`), **inversión** (`investment`) y **libre** o día a día (`checking`, `cash`, `other`).

Para cada movimiento sin archivar del mes, por su fecha:

- **Ingreso**: suma a **ingresos** y al **grupo de su cuenta**.
- **Gasto**: suma a **gastos** y resta del **grupo de su cuenta**.
- **Traspaso**: resta del grupo de la cuenta de origen y suma al de destino. Entre dos cuentas del mismo grupo no cambia nada
  (como hoy). No es ni ingreso ni gasto (como hoy).

Así, por construcción, **Ingresos − Gastos = Libre + Ahorro + Inversión**, y cada cifra es lo que de verdad creció o menguó ese
grupo, entre en la cuenta que entre el dinero. Cuando la nómina entra en la corriente y se aparta con traspasos (el caso que tenía en
mente ADR-0039), las cifras **no cambian**: ahorro e inversión siguen siendo los traspasos y libre lo que queda.

- **Las cuentas archivadas** cuentan por su tipo (el informe ya lee todas las cuentas, archivadas incluidas).
- **Los nombres no cambian**: `MonthTotals` sigue teniendo `savings`, `investment` y `free`, con el mismo tipo. Cambia lo que
  significan; el MCP (`finance_month_report`) y el asistente devuelven la misma forma. `free` deja de ser una resta y pasa a ser la
  variación del grupo libre; los tests comprueban la identidad.
- **El mes anterior** (`previous`) se recalcula con la misma regla. El histórico (ingresos y gastos) no cambia.

### Tasa de ahorro: no cambia

Sigue siendo `(ingresos − gastos) ÷ ingresos` (ADR-0039), que ahora es también `(ahorro + inversión + libre) ÷ ingresos`: la parte de
lo que entró que no se gastó, se quedara donde se quedara. En el ejemplo, **29 %** antes y después. Lo que cambia es que las tres
tarjetas de abajo ya explican esa cifra en vez de contradecirla.

### Inversión: lo aportado, no la variación de valor

**Inversión** es la variación del **saldo derivado** de las cuentas de inversión (traspasos y movimientos que entran o salen), es
decir, **lo aportado** en el mes. **No** incluye que la cartera suba o baje. Motivos:

- [ADR-0086](0086-inversiones-libro-de-operaciones-y-cartera-derivada.md) ya lo decidió: «que la cartera suba no es un ingreso» y el
  panel mensual no se toca. Si la variación de valor entrara en Inversión, la identidad dejaría de cuadrar (no hay ningún ingreso que
  la compense) o habría que inventar un «ingreso de mercado» que ADR-0086 descartó.
- Los precios se cargan a mano o por el MCP, a saltos. Noviembre lo enseña: a 31-10 las posiciones aún no tenían precio (valían su
  coste) y el 30-11 se cargaron los cierres, así que la «variación de valor» de noviembre sería toda la ganancia acumulada desde la
  compra, no la de este mes.
- Lo aportado es una decisión tuya (cuánto metes); la variación de mercado no. El panel mensual habla de lo primero; la ganancia ya
  tiene su sitio en la vista de Inversiones (valor, aportado y ganancia por cuenta).

Los dividendos o comisiones que hoy se apuntan como ingresos o gastos en la cuenta de inversión (ADR-0086, hasta Inversiones II)
cuentan, con esta regla, en Ingresos/Gastos y en Inversión a la vez, que es lo coherente: el dividendo entró y se quedó invertido.

### Cómo se vería el Resumen

Las mismas cuatro tarjetas (`MonthKpis` en `MonthPanel.tsx`), con otras cifras y una línea que explica el reparto:

```
┌ Ingresos ───────────┐ ┌ Gastos ─────────────┐ ┌ Ahorro ─────────────┐ ┌ Inversión ──────────┐
│ 2.800,00 €          │ │ 2.000,00 €          │ │ 330,00 €            │ │ 400,00 €            │
│ +5 % vs octubre     │ │ −3 % vs octubre     │ │ Tasa de ahorro 29 % │ │ Libre 70,00 €       │
└─────────────────────┘ └─────────────────────┘ └─────────────────────┘ └─────────────────────┘
De lo que no gastaste (800,00 €): 330,00 € en tus huchas · 400,00 € invertidos · 70,00 € en el día a día.
```

- La línea de reparto es nueva, pequeña (`text-xs text-fg-subtle`), con textos en i18next (en/es) y sin datos nuevos del core (son
  los tres campos que ya hay). Se oculta si no hubo ingresos. Si algún grupo es negativo, se dice («sacaste 120,00 € de tus huchas»)
  en vez de pintar un signo menos en una frase.
- En el teléfono (375 px) las tarjetas siguen en dos columnas y la línea pasa a dos renglones; no cambia la rejilla.
- La guía de Finanzas (`docs/user/es` y `docs/user/en`) cambia la definición: «Ahorro e inversión: cuánto crecieron tus huchas y tus
  cuentas de inversión ese mes, entre el dinero por donde entre. Libre: cuánto creció tu cuenta del día a día».

### Qué toca el código (si se acepta)

- `totalsOf` en `packages/core/src/finance-report.ts`: ingresos y gastos también por grupo de cuenta; traspasos como hoy; `free` como
  variación del grupo libre. Tests en `packages/core/test/finance-report.test.ts`: la nómina en la hucha, la nómina en la corriente
  (mismo resultado que hoy), gastos desde la hucha, traspasos dentro del mismo grupo, dividendos en la cuenta de inversión, cuenta
  archivada y la identidad `ingresos − gastos = libre + ahorro + inversión` en todos.
- `MonthPanel.tsx` (la línea de reparto) y sus textos en `locales/en` y `locales/es`.
- La descripción de `finance_month_report` y el texto del asistente se revisan (el catálogo único vive en `packages/assistant`): si
  hay que tocarlos, se coordina con quien lleve ese paquete en ese momento. Recompilar el MCP.

## Alternativas consideradas

- **Sin código: apuntar la nómina en la corriente y un traspaso a la hucha** el mismo día. Con la regla de hoy daría las cifras
  buenas. Pero obliga a apuntar algo que el banco no hace (dos movimientos y un saldo intermedio en la corriente que nunca existió),
  rompe la conciliación con el extracto y cualquiera que cobre en una cuenta remunerada vuelve a tropezar. Sirve como parche para
  noviembre si no se acepta este ADR.
- **Contar como ahorro solo los ingresos que entran en la hucha** (y seguir ignorando los gastos que salen de ella): arregla
  el ejemplo a medias (los 50 € de gastos desde la hucha seguirían restando de Libre, que saldría 20 € en vez de 70 €, y Ahorro 380 €
  en vez de 330 €, más de lo que creció la hucha) y la identidad deja de ser evidente. La variación neta es la misma regla para todo.
- **Marcar una cuenta como «cuenta de nómina»** y tratar sus ingresos como si entraran en la corriente: un ajuste más que entender, y
  sigue sin explicar los gastos que salen de la hucha.
- **Inversión como variación de valor** (aportado + ganancia de mercado del mes): ver arriba; rompe la identidad, contradice
  ADR-0086 y depende de cuándo se cargan los precios.
- **Cambiar la tasa de ahorro a `(ahorro + inversión) ÷ ingresos`**: ADR-0039 ya la descartó (depende de hacer el traspaso dentro del
  mes); con la variación neta, además, sería casi la misma cifra que la actual salvo por Libre.
- **Resolver aquí lo de las dos nóminas** con un campo «mes de imputación» en los movimientos: es una migración y otro dato que
  rellenar en cada alta para un caso que ocurre cuando el día de cobro cae en fin de semana. Mientras no se repita mucho, basta con
  apuntar esa nómina con la fecha del mes al que corresponde (31-10 en vez de 02-11) y dejar en la nota la fecha real del banco. Si
  se repite, otro ADR.

## Consecuencias

- Positivas: Ahorro, Inversión y Libre dicen lo que de verdad pasó con cada grupo de cuentas, entre el dinero por donde entre; el
  panel cuadra con los saldos (la variación de Ahorro es la de la hucha); no hay migración ni cambio de forma en el MCP; el caso
  «nómina en la corriente y traspasos» da las mismas cifras que hoy.
- Negativas / costes:
  - Los meses pasados cambian de cifra al desplegarlo (octubre incluido, en «frente al mes anterior»). No hay nada guardado que
    migrar: el informe se calcula siempre.
  - Un gasto pagado directamente desde la hucha ya no «sale del día a día»: baja el Ahorro. Es lo correcto (la hucha bajó), pero hay
    que decirlo en la guía.
  - La subida de la cartera no aparece en el panel mensual; quien la quiera, en la vista de Inversiones.
  - Las dos nóminas de noviembre siguen inflando ingresos y tasa hasta que se apunte la del 02-11 en octubre.
- Relacionado: `packages/core/src/finance-report.ts` (`totalsOf`), `packages/core/src/finance.ts` (`accountGroup`),
  `apps/web/src/screens/finanzas/MonthPanel.tsx`, `docs/user/*/10-finance.md`.
