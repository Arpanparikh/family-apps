# Family apps

Two apps for at home. They work on Android, iPhone and computers, also without a connection, and run in your own
[Cloudflare](https://www.cloudflare.com) account on the free plan. The apps have been created with Claude.

| | | |
|---|---|---|
| 🧺 **[Basket](basket/)** | Shared shopping list and purchase history | Store lists, receipt scanning, price history, "running low" reminders, saved lists |
| 💰 **[Budget](budget/)** | Monthly budget and net worth for two people | Limits and warnings, repeating bills, savings goals, charts, net worth in several currencies |

They share this repository but are separate apps: each has its own address, database and code to join. Publishing one
doesn't change the other. How to use each app is in its own README.

## Get the code

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 22.19 or newer.

```
git clone https://github.com/YOUR-NAME/family-apps.git
```

## Put an app online, or update it

Do this in the folder of the app, `basket` or `budget`:

```
cd family-apps/basket
npm install
npm run setup
```

On Windows you can also double-click `setup.bat` in that folder.

The first time, this creates the app and its database, and shows your address and code. If the app is already online, it
finds it by its name and updates it: your data stays, and nobody has to join again. So **don't change `name` or
`database_name`** in `wrangler.jsonc`.

`npm run setup` writes the ID of your database in `wrangler.own.jsonc`. That file stays on your computer and isn't uploaded to
GitHub. Without it, setup and backup find your database again by its name.

| In the app's folder | |
|---|---|
| `npm run setup` | Publish |
| `npm run backup` | Save a copy of all data in `backups` |
| `npm run code` | Show the code to join |
| `npm run ai` | Turn on AI help with a free Gemini key |
| `npm run dev` | Try it on this computer with practice data |

**GitHub has the code, not your data.** The lists, purchases and transactions are only in your Cloudflare account, and
`backups` is never uploaded to GitHub. Keep your backups somewhere safe.

## Who can get in

Anyone can read this code, but not your data. To open an app, someone needs its address **and** the family code (Basket), the
budget code (Budget) or an invite link. The codes are made by setup and kept in your own database, never in these files. Everyone
who puts the apps online gets their own database and code.

Never put these on GitHub, also not in an issue or a screenshot: your `workers.dev` address, your codes, invite links, your Gemini key, and
anything from `backups`.

## Change something

1. Make the change and try it with `npm run dev`.
2. Run `npm test` in this main folder. It checks both apps and needs no installation.
3. Keep it: `git add -A`, `git commit -m "What changed"`, `git push`.
4. Publish the app you changed with `npm run setup`.

Some files are in both apps, because each app is published separately: the app lock, sending notifications and the version
stamp. Change them in both; `npm test` tells you if you forget.

## What's in an app's folder

| | |
|---|---|
| `public/` | The app itself: what phones download |
| `src/` | The server: a Cloudflare Worker |
| `migrations/` | The layout of the database, one step at a time. Only add new ones; never change old ones |
| `scripts/` | Setup, backup and publishing |
| `test/` | Tests |

No framework and no build step. The only tool that's installed is Cloudflare's own, Wrangler.

## License and credits

The code of these apps is free to use under the [MIT License](LICENSE). The libraries, icons and fonts in them have their own
licenses.

Basket reads receipts with [pdf.js](https://mozilla.github.io/pdf.js/) and [Tesseract.js](https://tesseract.projectnaptha.com).
Budget uses [Lucide](https://lucide.dev) icons and the Hanken Grotesk font. Their licenses are in the folders with those files.
