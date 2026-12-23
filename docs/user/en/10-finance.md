---
title: Finance
description: Your accounts, expenses, income and savings, with the balance always up to date.
order: 10
status: parcial
group: modulos
icon: finance
---

# Finance

> **Status:** you can already create accounts, log expenses, income, savings and investments, see each account's balance and keep track of your
> subscriptions with a reminder before each charge. There's no bank import yet: transactions are logged by hand (or by
> asking the assistant).

## Turn it on

Finance is a module: if you don't see it in the menu, go to **Settings › Modules** and turn on **Finance**. Turning it off only hides it;
your data stays there.

## Accounts

Start by creating your accounts in the **Accounts** tab (or with the button that shows up the first time):

- **Checking**, **Cash** or **Other**: your day-to-day money.
- **Savings**: a savings jar. You can give it a **goal** and you'll see how far along you are ("Goal €12,000 · 78%").
- **Investment**: a broker account. With trades, it shows what it's **worth**, with what you contributed beside it: see
  [Investments](15-investments.md).

The **opening balance** is what's in the account today. If it starts below zero (an overdraft), tick the box. From then on,
**the balance works itself out** from your transactions: you never have to touch it by hand.

## Log a transaction

Press **Transaction** (on your phone, the **+** next to "Finance"; on a computer, in the **Transactions** tab, the form is always on the right) and choose the type:

| Type | What it does |
|---|---|
| **Expense** | Takes money out of the account. Pick a category (Groceries, Leisure…). |
| **Income** | Adds money to the account (Salary, Invoices…). |
| **Savings** | Moves money from an account to your savings jar. |
| **Investment** | Moves money from an account to your investment account. |
| **Transfer** | Moves money between any two accounts (from the bank to cash, for example). |

The amount accepts a comma or a period ("24,90") and is saved down to the exact cent. The date is today unless you choose another one.

When you save, a notification with **Undo** shows up, in case you made a mistake.

## View and search

- **Overview**: how much of your salary you keep and where the rest goes, on a single screen. To change month, press its name
  and pick any month and year; on a computer you also have the arrows. It's explained in [Your plan](#your-plan). You'll also see:
  - **To do**: what's waiting for you, the upcoming charges (with **Log**) and the income to review. If there's nothing, it isn't shown.
  - **Month by month**: how much you kept in each of the last six months (on large screens).
  - **Movement in your accounts**: everything that came in and went out that month, including what you were paid back. **To your
    savings** and **Invested** show how much your savings and investment accounts grew that month, whichever account the money came
    into; if you pay for something straight from a savings jar, it subtracts. Investment counts what you **put in**, not what your
    portfolio gains or loses (you see that in Investments). **Day to day** is how much the rest of your accounts grew (or shrank).
    On your phone it's one line with what came in, what went out and the day to day: tap it to see everything.
- **Transactions**: the month's transactions, grouped by day with each day's total. Change month just like in the Overview and filter by text,
  type, category or account. On your phone, type, category and account are behind the filter button (the funnel), next to the
  search. If you filter by an account, transfers show up with a sign: what goes out (−) and what comes in (+).
  The text searches the description and the note, ignoring capitals and accents; if you type several words, you get the transactions
  that have all of them, in any order ("milk coffee" finds "Coffee with milk").

## Your plan

The plan splits your **take-home salary** into groups with a limit: for example, 30% for fixed costs and 10% for leisure. Whatever you don't
assign is the minimum you want to keep.

Press **Create my plan** in the Overview and start from a template:

- **By goals**: fixed costs 30%, leisure 10%, learning and gifts 10%. You keep at least 50%.
- **50/30/20**: the classic split between needs, wants and savings.
- **From scratch**: you choose the groups.

They're a starting point, not advice: raise or lower each limit with **−** and **+**, and tap a group to change its name, its color or the
categories that count in it. When you save, you can **Undo**.

