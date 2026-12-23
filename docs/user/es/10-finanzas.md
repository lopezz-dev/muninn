---
title: Finanzas
description: Tus cuentas, gastos, ingresos y ahorro, con el saldo siempre al día.
order: 10
status: parcial
group: modulos
icon: finance
---

# Finanzas

> **Estado:** ya puedes crear cuentas, apuntar gastos, ingresos, ahorro e inversión, ver el saldo de cada cuenta y llevar tus
> suscripciones con aviso antes de cada cobro. Todavía no hay importación del banco: los movimientos se apuntan a mano (o
> pidiéndoselo al asistente).

## Activarlo

Finanzas es un módulo: si no lo ves en el menú, ve a **Ajustes › Módulos** y activa **Finanzas**. Desactivarlo solo lo esconde;
tus datos siguen ahí.

## Cuentas

Empieza creando tus cuentas en la pestaña **Cuentas** (o con el botón que sale la primera vez):

- **Corriente**, **Efectivo** u **Otra**: el dinero del día a día.
- **Ahorro**: una hucha. Puedes ponerle un **objetivo** y verás cuánto llevas («Objetivo 12.000 € · 78 %»).
- **Inversión**: una cuenta del bróker. Con operaciones, enseña lo que **vale** y lo aportado al lado: mira
  [Inversiones](15-inversiones.md).

El **saldo inicial** es lo que hay hoy en la cuenta. Si empieza en negativo (un descubierto), marca la casilla. A partir de ahí,
**el saldo se calcula solo** con los movimientos: no hay que tocarlo nunca a mano.

## Apuntar un movimiento

Pulsa **Movimiento** (en el teléfono, el **+** junto a «Finanzas»; en el ordenador, en la pestaña **Movimientos**, el formulario está siempre a la derecha) y elige el tipo:

| Tipo | Qué hace |
|---|---|
| **Gasto** | Resta de la cuenta. Elige una categoría (Supermercado, Ocio…). |
| **Ingreso** | Suma a la cuenta (Nómina, Facturas…). |
| **Ahorro** | Pasa dinero de una cuenta a tu hucha. |
| **Inversión** | Pasa dinero de una cuenta a tu cuenta de inversión. |
| **Traspaso** | Pasa dinero entre dos cuentas cualesquiera (del banco al efectivo, por ejemplo). |

El importe admite coma o punto («24,90») y se guarda al céntimo exacto. La fecha es hoy salvo que elijas otra.

Al guardar sale un aviso con **Deshacer**, por si te equivocas.

## Ver y buscar

