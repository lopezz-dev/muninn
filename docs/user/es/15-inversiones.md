---
title: Inversiones
description: Lo que vale tu cartera, lo que has ganado y cuánto se mueve con el dólar.
order: 15
status: parcial
group: modulos
icon: finance
---

# Inversiones

> **Estado:** ya puedes apuntar tus posiciones, compras y ventas, poner precios de cierre y ver lo que vale cada cuenta de
> inversión, lo que has ganado y cuánto de tu cartera depende de cada divisa. Los precios los pones tú o te los trae Claude desde
> tu bróker: todavía no se actualizan solos.

Inversiones está dentro de **Finanzas**, en la pestaña **Inversiones**. Muninn **solo apunta y calcula**: nunca envía órdenes a tu
bróker ni te recomienda qué comprar.

## Empezar

1. Crea una cuenta de tipo **Inversión** en **Finanzas › Cuentas**, una por cada cuenta que tengas en el bróker. Su saldo es lo que
   has **aportado**: el saldo inicial más lo que le traspasas.
2. En **Inversiones**, pulsa **Apuntar operación** y elige **Ya la tenía** para cada posición que ya tengas, con la cantidad y lo
   que te costó en total. Si el instrumento no existe aún, elige **Instrumento nuevo…** y ponle símbolo, nombre, tipo y divisa.
3. Desde ahí, apunta tus **compras** y **ventas** con su importe total y la comisión.

Las cantidades admiten decimales («1,2345»), como las fracciones de IBKR.

## Qué ves

- **Valor de la cartera**: efectivo + posiciones, con lo que ha cambiado desde el cierre anterior y de qué día es el precio.
- **Ganancia**: valor − aportado, en euros y en porcentaje. **Aportado** es lo que has metido; **Efectivo**, lo que no está
  invertido.
- **Gráfica de la evolución**: lo que valía tu cartera cada día, con lo **aportado** en línea discontinua para ver qué parte es
  ganancia y qué parte es dinero que metiste. Elige el periodo con **1S · 1M · 3M · 1A · Máx** (Máx empieza en tu primera
  operación) y pasa el dedo o el ratón por encima para ver un día. Arriba tienes lo que has ganado en ese periodo, sin contar
  las aportaciones. Los días sin precio de cierre, las posiciones cuentan por lo que costaron: si solo tienes el cierre de hoy,
  la línea va plana hasta hoy y salta al valor de hoy.
- **Posiciones**: cantidad, último precio, cambio del día, valor, precio medio, coste, ganancia y peso en la cartera. En el
  teléfono, en lista.
- Con varias cuentas de inversión, eliges **Todas** o una.

Toca una posición para ver su detalle, sus operaciones (puedes **archivar** una, con **Deshacer**), poner el **cierre de hoy** o
apuntar una compra o una venta.

En **Resumen** y **Cuentas**, una cuenta de inversión con operaciones enseña lo que **vale**, y debajo lo aportado y la ganancia. El
total de tus cuentas suma ese valor. El panel del mes no cambia: «Inversión» sigue siendo lo que traspasaste ese mes.

## Divisas

Aunque un fondo cotice en euros, lo que lleva dentro puede estar en dólares. Cada instrumento tiene una **exposición por divisa**
(por ejemplo, un S&P 500: 100 % dólar) y con ella Muninn te dice:

- Cuánto de tu cartera **se mueve con cada divisa**, y cuánto bajaría si el dólar bajase un 5 %.
- En el **Panel de divisas**: por qué se ha movido tu cartera en la última semana, mes o año, separando lo que fue **mercado** de
  lo que fue **divisa**, y un **simulador** para probar subidas y bajadas.

La exposición es una **estimación** con los pesos de cada fondo. El tipo de cambio es el de referencia del BCE, uno por día laborable.
El BCE no publica todas las divisas (por ejemplo, el dólar de Taiwán o el riyal saudí, que pesan en los fondos de emergentes): el
panel te avisa de cuáles faltan y cuánto pesan, y su efecto divisa no se cuenta (queda en el de mercado).

## Con Claude

Con el conector de Muninn ([Conectar Claude y otros](06-asistentes-ia.md)) puedes pedirle a Claude cosas como «¿cómo van mis
inversiones?», «¿cómo ha ido mi cartera este año?», «¿cuánto me afecta el dólar?» o «apunta que he comprado 0,5 VWCE por 84 €».

Si además tienes conectado el de tu bróker (por ejemplo, IBKR), puedes pedirle: «trae mis posiciones y los precios de cierre de IBKR
a Muninn». Claude lee de un lado y escribe en el otro; si repites la carga, no duplica las operaciones.

## Lo que aún no hay

- Precios automáticos: se ponen a mano o con Claude.
- Dividendos, ganancia realizada y lo que necesitas para la declaración.
- Sincronizar sola con el bróker.
