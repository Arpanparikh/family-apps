# 🧺 Basket online — family shopping list & purchase history

This is the version of Basket that runs on **Cloudflare**, so no laptop has to stay on.
The laptop version is a separate project (the `basket` folder) and isn't changed by this one.

## Put it online

You need a computer with **Node.js** (22.19 or newer, the "LTS" version from https://nodejs.org). Only for
setting up: it doesn't have to stay on.

1. Create a free account at https://dash.cloudflare.com/sign-up and confirm your email address.
   Check that **Workers** and **D1** are on the free plan. Stay on the free plan: you don't need a paid one.
2. Put this folder next to your `basket` folder, so your list and history are found.
   Tidy up first: clear or finish anything you're in the middle of on the laptop version.
3. **Windows:** double-click **`setup.bat`**. **Mac or Linux:** run `npm install`, then `npm run setup`.
4. Your browser opens: sign in to Cloudflare and choose **Allow**.
5. Press Enter when it asks to copy your list and history.
6. If it asks for a **workers.dev subdomain**, choose a short name. It becomes part of your address.
7. It ends by showing your **address** and **family code**. Open the address, enter your name and the code,
   and send everyone else an invite link from **Settings → Invite someone**.

If something goes wrong halfway, just run it again: it continues where it stopped and never overwrites
a list that's already online.

**From then on, use only the online address.** The laptop version has its own separate list.

### Install it on your phone

- **iPhone:** open the address in Safari → Share → **Add to Home Screen**. The installed app may ask you to
  join once more; use the family code.
- **Android:** open it in Chrome → menu ⋮ → **Install app** (or **Add to Home screen**).

## Looking after it

Run these in this folder (open a terminal there):

| | |
|---|---|
| `npm run code` | Show the family code, if nobody is signed in any more |
| `npm run backup` | Save a copy of all data in `backups` (keep it private) |
| `npm run setup` | Publish again after the app was changed |
| `npm run dev` | Try it on this computer with an empty practice list |
| `npm test` | Check the receipt reader |

**Free limits:** Basket asks "anything new?" about 900 times an hour on each phone that has it open on screen,
and not when it's closed. The free plan has allowed about 100,000 requests a day. If you ever go over it,
Basket stops until the next day; on the free plan it doesn't cost anything.

## Who can get in

There are no passwords. Each device joins **once** and then stays signed in, as long as it uses
Basket at least once every 30 days.

- **Invite link**: **Settings → Invite someone**, and send the link. The other person
  opens it and enters their name. A link works for 30 minutes and can be used by several people
- **Family code**: the backup way in. It's shown in the same place
- **Lost phone?** **Settings → Joined devices → Remove**. It's signed out straight away and
  the family code changes; everyone else stays signed in
- **Forgot the code and no device is signed in?** Run `npm run code` on the computer you used for setting up
- 10 wrong codes block that internet connection from using the code for 15 minutes. Invite links still work
- A device is remembered per browser. Another browser or clearing cookies means joining again

## What it does

**To buy tab**
- Add items with an optional quantity, category and **store**; the list is grouped by category
- **Store lists**: tabs at the top (All · Costco · Aldi · … · + Store). Pick a store to see just what
  to buy there, plus items marked "any store". Items you add while a store is selected go on that
  store's list. Stores stay until you remove them (open an empty store to find **Remove**)
- **One item, several stores**: tap as many stores as you like when adding or editing an item. It shows
  up under each of them, and ticking it off in one store ticks it off everywhere. Adding an item that's
  already on another store's list just adds the store
- In a store view, **Clear bought items** only saves the ticked items from that view, so two people
  shopping at different stores at the same time don't mix up their purchases
- Tap an item to tick it off; it stays in place, crossed out, like a paper list. Tap the pencil to edit, add a note, or delete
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
- **+ Add purchase**, three ways:
  - **Scan a receipt** with the phone's camera
  - **Import a PDF or photo**: an order email saved as PDF, an invoice, or a picture of a receipt
    (choose several photos at once for a long receipt)
  - **Type it in**: one item per line, `name, quantity, price`, e.g. `Milk, 2 L, 3.49`. To give a price
    without a quantity, leave the middle empty: `Tape, , 2.50`
- **Edit prices** on any past purchase, e.g. fill them in later from the receipt
- Re-add a single item or a whole past purchase to the list
- Monthly summary: purchases, money spent, different items

**Receipts and your list: one trip, one entry**
- You always get to check and correct what was read before it's saved. Basket warns you if the items,
  tax and fees don't add up to the total
- **Cleared the list first, receipt later?** The receipt is added to the purchase that's already in History
  (same store, within a few days): it fills in prices and adds what wasn't on your list
- **Ticked but not cleared yet?** Those items go into the receipt's purchase and come off the list. So do
  unticked items that are clearly on the receipt
- **Receipt first, then cleared?** The ticked items are added to the receipt's purchase
- **This looks like a purchase already in History** shows which purchase it will be added to. Choose
  *Separate new purchase* there if it really was another trip
- If the receipt calls something by another name (`GV WHL MLK`), rename it or say which item it is once;
  Basket remembers for next time
- Receipts are read on your own device, in English, and aren't kept: only the purchase is saved

**Settings tab**
- Your name, invites and joined devices
- **Appearance**: automatic, light or dark (for this device)
- **Currency**: the symbol shown with prices (for the whole family). It doesn't convert amounts
- **Download purchase history** as a spreadsheet (CSV)

**Sharing**: everyone who opens the same server address sees the same list; changes appear on
other devices within a few seconds.

## Your data

Everything is in the `basket` database in your own Cloudflare account: the list, history, names of devices and
the family code. Receipts are read on your phone, so pictures and PDFs are never uploaded.

## How it's built

- `public/`: the app itself. The libraries that read receipts (pdf.js and Tesseract) are in `public/vendor`
- `src/`: the server. `basket.js` has the rules, `store.js` saves, `auth.js` decides who gets in
- `migrations/`: the layout of the database
- `scripts/`: setup, backup and copying data from the laptop version

## Known limits

- You need an internet connection to make changes (the app opens offline but can't edit).
- Everyone who has joined is equal: anyone can invite people or remove devices.
- Reading photos isn't perfect. Lay the receipt flat, in good light, and fill the picture with it.
- An item's price is what you paid for that line (e.g. 3.99 for "12" eggs), not a unit price.
