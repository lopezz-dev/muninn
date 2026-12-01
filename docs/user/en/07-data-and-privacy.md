---
title: Your data and privacy
description: Where your information is stored and who can see it.
order: 7
status: disponible
group: cuenta
icon: shield
---

# Your data and privacy

## Where it's stored

- **In the cloud (Supabase):** your projects, tasks and notes, your finances (accounts, transactions, categories and subscriptions),
  your News sources and articles and your settings are stored in a Postgres database, which lets them sync
  across devices.
- **Only on your device:** your conversations with the [Assistant](11-assistant.md) and the images you show it stay on that
  device and don't travel to your account (what the assistant changes does, like any other change).
- **Only on your device, without an account:** if you connect Claude or another assistant **directly on your computer** without setting up your
  account (the advanced option in [Connect Claude and others](06-ai-assistants.md#setup-advanced)), the data it handles goes
  to a local file (`~/.muninn/data.json`) and doesn't leave your computer. It isn't the same data you see in the app.
- **Your own server:** Muninn is designed so it can be hosted on your own server in the future.

> **Right now, in the app:**
>
> - **With an account:** your data is stored in Supabase, on a server in the European Union (Paris). Your
>   appearance (glass and accent color) and the modules you have turned on also go with your account. What you
>   change on one device shows up on the others right away, no reload needed.
> - **In demo mode:** what you create lives in the browser's memory and is lost when you reload. Only the
>   appearance is saved, on this device.

## News

To bring you new articles even when your computer is off, the Muninn server **downloads your RSS feeds** every
hour (and when you press **Refresh**). The websites you follow see that download as a visit from the server, not from you. The summary of what's
important, on the other hand, is made by the model on your computer (see [News](12-news.md)).

## Offline

With an account, Muninn keeps **on that device** a copy of the last things you saw (projects, tasks, notes, finances, news and
settings) so it opens instantly and you can look things up even without a connection.

### What you can do offline

- **Tasks:** create, edit, move and reorder them (in the calendar too), complete, reopen, archive and restore them.
- **Subtasks:** add, check, reorder and remove them.
- **Notes:** change the title and write in them.

What you change shows up right away, as always, and is kept on the device until you're back online. At the bottom you'll see the
**"Offline · 3 changes to send"** notice and, on every card or note with something pending, a small clock. A note that's waiting says
**"Saved on this device"**. Tap the notice to see the list of what's left to send, in order, and **Discard** anything you no longer
want. The same list is in **Settings › Data**.

**Undo** still works: if you undo something that hasn't been sent yet, it simply isn't sent.

### What needs a connection

Everything else: creating or moving columns and projects, moving or pinning notes, creating new notes, comments, Finance, Investments,
deleting for good, Settings, GitHub, News and the assistant. If you try it offline, Muninn lets you know and leaves it as it was.

> **Coming soon:** creating notes and moving them in the tree, comments and Finance transactions, offline too.

### When you're back online

Changes are sent by themselves, in the order you made them, and Muninn tells you: "3 changes sent".

- If you changed the same thing somewhere else in the meantime (another device, Claude…), **what you did offline wins**, because it's
  the latest, and the notice has **Undo** to go back to the other value.
- If it was the **text of a note** and it had changed somewhere else, nothing is overwritten: what you wrote offline is saved as a **new
  note**, "Title (offline)", right after the original. That way you have both versions.
- If something can't be applied anymore (for example, the task was deleted on another device), it's discarded and Muninn tells you which.
- If your session expired, the notice says **"sign in again"**: sign in with the same account and everything is sent. Nothing is lost.
- Anything that can't be sent within **7 days** is discarded, and Muninn tells you how many changes there were.

If you **sign out** with unsent changes, Muninn warns you first and offers **Sign out anyway** (then they're lost).

That copy and the pending changes are private: they're cleared from the device when you **sign out**, the copy expires after 7 days
without opening the app, and only your account can retrieve it. In demo mode nothing is kept when you reload.

## Your session

- You sign in with a code sent to your email, or with GitHub. Muninn doesn't store passwords.
- Your session is saved in the browser or in the app on that device, so you don't have to sign in every
  time. **Sign out** (in Settings › Account) clears it from that device. There you can also see which other
  devices it's open on and sign them out: [Account and security](14-account-and-security.md).
- Before sending you the code, Cloudflare Turnstile checks that you're not a robot. It doesn't use advertising
  cookies or follow you around other websites; Muninn only gets a "yes" or a "no".
- If you sign in with GitHub, Muninn only gets your name, your email and your profile picture, to show them in the app.
- When you sign out, the app forgets what it had loaded: nobody who later signs in on that device with another
  account will see your data.

## Who can see it

- Each row in the database belongs to a user, and the database itself stops anyone
  else from reading or changing it (*Row Level Security*). It's not just a check in the app.
- AI assistants only see what you ask for through Muninn's tools, and they can never delete data.

## Activity history

Muninn keeps a log of changes (what was created, moved or completed, and whether you did it, an
assistant, GitHub or an agent). It's used for summaries ("what did I do this week?") and it can't be edited.