In the Overview, each group shows how much you've spent, its limit (the mark on the bar) and whether you have room left or have gone over.
The groups you've gone over come first, and if they don't all fit, **See all 7** (or however many you have) opens them. Tap a group to see
its categories, and a category to go to its transactions. What you spend in a category without a group shows up separately, under **No group**. Without a plan you'll
still see how much of your salary goes to each category.

**Which salary is used.** The sum of that month's income whose category is your salary. If you get paid at the end of the month, the salary
counts for the next month: from day 25 by default, and you can change it in the plan. If this month's isn't logged yet, the latest one is
used and you're told so.

## When you get money back

If you pay €34.50 for dinner and a friend sends you €17.00, dinner cost you €17.50. For the Overview to count it that way, link the
income to its expense:

- When you log or edit an income, tap **It pays back an expense** and choose which one. Muninn suggests the best matches, and you can
  search for another by its description.
- If you have a category for money friends send you, edit it in **Accounts** and choose **To review** under **How it counts**. Income in
  that category waits in the Overview: for each one, choose the expense or press **Not a refund**. Muninn never links anything on its own.

The refund subtracts in the month **of the expense**, even if it arrives later. If you get back more than it cost, the rest counts as other
income. Your account balances don't change: the money came in all the same.

## Edit and archive

Tap a transaction to change any detail or **archive** it. Archiving removes it from the balances and the list, but doesn't delete it:
the notification has **Undo**. The same goes for accounts and categories (in **Accounts**): an archived account is no longer shown and its
transactions are kept; an archived category is no longer offered, but older transactions still show it.

On a computer, the archive button of each account, category or subscription shows up when you hover over its row (or reach it
with the keyboard); on your phone it's always there.

## Categories

You start with a few built-in ones (Housing, Groceries, Subscriptions, Transport, Restaurants, Leisure, Health, Other; and Salary,
Invoices and Other income). In **Accounts** you can rename them, change their color, archive them or create your own.
For expense categories you also choose their group in the plan, and for income ones, whether it's your salary, other income or something to review.

To **sort them** the way you like, drag them by the handle on the left (⠿). With the keyboard: go to the handle with Tab, press Space or
Enter, move it with the arrow keys and press again to drop it. Expenses and income are sorted separately, and that's the order you see them in
when you log a transaction and in the filters. A notification with **Undo** shows up.

## Subscriptions

In the **Subscriptions** tab you add what you pay every week, month, quarter or year (Spotify, car insurance, a domain): name, amount,
account, category, next charge and how many days before you want the reminder (3 by default). You'll see how much they add up to per month and per year.

When a charge is coming up, it shows up on Home, in the Overview and in the **Subscriptions** tab, and if you turned on notifications you'll get one on your phone
([Notifications](13-notifications.md)):

- **Log** saves it as an expense (with a repeat icon in the list) and moves the subscription on to the next period.
- **Skip** moves on to the next period without logging anything (you weren't charged that month). It's in the
  **Subscriptions** tab; Home and the Overview only have **Log**.

Both have **Undo**. **Muninn never logs a charge on its own**: it isn't connected to your bank and doesn't know whether you were actually charged,
whether the price changed or whether you cancelled. If you don't open the app, the charge stays "overdue" until you log it or skip it.

Shortcut: when you log an expense, tick **Repeat every month (subscription)** and the subscription is created with that first charge already logged.

A subscription you no longer pay is **archived** (it stops reminding you; its logged charges are kept).

## With the assistant

If you have an assistant connected ([Connect Claude and others](06-ai-assistants.md)), you can tell it "I spent 24.90 at the cinema" or
ask "How much do I have in my savings jar?", "How am I doing this month?" or "Have I gone over on leisure?", and also "Which subscriptions charge me this week?" or "Log the Spotify charge". It can't
delete anything either: at most, it archives.

## What's not here yet

- Importing transactions from the bank (Imagin CSV) or connecting it directly.
- More than one currency in your everyday accounts: they're in euros. Investments can be in another currency
  ([Investments](15-investments.md)).
