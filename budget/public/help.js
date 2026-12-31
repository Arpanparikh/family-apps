// The guide inside the app. Text only: **bold** is the only formatting.

export const TOPICS = [
  { id: 'start', icon: 'idea', hue: 'amber', title: 'Your first 10 minutes', body: [
    ['steps', 'On **Budget**, tap **Set limits**. Enter the income you expect each month and a limit for the categories you use. Leave the rest empty.',
      'Tap **Add**, choose **Income** and enter your salary. Tick **Repeat**, choose how often, and it’s added by itself from then on.',
      'Add your rent and other fixed bills the same way, as an **Expense** that repeats.',
      'From now on, add each expense when you pay. It takes a few seconds.',
      'On **Net worth**, add your bank accounts, savings and debts.',
      'In **Settings**, tap **Share invite link** and send it to the person you share your budget with.'],
    'You don’t have to get the limits right straight away. After a full month, the app suggests better ones.'] },
  { id: 'month', icon: 'repeat', hue: 'teal', title: 'What to do each month', body: [
    ['list', '**During the month:** add expenses as they happen. Look at Home now and then to see what’s left.',
      '**When you get a warning:** spend less in that category, or raise its limit and lower another one. The app never moves money between categories for you.',
      '**At the end of the month:** open **Net worth** and tap **Update balances**. Then look at **Charts** together.',
      '**At the start of a month:** your limits carry over by themselves. Check **Suggested limits** on Budget.']] },
  { id: 'adding', icon: 'plus', hue: 'green', title: 'Adding and changing transactions', body: [
    'Tap **Add**, enter the amount, choose a category and save.',
    ['list', '**The note:** start typing and you see earlier notes that fit. Tap one to fill in its category, and the last amount if you didn’t enter one.',
      '**Several receipts at once:** use the + button, like 25.36+43+29.99. The app adds them up.',
      '**One receipt, several categories:** tap **Split over categories**. Leave one amount empty and it gets the rest.',
      '**A refund:** start with the − button. It’s taken off what you spent in that category.',
      '**Another day:** change the date. You can also add things to earlier months.',
      '**A mistake:** tap the transaction to change or delete it. After deleting, you can tap **Undo** for a few seconds.',
      '**Looking for something:** on Home, tap **See all** and search by category, note, name or amount. It starts with the newest months; tap the button below the results to look further back.']] },
  { id: 'kinds', icon: 'transfer', hue: 'blue', title: 'Expense, income or transfer?', body: [
    ['list', '**Expense:** money that’s gone, like groceries, rent or a gift. It counts toward a limit.',
      '**Income:** money you receive, like salary or a tax refund.',
      '**Transfer:** money you move to your own savings, investments or an account in another country. It’s still yours, so it doesn’t count as spending.'],
    'Sending money abroad to someone else is an **expense**. Sending it to your own account is a **transfer**.',
    'Paying off your credit card is a **transfer** too, if you already added the purchases one by one. Otherwise you’d count them twice.'] },
  { id: 'upcoming', icon: 'calendar', hue: 'blue', title: 'Upcoming bills', body: [
    'Under **Coming up** on Home you see the bills and income until the end of the month, and at least the next 14 days.',
    ['list', 'It shows everything with **Repeat**, and transactions you added with a later date.',
      'On the day itself, a repeat is added to your transactions. Until then it isn’t counted as spent.',
      'A transaction you add yourself with a later date counts straight away.',
      'A repeat can be every week, every 2 weeks, every month or every year.', 'Tap a bill to change its amount or day, or to stop it. You can also do that in **Settings**.'],
    'The app doesn’t pay anything. It only helps you remember.'] },
  { id: 'goals', icon: 'savings', hue: 'pink', title: 'Savings goals', body: [
    'For a trip, a yearly bill or an emergency fund. You find them on **Budget**, under **Savings goals**.',
    ['steps', 'Enter what you’re saving for, how much you need and by when.', 'The app shows what to set aside each month to make it in time. If you skip a month, the next ones go up.',
      'Tap the goal and then **Add money** when you set something aside. Tick **Repeat** to do it by itself.', 'When you buy what you saved for, add it as a normal expense and tap **Take money out** of the goal.'],
    'Adding money to a goal is a **transfer**, so it doesn’t count as spending. The app only keeps track: move the real money at your bank.',
    'The purchase itself does count as spending in that month. Give its category a higher limit for that month.'] },
  { id: 'limits', icon: 'budget', hue: 'violet', title: 'How limits work', body: [
    'A limit is the most you want to spend in a category in one month.',
    ['list', 'A limit counts from the month you’re looking at, and for every month after it until you change it.',
      'If you change a limit in a past month, only that month changes.',
      'What’s left over at the end of a month isn’t added to the next month. It shows up as money saved.',
      'Categories without a limit still count as spending, and are taken off what’s left to spend.'],
    '**Everyday** categories are the ones you can influence from day to day. Mark rent, internet and other set amounts as a **Fixed bill**. They’re listed apart.'] },
  { id: 'warnings', icon: 'warn', hue: 'orange', title: 'Warnings', body: [
    ['list', '**Yellow:** you’ve used 80% or more of a limit.', '**Red:** you’re over the limit.', '**Fixed bills** only warn when they’re over.'],
    'You see warnings on Home and right after you save an expense. To get them on your phone too, turn on **Notifications**.'] },
  { id: 'notifications', icon: 'bell', hue: 'amber', title: 'Notifications', body: [
    'Open **Settings**, then **Notification settings**. Choose what you want to hear about and tap **Turn on notifications**.',
    ['list', '**On iPhone** this only works when you open Budget from your home screen.', 'Every phone has its own choices, so you can both choose differently.',
      'You get a warning once for each limit, not every time you add something. The phone that added the expense doesn’t get one, because you already see it there.',
      'Nothing arrives? Tap **Send a test**, and check that notifications are allowed in the settings of your phone.']] },
  { id: 'suggestions', icon: 'idea', hue: 'green', title: 'Suggested limits', body: [
    'After your first complete month, Budget shows limits that fit what you really spend. It looks at up to 3 complete months and ignores a single expensive one.',
    'A suggestion is only what you usually spend, not what you should spend. Nothing changes until you tap **Use**.'] },
  { id: 'home', icon: 'home', hue: 'teal', title: 'Understanding Home', body: [
    ['list', '**Left to spend:** all your limits together, minus everything you spent.',
      '**A day for everyday spending:** what’s left in your everyday categories, divided by the days to go. Money set aside for bills isn’t included.',
      '**Saved so far:** the income you received minus what you spent. Early in the month it’s high, because most spending is still to come.',
      '**Spending day by day:** the orange line is this month, the grey line is last month. If orange is lower, you’re spending less than last month.']] },
  { id: 'charts', icon: 'charts', hue: 'orange', title: 'Reading the charts', body: [
    ['list', '**Budget and actual spending:** every bar that passes the line is over its limit.',
      '**Where the money goes:** your categories, largest first.',
      '**Income and spending:** when the green bar is taller than the orange one, you saved money that month.',
      '**Net worth over time:** a rising line means you own more or owe less.'],
    'Tap **Year** at the top for a whole year: totals, averages and every category month by month. The average leaves out the current month, because it isn’t finished.',
    'Touch a chart to see exact amounts, or tap **Show as table**. To look at another month, use the arrows at the top, or tap the name of the month to jump to any month or year.'] },
  { id: 'worth', icon: 'worth', hue: 'blue', title: 'Net worth', body: [
    'Net worth is everything you own minus everything you owe.',
    ['list', 'Balances don’t change by themselves, not even when you add a transaction. Tap **Update balances** once a month.',
      'Accounts in rupees or another currency need an exchange rate. Look it up and enter it when you update your balances.',
      'Adding an account you’ve had for a while? Use **Update balances** with an earlier date too, so the line doesn’t suddenly jump.',
      'Closed an account or sold something? Set its balance to 0. Deleting it also removes it from earlier months.']] },
  { id: 'sharing', icon: 'people', hue: 'pink', title: 'Using it with two people', body: [
    'You both see and change the same budget. Under each transaction you see who added it.',
    ['list', 'Open **Settings**, then **Share invite link**, and send it to the other person. They open it and type their name.',
      'A link works for 30 minutes. If it has expired, just send a new one.',
      'Instead of a link, you can also give them the **budget code**. It stays the same until you change it.',
      'You can use a link or the code for another phone or computer of your own too. Choose your name from the list.',
      'Changes show up on the other phone within about 20 seconds while someone is using the app there, and a bit later when it’s just left open.',
      'Anyone with the code or a working link can open your budget, so only share them with each other.']] },
  { id: 'phone', icon: 'phone', hue: 'violet', title: 'Put it on your home screen', body: [
    ['list', '**iPhone:** open the address in Safari, tap the Share button and choose **Add to Home Screen**. The first time, it asks for the code, even if you joined with a link. You find it in Safari, in the app’s **Settings**.',
      '**Android:** open the address in Chrome, tap the menu ⋮ and choose **Install app** or **Add to Home screen**.']] },
  { id: 'ai', icon: 'spark', hue: 'violet', title: 'AI help', body: [
    'Turn on what you want in **Settings**, under **AI help**.',
    ['list', '**In your own words:** write “45.20 at Costco yesterday, 4.50 coffee”, or say it with the microphone on your keyboard.', '**Read a receipt:** take a photo. The total, the shop and the date are filled in.', '**Ask a question:** on Charts. “What did we spend on the car this year?” Under the answer you see how the question was understood.', '**The month in short:** on Charts, under Month. The facts are always there; **Write it out** makes a few sentences of them.', 'Check everything before you save it. AI can misread things.'],
    'It needs a connection, and what you write, ask or photograph is sent to Google. The app does all the sums itself.'] },
  { id: 'lock', icon: 'key', hue: 'slate', title: 'App lock', body: [
    'Open **Settings**, then **Set a PIN** under **App lock**. From then on this device asks for it when you open Budget. If your phone has a fingerprint reader or face recognition, you can use that too.',
    ['list', 'Choose how soon it asks again: every time, or after some minutes.', 'Every device has its own PIN.', 'Forgot it? Tap **Forgot your PIN?** to sign out on this device, and join again with a link or the code.',
      'It’s for people who pick up your unlocked phone. Keep using the lock of the phone itself too.']] },
  { id: 'offline', icon: 'offline', hue: 'slate', title: 'Without internet', body: [
    'You can look at your budget and add transactions without a connection. They show **Waiting** until they’re sent. That happens when you’re online again with the app open.',
    'Totals and charts work for all months. The separate transactions of an older month are only there if you looked at that month before.',
    'Changing limits, categories and accounts needs a connection.'] },
  { id: 'lost', icon: 'key', hue: 'red', title: 'Lost phone or forgotten code', body: [
    ['list', '**Lost phone:** on another device, open **Settings**, then **Show budget code**, and choose **Make a new code**. The old code and open links stop working, and all other devices are signed out.',
      '**Forgotten code:** you find it in Settings on any device that’s signed in, or you can send yourself a link from there. If there isn’t one, run **npm run code** on the computer the app was set up with.',
      '**Signing out** removes the budget from that device only. Your data stays online.']] },
];
