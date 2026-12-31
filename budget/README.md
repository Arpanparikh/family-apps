# Budget

A monthly budget and net worth app for two people. It works on Android and iPhone, and runs in your own
**Cloudflare** account. It starts empty. [Basket](../basket/) is a separate app in the same repository.

## Put it online

You need a computer with **Node.js** (22.19 or newer, the "LTS" version from https://nodejs.org). It doesn't
have to stay on afterwards.

1. Get this repository on that computer and open the `budget` folder.
2. **Windows:** double-click **`setup.bat`**. **Mac or Linux:** open a terminal in this folder, run `npm install`, then `npm run setup`.
3. If your browser opens, sign in to Cloudflare and choose **Allow**. Stay on the free plan.
4. It ends by showing your **address** and your **budget code**, like `ABCD-2345`. Open the address, enter the code
   and your name.
5. In the app, open **Settings** → **Share invite link** and send it to the second person. They open it and type their
   name. A link works for 30 minutes; the budget code always works.

If something goes wrong halfway, run it again: it continues where it stopped and never touches your data.

### Put it on your home screen

Open the address on the phone:

- **iPhone:** in Safari → Share → **Add to Home Screen**. The installed app asks for the code, even if you
  joined with a link. You find it in Safari, in the app's Settings.
- **Android:** in Chrome → menu ⋮ → **Install app** or **Add to Home screen**.

## How it works

New to the app? Home starts with a list of **First steps**, and the **Guide** (the ? at the top, or in the menu on a
computer) explains everything in plain words. In short:

- **Limits** carry over to every new month until you change them. Changing a past month changes only that month.
- **Suggested limits** appear on the Budget tab after your first complete month. They use what you really spent in
  up to 3 complete months. Nothing changes until you tap one.
- **Warnings** show inside the app at 80% of a limit and when you go over. A category marked **Fixed bill** only warns
  when it goes over. They can also come as notifications.
- **Amounts** can be sums: `25.36+43+29.99`. For a refund, start with −.
- **Repeat** adds rent or salary by itself: every week, every 2 weeks, every month or every year. Change or stop it in Settings.
- **Suggestions while you type a note** come from everything you added before. Tap one to fill in the category, and the
  amount of the last time if you didn't enter one.
- **Deleted something by mistake?** Tap **Undo** in the message. It stays for about 9 seconds.
- **Transfer** is money moved to your own savings or an account abroad. It isn't spending, and it doesn't change
  balances by itself: update those on the Net worth tab, for example once a month.
- **Split over categories** divides one receipt, for example over groceries and household items.
- **Coming up** on Home shows the bills and income of the next weeks.
- **Savings goals** (on the Budget tab) show what to set aside each month.
- **Year** (on the Charts tab) shows totals, averages and every category month by month.
- **Notifications** are turned on per device in Settings, with a switch for each kind. On iPhone they only work when the
  app is opened from the home screen. They're sent from your own Cloudflare account through the notification service of
  Google, Apple, Mozilla or Microsoft. The contents are encrypted, so those services can't read them.
- **Net worth** is what you own minus what you owe. Other currencies use the exchange rate you enter.
  An account you add later makes the line jump in that month. To avoid that, use **Update balances** with an earlier date.
- **Without a connection** you can look at your budget and add transactions. They're sent when you're online with the app open.

## Looking after it

Run these in this folder:

| | |
|---|---|
| `npm run ai` | Turn on AI help (see below) |
| `npm run code` | Show the budget code, if no device is signed in any more |
| `npm run backup` | Save a copy of all data in `backups` (keep it private) |
| `npm run setup` | Publish again after the app was changed. Phones that have it open then show **There’s a new version** |
| `npm run dev` | Try it on this computer with a practice budget |
| `npm test` | Check the calculations, signing in, saving, working offline and notifications |

**Free limits:** Cloudflare's free plan counts requests and the database rows that are read, for all apps in your account
together. Each device keeps a copy and only asks for what changed. A new device starts with this month and last month,
plus the totals of every month; older transactions are loaded when you look at them. While the app is on screen it asks
"anything new?" every 20 seconds, every minute when nobody touched it for 2 minutes, and every 5 minutes after 10 minutes.

## AI help

Optional, and off until someone turns it on. It uses **Gemini**, from Google, with your own free key.

1. Get a key at https://aistudio.google.com: sign in and choose **Get API key**. Don't turn on billing for that Google project
   if you want it to stay free.
2. Run `npm run ai` in this folder and paste the key. It's tried first, and then kept in your Cloudflare account. It isn't saved on this computer
   or in git. One key can be used for both apps.
3. In the app, open **Settings → AI help** and choose what you want, on each device.

At the top when you add a transaction, **In your own words** understands "45.20 at Costco yesterday, 4.50 coffee". **Read a receipt** takes
the total, shop and date from a photo or PDF. On Charts, **Ask a question** answers things like "What did we spend on the car this year?" or "How much can
we still spend on groceries?", and **the month in short** shows what stood out. That works without AI too; with it, Gemini can make a few sentences of it.

- **You always check the result** before it's saved. AI can misread things.
- **Privacy:** what you write or photograph is sent to Google, with the names of your categories. On the free plan, Google may use it to improve its products, and people
  may read it. Check Google's current terms. For a question, only the question and the names of your categories are sent: Gemini turns it into a
  search, and your own device looks up the answer and does the sums. For the month in short, the facts you see on the screen are sent, with their
  amounts. Sentences with a number that isn't in those facts are thrown away. Your other transactions, balances and names aren't sent.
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

## Privacy

- Everything is in the `budget-app` database in your Cloudflare account. Whoever can open that account can read it,
  so turn on two-step verification there.
- There are no passwords. A device opens an invite link or enters the budget code **once** and stays signed in, as long as it's used at
  least once every 60 days. **Anyone with the code or a working link can open your budget**, so only share them with each other.
- 10 wrong codes block that internet connection for 15 minutes.
- At most two people. Both are equal: each can change everything, see the code, or remove the other.
- Each phone keeps a copy so the app opens without a connection. Signing out deletes it. Use a screen lock.
- **Lost phone?** Settings → **Show budget code** → **Make a new code**. All other devices are signed out.

## Credits

Icons by [Lucide](https://lucide.dev) (ISC License). Font: Hanken Grotesk (SIL Open Font License).