- **Resumen**: qué parte de tu nómina te quedas y en qué se va el resto, en una sola pantalla. Para cambiar de mes, pulsa su
  nombre y elige cualquier mes y año; en el ordenador también tienes las flechas. Lo tienes explicado en [Tu plan](#tu-plan). Además verás:
  - **Pendiente**: lo que espera algo de ti, los próximos cobros (con **Apuntar**) y los ingresos por revisar. Si no hay nada, no sale.
  - **Mes a mes**: qué parte te quedaste en los últimos seis meses (en pantallas grandes).
  - **Movimiento de tus cuentas**: todo lo que entró y salió ese mes, también lo que te devolvieron. **A tus huchas** e **Invertido**
    dicen cuánto crecieron ese mes tus cuentas de ahorro y de inversión, entre el dinero por donde entre; si pagas algo desde la
    hucha, resta. En inversión cuenta lo que **aportas**, no lo que sube o baja la cartera (eso lo ves en Inversiones). **Día a día**
    es lo que creció (o bajó) el resto de tus cuentas. En el móvil es una línea con lo que entró, lo que salió y el día a día: tócala
    para verlo todo.
- **Movimientos**: los del mes, agrupados por día y con el total de cada día. Cambia de mes igual que en el Resumen y filtra por texto,
  tipo, categoría o cuenta. En el móvil, el tipo, la categoría y la cuenta están tras el botón de filtro (el embudo), junto a la
  búsqueda. Si filtras una cuenta, los traspasos salen con signo: lo que sale (−) y lo que entra (+).
  El texto busca en el concepto y en la nota, sin importar mayúsculas ni tildes; si escribes varias palabras, salen los movimientos
  que las tienen todas, en el orden que sea («leche café» encuentra «Café con leche»).

## Tu plan

El plan reparte tu **nómina neta** en grupos con un tope: por ejemplo, un 30 % para gastos fijos y un 10 % para ocio. Lo que no asignas
es lo que quieres quedarte como mínimo.

Pulsa **Crear mi plan** en el Resumen y empieza por una plantilla:

- **Por objetivos**: gastos fijos 30 %, ocio 10 %, formación y regalos 10 %. Te quedas al menos un 50 %.
- **50/30/20**: el reparto clásico entre necesidades, deseos y ahorro.
- **Desde cero**: tú pones los grupos.

Son un punto de partida, no un consejo: sube o baja cada tope con **−** y **+**, y toca un grupo para cambiarle el nombre, el color o
las categorías que cuentan en él. Al guardar puedes **Deshacer**.

En el Resumen, cada grupo enseña cuánto llevas, su tope (la marca de la barra) y si te queda margen o te has pasado. Los grupos en los
que te pasas salen primero, y si no caben todos, **Ver los 7** (o los que tengas) los abre. Toca un grupo para ver sus categorías, y una
categoría para ir a sus movimientos. Lo que gastes en una categoría sin grupo sale aparte, en **Sin grupo**. Sin plan también verás qué parte de la nómina se va en
cada categoría.

**Qué nómina se usa.** La suma de los ingresos de ese mes cuya categoría sea tu nómina. Si cobras a final de mes, la nómina cuenta para el
mes siguiente: por defecto desde el día 25, y lo cambias en el plan. Si la de este mes aún no está apuntada, se usa la última y te lo avisa.

## Cuando te devuelven dinero

Si pagas una cena de 34,50 € y te hacen un Bizum de 17,00 €, la cena te ha costado 17,50 €. Para que el Resumen lo cuente así, enlaza el
ingreso con su gasto:

- Al apuntar o editar un ingreso, toca **Es la devolución de un gasto** y elige cuál. Muninn propone los que mejor encajan, y puedes
  buscar otro por su concepto.
- Si tienes una categoría para los Bizum, edítala en **Cuentas** y en **Cómo cuenta** elige **Por revisar**. Los ingresos de esa categoría
  esperan en el Resumen: en cada uno eliges el gasto o pulsas **No es una devolución**. Muninn no enlaza nada por su cuenta.

La devolución resta en el mes **del gasto**, aunque te llegue más tarde. Si te devuelven más de lo que costó, lo que sobra cuenta como
otro ingreso. Los saldos de tus cuentas no cambian: el dinero entró igual.

## Editar y archivar

Toca un movimiento para cambiar cualquier dato o **archivarlo**. Archivar lo quita de los saldos y de la lista, pero no lo borra:
el aviso tiene **Deshacer**. Lo mismo con las cuentas y las categorías (en **Cuentas**): una cuenta archivada deja de verse y sus
movimientos se conservan; una categoría archivada deja de ofrecerse, pero los movimientos antiguos la siguen mostrando.

En el ordenador, el botón de archivar de cada cuenta, categoría o suscripción aparece al pasar el ratón por su fila (o al llegar
con el teclado); en el móvil se ve siempre.

## Categorías

Empiezas con unas de serie (Vivienda, Supermercado, Suscripciones, Transporte, Restaurantes, Ocio, Salud, Otros; y Nómina,
Facturas y Otros ingresos). En **Cuentas** puedes renombrarlas, cambiarles el color, archivarlas o crear las tuyas.
En las de gasto eliges también su grupo del plan, y en las de ingreso, si es tu nómina, otro ingreso o algo por revisar.

Para **ordenarlas** a tu gusto, arrástralas por el asa de la izquierda (⠿). Con el teclado: ve al asa con Tab, pulsa Espacio o
Enter, muévela con las flechas y vuelve a pulsar para soltarla. Gastos e ingresos se ordenan por separado, y en ese orden te salen
al apuntar un movimiento y en los filtros. Sale un aviso con **Deshacer**.

## Suscripciones

En la pestaña **Suscripciones** apuntas lo que pagas cada semana, mes, trimestre o año (Spotify, el seguro del coche, un dominio): nombre, importe,
cuenta, categoría, próximo cobro y cuántos días antes quieres el aviso (3 por defecto). Verás cuánto suman al mes y al año.

Cuando se acerca un cobro, sale en Inicio, en el Resumen y en la pestaña **Suscripciones**, y si activaste los avisos te llega uno al móvil
([Notificaciones](13-notificaciones.md)):

- **Apuntar** lo guarda como gasto (con un icono de repetición en la lista) y pasa la suscripción al siguiente periodo.
- **Saltar** pasa al siguiente periodo sin apuntar nada (ese mes no te cobraron). Está en la pestaña **Suscripciones**; en Inicio y en
  el Resumen solo sale **Apuntar**.

Los dos tienen **Deshacer**. **Muninn nunca apunta un cobro solo**: no está conectado a tu banco y no sabe si al final te lo cobraron,
si cambió el precio o si cancelaste. Si no abres la app, el cobro se queda como «vencido» hasta que lo apuntes o lo saltes.

Atajo: al apuntar un gasto, marca **Repetir cada mes (suscripción)** y se crea la suscripción con ese primer cobro ya apuntado.

Una suscripción que ya no pagas se **archiva** (deja de avisar; sus cobros apuntados se conservan).

## Con el asistente

Si tienes un asistente conectado ([Conectar Claude y otros](06-asistentes-ia.md)), puedes decirle «He gastado 24,90 en el cine» o
«¿Cuánto tengo en la hucha?», «¿Cómo voy este mes?» o «¿Me he pasado en ocio?», y también «¿Qué suscripciones me cobran esta semana?» o «Apunta el cobro de Spotify». Tampoco
puede borrar nada: como mucho, archivar.

## Lo que aún no hay

- Importar los movimientos del banco (CSV de Imagin) o conectarlo directamente.
- Más de una moneda en las cuentas del día a día: van en euros. Las inversiones sí pueden estar en otra divisa
  ([Inversiones](15-inversiones.md)).
