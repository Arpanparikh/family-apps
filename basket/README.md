# 🧺 Basket — family shopping list & purchase history

A small app (PWA) for the family: a shared **to-buy list** plus a **history of everything you've bought**,
from any store, online or in person.

## Run it on Windows

1. Install **Node.js** (the "LTS" version) from https://nodejs.org. Click Next through the installer.
2. Copy this `basket` folder anywhere on your laptop.
3. Double-click **`start.bat`**. The app opens in your browser at http://localhost:3000
   (if the page is blank the first time, refresh it).
4. Keep the black window open while using the app. Close it (or press Ctrl+C) to stop.

5. The first time, enter your name and the **family code** shown in the black window.
   That computer is then remembered.

No `npm install` needed: everything is included. (The libraries that read receipts, pdf.js and Tesseract,
are in `public/vendor` with their licences.)

Alternative: open a terminal in the folder and run `node server.js`.

## Try it from your phone (same Wi-Fi)

When the server starts it prints an address like `http://192.168.1.23:3000`.
Open that in your phone's browser and enter the family code once, or send yourself an invite link (below).

- If Windows asks whether to allow Node.js on networks, choose **Allow** for *Private networks*.
- Your Wi-Fi must be set as a *Private* network in Windows.
- Over plain Wi-Fi (http) the app works fully on the phone but **can't be "installed" as an app yet**;
  browsers only allow that over https. That comes with hosting.

## Who can get in

There are no passwords. Each device joins **once** and then stays signed in, as long as it uses
Basket at least once every 30 days.

- **Invite link**: **Settings → Invite someone**, and send the link. The other person
  opens it and enters their name. A link works for 30 minutes and can be used by several people
- **Family code**: the backup way in. It's shown in the same place, and in the black window
- **Lost phone?** **Settings → Joined devices → Remove**. It's signed out straight away and
  the family code changes; everyone else stays signed in
- **Forgot the code and no device is signed in?** Look at the black window on the computer running
  Basket. The code is printed there every time it starts (close it and run `start.bat` again if needed)
- **Start over**: close the black window, delete `data/auth.json` and start again. You get a new code and
  every device has to join again. The list and history are not affected
- A device is remembered per browser and per address. Using another browser, clearing cookies, or the
  laptop getting a new Wi-Fi address (`192.168…`) means joining again. Reserving a fixed address for the
  laptop in your router's settings avoids that last one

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

The list and history are stored in `data/db.json`, and the family code and joined devices in
`data/auth.json` (both created on first use). Back them up by copying the `data` folder, and keep it private.

## Known limits of version 1

- **Not ready for the internet as is.** Over plain Wi-Fi (http) traffic isn't encrypted, which is fine
  at home. Put it behind https before hosting it online.
- Reading photos isn't perfect. Lay the receipt flat, in good light, and fill the picture with it.
- Everyone who has joined is equal: anyone can invite people or remove devices.
- Needs a connection to the laptop to make changes (the app opens offline but can't edit).
- An item's price is what you paid for that line (e.g. 3.99 for "12" eggs), not a unit price.
