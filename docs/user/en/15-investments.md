---
title: Investments
description: What your portfolio is worth, what you've gained and how much moves with the dollar.
order: 15
status: parcial
group: modulos
icon: finance
---

# Investments

> **Status:** you can already log your positions, buys and sells, set closing prices and see what each investment account is
> worth, what you've gained and how much of your portfolio depends on each currency. You set the prices yourself or Claude brings
> them from your broker: they don't update on their own yet.

Investments lives inside **Finance**, in the **Investments** tab. Muninn **only records and calculates**: it never sends orders to
your broker and never tells you what to buy.

## Getting started

1. Create an account of type **Investment** in **Finance › Accounts**, one for each account you have at your broker. Its balance is
   what you've **contributed**: the starting balance plus what you transfer in.
2. In **Investments**, tap **Record trade** and pick **I had it already** for each position you already hold, with the quantity
   and what it cost you in total. If the instrument isn't there yet, pick **New instrument…** and give it a symbol, name, type and
   currency.
3. From then on, log your **buys** and **sells** with their total amount and fee.

Quantities take decimals ("1.2345"), like IBKR's fractional shares.

## What you see

- **Portfolio value**: cash + positions, with the change since the previous close and the date of the price.
- **Gain**: value − contributed, in euros and as a percentage. **Contributed** is what you put in; **Cash**, what isn't invested.
- **Value chart**: what your portfolio was worth each day, with what you **contributed** as a dashed line, so you can tell gain
  from money you put in. Pick the period with **1W · 1M · 3M · 1Y · Max** (Max starts at your first trade) and slide your finger
  or mouse over it to see a day. Above it you get what you gained in that period, not counting contributions. On days without a
  closing price, positions count at what they cost: if you only have today's close, the line stays flat until today and jumps to
  today's value.
- **Positions**: quantity, last price, today's change, value, average price, cost, gain and weight in the portfolio. On a phone,
  as a list.
- With several investment accounts, pick **All** or one of them.

Tap a position to see its detail and its trades (you can **archive** one, with **Undo**), set **today's close**, or record a buy
or a sell.

In **Overview** and **Accounts**, an investment account with trades shows what it's **worth**, with what you contributed and the
gain underneath. Your accounts' total adds up that value. The monthly panel doesn't change: "Investment" is still what you
transferred that month.

## Currencies

Even if a fund is quoted in euros, what it holds inside can be in dollars. Each instrument has an **exposure by currency** (an S&P
500 fund: 100% dollar, for example), and with it Muninn tells you:

- How much of your portfolio **moves with each currency**, and how much it would drop if the dollar fell 5%.
- In the **Currency panel**: why your portfolio moved over the last week, month or year, splitting what was **market** from what
  was **currency**, and a **simulator** to try rises and falls.

The exposure is an **estimate** from each fund's weights. The exchange rate is the ECB reference rate, one per working day.
The ECB doesn't publish every currency (the Taiwan dollar or the Saudi riyal, for example, which weigh in emerging-market funds):
the panel tells you which ones are missing and how much they weigh, and their currency effect isn't counted (it stays in market).

## With Claude

With the Muninn connector ([Connect Claude and others](06-ai-assistants.md)) you can ask Claude things like "how are my
investments doing?", "how has my portfolio done this year?", "how much does the dollar affect me?" or "log that I bought 0.5 VWCE for €84".

If you also have your broker's connector (IBKR, for example), you can ask: "bring my positions and closing prices from IBKR into
Muninn". Claude reads from one side and writes to the other; if you load again, trades aren't duplicated.

## Not there yet

- Automatic prices: you set them by hand or with Claude.
- Dividends, realised gains and what you need for your tax return.
- Syncing with your broker on its own.
