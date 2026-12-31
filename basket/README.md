# 🧺 Basket online — family shopping list & purchase history

A shared shopping list that remembers what you bought, where and for how much. It runs on **Cloudflare**, so no
computer has to stay on. [Budget](../budget/) is a separate app in the same repository.

## Put it online

You need a computer with **Node.js** (22.19 or newer, the "LTS" version from https://nodejs.org). Only for
setting up: it doesn't have to stay on.

1. Create a free account at https://dash.cloudflare.com/sign-up and confirm your email address.
   Check that **Workers** and **D1** are on the free plan. Stay on the free plan: you don't need a paid one.
2. Did you use the older version of Basket that ran on a laptop? Put the `family-apps` folder next to its `basket` folder, so
   your list and history are found. Clear or finish anything you're in the middle of there first.
3. **Windows:** double-click **`setup.bat`** in this folder. **Mac or Linux:** open a terminal in this folder, run `npm install`, then `npm run setup`.
4. Your browser opens: sign in to Cloudflare and choose **Allow**.
5. Press Enter when it asks about the list and history of the laptop version. Without one, you start empty.
6. If it asks for a **workers.dev subdomain**, choose a short name. It becomes part of your address.
7. It ends by showing your **address** and **family code**. Open the address, enter your name and the code,
   and send everyone else an invite link from **Settings → Invite someone**.

If something goes wrong halfway, just run it again: it continues where it stopped and never overwrites
a list that's already online.

**From then on, use only the online address.** The laptop version keeps its own separate list.

### Install it on your phone

- **iPhone:** open the address in Safari → Share → **Add to Home Screen**. The installed app may ask you to
  join once more; use the family code.
- **Android:** open it in Chrome → menu ⋮ → **Install app** (or **Add to Home screen**).

## Looking after it

Run these in this folder (open a terminal there):

| | |
|---|---|
| `npm run ai` | Turn on AI help (see below) |
| `npm run code` | Show the family code, if nobody is signed in any more |
| `npm run backup` | Save a copy of all data in `backups` (keep it private) |
| `npm run setup` | Publish again after the app was changed. Phones that have Basket open then show **There's a new version** |
| `npm run dev` | Try it on this computer with an empty practice list |
| `npm test` | Check the receipt reader, signing in, saving changes, working offline, and notifications |

**Free limits:** Cloudflare's free plan counts requests and the database rows that are read. Each device keeps a copy
and only asks for what changed. A new device gets the list, the 10 newest purchases and a short summary of History (one
row), which is enough for last prices, search and totals. Older purchases are loaded when you look at them; only
**Download purchase history** needs them all.

Others' changes appear by themselves because Basket asks "anything new?" while it's open on screen: every 4 seconds while
someone is using it or changing things, every 20 seconds after a minute without that, and once a minute after 10 minutes.
Each time is one request and reads about 2 rows. When it's closed or in the background it doesn't ask. The limits are for
your whole Cloudflare account, so other apps in it count too. If you ever go over a limit, Basket goes on like without a
connection until the next day; on the free plan it doesn't cost anything.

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
- **Running low?** Things you buy regularly and probably need again soon. It needs at least 3 purchases on different days
  to see how often you buy something. Tap to add it, or × for *later* or *never* (for the whole family; undo *never* in Settings)
- **The cart button** at the top tells the others you're going shopping, so they can still add things
- **Buy again** chips: your most frequently bought items, one tap to add
- **Suggestions while you type**, from everything you've bought before: when you last bought it and what it cost.
  Tap one to add it. The category is remembered, and a quantity or store you filled in already is kept
- **Saved lists**, like "Weekly basics" or "Taco night": tap **Saved lists**, untick what you still have at home, and add the
  rest at once. Make one from scratch, from what's on the list now, or from a past purchase (**Save as list** in History).
  They're for the whole family, and also appear when you type their name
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
- **Edit** any past purchase: store, type, date, total, and its items. Rename, add or remove items, or fill in
  prices later from the receipt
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
- Receipts are read on your own device, in English, unless you turn on **AI help**. They aren't kept: only the purchase is saved

**Undo**
- After removing an item, clearing bought items, or saving, editing or deleting a purchase, tap **Undo** in the
  message at the bottom. It stays for about 9 seconds

**Without a connection**
- Basket opens with the list and history from last time, and you can keep adding, ticking, clearing and editing.
  The top shows **Offline** and how many changes still have to be sent
- They're sent when Basket is open and has a connection again. So open it once after shopping
- If someone else changed the same thing meanwhile and yours can't be saved, Basket tells you what it was
- Older purchases that were never opened on this device need a connection to show their items
- Importing receipts, invites, your name and notification settings need a connection

**Settings tab**
- Your name, invites and joined devices
- **Appearance**: automatic, light or dark (for this device)
- **Notifications**: turn them on for each device, and choose which ones: added to the list, going shopping,
  purchases, running low (at the hour you choose) and new devices. On iPhone they only work when Basket is opened
  from the home screen
- **App lock**: ask for a PIN, fingerprint or face when Basket is opened on this device (see below)
- **Currency**: the symbol shown with prices (for the whole family). It doesn't convert amounts
- **Download purchase history** as a spreadsheet (CSV)

**Sharing**: everyone who opens the same server address sees the same list; changes appear on
other devices within a few seconds.

## AI help

Optional, and off until someone turns it on. It uses **Gemini**, from Google, with your own free key.

1. Get a key at https://aistudio.google.com: sign in and choose **Get API key**. Don't turn on billing for that Google project
   if you want it to stay free.
2. Run `npm run ai` in this folder and paste the key. It's tried first, and then kept in your Cloudflare account. It isn't saved on this computer
   or in git. One key can be used for both apps.
3. In the app, open **Settings → AI help** and choose what you want, on each device.

**Add several** understands a sentence, something you say with the microphone of your keyboard, or a whole recipe. **Read receipts
with AI** is usually better with photos than reading on the device. If Gemini doesn't answer, the receipt is read on the device as before.
**Ask a question** (in History) answers things like "When did we last buy batteries?" or "Where is milk cheapest?". **Month in short** shows what
stood out in a month. That works without AI too; with it, Gemini can make a few sentences of it.

- **You always check the result** before it's saved. AI can misread things.
- **Privacy:** what you write or photograph is sent to Google. On the free plan, Google may use it to improve its products, and people
  may read it. Check Google's current terms. For a question, only the question is sent: Gemini turns it into a search, and your own device looks up
  the answer and does the sums. For the month in short, the facts you see on the screen are sent. Sentences with a number that isn't in those facts
  are thrown away. The rest of your lists and history isn't sent.
- **Limits:** at most 100 requests a day for this app. Google has its own free limits, which can change. When they're used up, everything
  else keeps working.
- Take the key away again with `npm run ai -- --off`. To try it with `npm run dev`, use `npm run ai -- --local`.

## App lock

**Settings → App lock** asks for a PIN, fingerprint or face when the app is opened. Every device has its own. Your
fingerprint or face never leaves the phone: the app only hears whether it was right.

- After 5 wrong PINs you have to wait, longer each time.
- **Forgot the PIN?** Sign out on the lock screen and join again. Changes that weren't sent yet are lost.
- It's meant for people who pick up your unlocked phone. It doesn't encrypt what's stored, so someone with the right tools and
  your unlocked phone could still get at it. Keep using the lock of the phone itself.
- Notifications can still show on your phone's lock screen. Change that in the phone's settings.

## Your data

Everything is in the `basket` database in your own Cloudflare account: the list, history, names of devices and
the family code. Receipts are read on your phone, so pictures and PDFs are never uploaded, unless you turn on AI help for receipts.

Notifications are sent from your own Cloudflare account through the notification service of Google, Apple, Mozilla or
Microsoft. The contents are encrypted, so those services can't read them.

Each device also keeps a copy of the list and history, so Basket opens without a connection. Signing out deletes it.
A removed device deletes its copy the next time Basket is opened there with a connection, so use a screen lock.

## How it's built

- `public/`: the app itself. `rules.js` has the rules for every change, used by the app and the server.
  `sync.js` keeps the copy on the device and sends changes. The libraries that read receipts (pdf.js and Tesseract) are in `public/vendor`
- `src/`: the server. `store.js` saves, `auth.js` decides who gets in, `ai.js` and `gemini.js` are for AI help,
  `notices.js` decides what to notify about (it looks every minute) and `push.js` sends it
- `migrations/`: the layout of the database
- `scripts/`: setup, backup and copying data from the laptop version

## Known limits

- Changes made without a connection are only sent while Basket is open, not in the background.
- Everyone who has joined is equal: anyone can invite people or remove devices.
- Reading photos isn't perfect. Lay the receipt flat, in good light, and fill the picture with it.
- An item's price is what you paid for that line (e.g. 3.99 for "12" eggs), not a unit price.
