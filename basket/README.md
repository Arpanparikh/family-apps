# 🧺 Basket — family shopping list & purchase history

A small app (PWA) for the family: a shared **to-buy list** plus a **history of everything you've bought**,
from any store, online or in person.

## Run it on Windows

1. Install **Node.js** (the "LTS" version) from https://nodejs.org. Click Next through the installer.
2. Copy this `basket` folder anywhere on your laptop.
3. Double-click **`start.bat`**. The app opens in your browser at http://localhost:3000
   (if the page is blank the first time, refresh it).
4. Keep the black window open while using the app. Close it (or press Ctrl+C) to stop.

No `npm install` needed: the app has no dependencies.

Alternative: open a terminal in the folder and run `node server.js`.

## Try it from your phone (same Wi-Fi)

When the server starts it prints an address like `http://192.168.1.23:3000`.
Open that in your phone's browser.

- If Windows asks whether to allow Node.js on networks, choose **Allow** for *Private networks*.
- Your Wi-Fi must be set as a *Private* network in Windows.
- Over plain Wi-Fi (http) the app works fully on the phone but **can't be "installed" as an app yet**;
  browsers only allow that over https. That comes with hosting.

## What it does

**To buy tab**
- Add items with an optional quantity, category and **store**; the list is grouped by category
- **Store lists**: tabs at the top (All · Costco · Aldi · … · + Store). Pick a store to see just what
  to buy there, plus items marked "any store". Items you add while a store is selected go on that
  store's list. Change an item's store with ✎
- In a store view, **Clear bought items** only saves the ticked items from that view, so two people
  shopping at different stores at the same time don't mix up their purchases
- Tap an item to tick it off; it stays in place, crossed out, like a paper list. Tap ✎ to edit, add a note, or delete
- Shows who added each item, when it was last bought, and the **last price paid** (and where)
- **Buy again** chips: your most frequently bought items, one tap to add
- Typing suggests items you've bought before and remembers their category
- **Clear bought items**: pick the store and enter a **price for each item** (optional; last price is
  shown as a reminder). Ticked items are saved to History; unticked items stay for next time.
  Leave the total empty and it's worked out from the item prices

**History tab**
- Every purchase with date, store, online / in-store, total, and who did it
- **Search** (e.g. "batteries") → last bought date, store, how many times, roughly how often,
  last price paid, and the lowest price you've paid (and where)
- **+ Log purchase**: record online orders or anything bought without the list.
  One item per line: `name, quantity, price`, e.g. `Milk, 2 L, 3.49`. To give a price without a
  quantity, leave the middle empty: `Tape, , 2.50`
- **Edit prices** on any past purchase, e.g. fill them in later from the receipt
- Re-add a single item or a whole past purchase to the list
- Monthly summary: purchases, money spent, different items

**Sharing**: everyone who opens the same server address sees the same list; changes appear on
other devices within a few seconds.

## Your data

Everything is stored in `data/db.json` (created on first use). Back it up by copying that file.

## Known limits of version 1

- **No login/password.** Anyone who can reach the server can use it. Fine on your home Wi-Fi,
  but don't expose it to the internet like this. Adding a login is part of the hosting step.
- Needs a connection to the laptop to make changes (the app opens offline but can't edit).
- An item's price is what you paid for that line (e.g. 3.99 for "12" eggs), not a unit price.
- Prices are plain numbers with no currency symbol.
