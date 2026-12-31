# Rimjhim Cafe

The cafe's books (sales, purchases, expenses, staff, stock, cash counter, reports) as a web app on Cloudflare.

All data is stored on the cafe's own Cloudflare server (a D1 database), not in the phone's browser. That removes the old ~5 MB limit ("storage full / entry NOT saved"), keeps bill and asset photos on the server, and lets both partners' phones share the same books. Each phone also keeps an offline copy, so entries made without internet upload when the phone reconnects.

## What's here

| Path | What it is |
|---|---|
| `public/index.html` | The app |
| `public/vendor/` | Chart.js and jsPDF, served from the app's own server |
| `public/sw.js`, `manifest.webmanifest`, icons | Offline start and "Add to Home screen" |
| `src/worker.js` | Backend: PIN sign-in, data storage, photos, AI note reading |
| `scripts/ensure-d1.mjs` | Creates the D1 database on first deploy |
| `.github/workflows/deploy.yml` | Deploys on every push to `main` |

## Deploy (one time, about 10 minutes)

You need a free Cloudflare account. No card is needed: D1 and Workers are on the free plan.


**Lists of items in one note** ("Purchased 1 bottle Orange Mojito Rs 250, 1 jar Mix achaar Rs 180, … from Rihan Shop by
Dashrath bhaiya, his own money, on 11 September 2026") are read on the phone first: each item with its own price, the
shop, who bought it, who paid and the date. An item written without a price ("1 bottle Chocolate Syrup") is not
dropped: it gets its own note — "1 bottle Chocolate Syrup Rs ? from Rihan Shop on 11 Sept 2026 …" — to fill in the
price and process again (a price the app already remembers for that item is used automatically).

### Option A: from GitHub (recommended)

1. In Cloudflare, go to **My Profile → API Tokens → Create Token** and use the **Edit Cloudflare Workers** template. Add **Account → D1 → Edit** to the permissions. Copy the token.
2. Copy your **Account ID**. It's shown on the right side of the Workers & Pages overview page.
3. In this GitHub repo, go to **Settings → Secrets and variables → Actions** and add these secrets:
   - `CLOUDFLARE_API_TOKEN`: the token from step 1
   - `CLOUDFLARE_ACCOUNT_ID`: the ID from step 2
   - `APP_PIN`: the PIN both partners will type to open the app. Use 6 or more digits.
   - `ANTHROPIC_API_KEY` (optional): uses Claude to read notes in the Master tab. Without it, notes are read by Cloudflare Workers AI, which is free within Cloudflare's daily allowance. If that is unavailable too, the phone's own simpler reader is used.
4. Merge to `main`, or run the **Deploy to Cloudflare** workflow from the Actions tab.
5. The app is served at `https://rimjhim-cafe.<your-subdomain>.workers.dev`.

### Option B: from a computer

```bash
npm install
npx wrangler login
npm run deploy                       # creates the database the first time, then deploys
npx wrangler secret put APP_PIN      # choose the PIN
npx wrangler secret put ANTHROPIC_API_KEY   # optional
```

## First use

1. Open the app's address in **Chrome** on each phone and sign in (owner: leave Login ID blank and enter the PIN). Then use Chrome menu → **Add to Home screen**.
2. Move the existing records over: in the **old** app file, tap **Backup & restore → Download backup** (or **Copy backup text**). In the new app, tap **Backup & restore → Restore from backup file** (or **Restore from copied text**). Do this once, on one phone. Everything uploads, photos included, and the other phone gets it automatically.

To change the PIN, run `npx wrangler secret put APP_PIN` again (or update the GitHub secret and re-run the workflow). Every phone is signed out and has to enter the new PIN.

## Running locally

```bash
npm install
echo "APP_PIN=1234" > .dev.vars
npm run dev     # http://localhost:8787
```

## Logins

- **Owner:** leave **Login ID** blank (or type `owner`) and enter the APP_PIN. The owner can open every store and manage logins.
- **Store logins:** Outlets (tap the outlet name) → **Store logins** → **+ Add login** for a store: a Login ID, the person's name and a password (6+ characters). A store login opens only its own store. The server refuses its requests for any other store's data, the outlet list and login management, and it can change its own password (tap the store name). Passwords are stored hashed (PBKDF2), never in plain text.
- Changing a login's password or store, or deleting it, signs that login out on every phone. Signing out removes every store's offline copy from the phone, and a store login signing in on a phone removes other stores' offline copies.
- Wrong attempts are limited to 10 per 15 minutes per connection. A successful sign-in does not reset the count (wrong attempts simply expire after 15 minutes).
- Sign-ins are signed with a long random server secret together with the PIN, so a sign-in cookie can't be used to work out the PIN. The secret is made automatically and kept in the database; to set your own, add a `SESSION_SECRET` secret (`npx wrangler secret put SESSION_SECRET`). Changing the PIN or the secret signs every phone out. (The first deploy with this change signs every phone out once.)
- Deleting a login (or a customer's app access) and creating it again never revives the old phones' sign-ins.
- **Staff see their own simple app.** Chef / kitchen and Billing / counter logins open on a **Home** screen: their name, today's shift and attendance, big buttons for only their own jobs (counter: New bill, Live orders, Today's bills, Count the cash, Customers; kitchen: Orders to cook, Need to buy, Goods arrived, Wasted, Count stock, Daily checks, Menu), their tasks for today and who is on shift. Their bottom bar shows Home · their work screens · Notes · Staff · More. Owners, partners and managers keep the full admin app (Dashboard, Calendar, Records…). A login is matched to its staff member by name, so give the login the same name as in Staff → Team. Staff can tick a task done (from Home or Staff → Tasks) and undo their own tick; only managers and above add, change or delete tasks — the server enforces this.
- **Each phone signs in once a day** and stays signed in until **4 AM** (India time); switching apps, the phone sleeping or reopening the app don't ask again. The server enforces the 4 AM expiry, so a copied sign-in stops working too. Owner: Outlets → **Sign out all phones now** ends every session at once (e.g. a lost phone or someone leaving). After the day's sign-in has expired, the app asks before showing anything; without internet only the login last used on that phone can open it (a scrambled check of its password is kept on the phone, never the password).

## Outlets

Tap the outlet name at the top of the app to switch outlets, add a new one, or rename the current one. Each outlet keeps its own books: sales, purchases, expenses, stock, staff, cash and reports. The outlet list is shared, so both phones see the same outlets. The switcher also shows each outlet's figures for the current month, and a total across all outlets.

## Monthly bills

Records → **Bills** shows one month's rent, electricity, other monthly costs and each person's salary: the amount for that month, every payment made for it (tap one to edit it, 📅 to see that day on the calendar), and what is still to pay.
- **Edit amount** changes a bill for that month only (e.g. this month's electricity bill) or from that month onward (e.g. a new rent).
- **Edit salary** changes a salary for that month only or from that month onward (a raise), plus the joining and leaving dates. Earlier months keep their old salary. A salary changed in the staff profile applies from the current month.
- Rent, bills and salaries count in the month they are for, on every screen that shows profit (Dashboard, reports, outlet totals). August salary paid on 3 September counts as an August expense. Cash in the counter and bank still go by the day the money actually left.
- The Calendar and the Bills tab always show the same month. Under the calendar is a summary of that month's bills; purple dots mark days a bill or salary was paid. The Dashboard's fixed cost card has a button to open that month's bills.

## Bank balance

The bank balance in the Cash tab and on the Dashboard is the balance last noted in Cash → Opening balances, plus everything since that date:
- **In:** UPI and card sales, udhaar paid back by UPI/card/bank, partner investments not made in cash, handover cash deposited.
- **Out:** bills and purchases the cafe paid by UPI, card or bank (not udhaar purchases, a partner's own money, or handover cash), partner withdrawals not taken in cash, and partners repaid by UPI/bank.

When the cafe repays a partner (Expenses → Money owed to partners → Settle, or "Repay all"), pick how: UPI/bank (comes off the bank balance), cash from the counter (comes off that day's counter cash), cash another partner holds from handovers (comes off their Handover balance), or count it as their investment.

**+ Interest received** and **+ Bank charge** on the Cash tab's bank card record those too. Interest adds to the bank balance and counts as other income in profit (Dashboard, PDF report, outlet totals) on the day it was credited; a bank charge is saved as a "Bank charges" expense paid from the cafe account, so it lowers the bank balance and counts as a cost. Tap either in the list to edit it.

Compare the balance with the bank app now and then; if it still differs (a missed entry), note the real balance and the count starts again from that date.

### Daily bank balance

Like the counter count: on any calendar day, **Bank balance** shows what should be in the bank at the end of the day (from the last check plus that day's UPI / card sales, bank payments, deposits and other bank entries). Tap **Record bank balance** and type the balance from the bank app; the app shows whether it tallies or how much more / less there is. Each check becomes the starting point for the following days (like a counter count), and differences show as "found higher / lower at balance checks" in the Bank tab, the bank statement PDF and the cash review. Checked days get a blue dot on the calendar. Also from Records → Bank (**Record today's bank balance**) and the Cash tab.

### Bank tab

Records → **Bank** reviews the cafe bank / UPI account month by month, like the Handover tab:
- Balance at the start of the month, money in and out by type, and the balance at the end (worked forwards or backwards from the balance last noted).
- Where the account money was spent, by category.
- Every entry, newest first, with the running balance; tap one to open it (UPI sales open that day on the calendar).
- **Cash withdrawn** (into the counter, or kept by a partner, which shows in their Handover balance), **Adjustment** (add or take off, with a note, to match the bank statement; doesn't change profit), **+ Interest**, **+ Bank charge**.
- **Mark month as reviewed** once it matches the statement.
- **Download statement PDF**: an A4 statement for the month with the summary, every entry with money in / out and running balance, and spending by category. On a phone it opens the share sheet (WhatsApp, Drive, email).

## Partner money

Partner money is kept apart from the cafe's own sales and profit. Each entry (Records → Invest, or + Add money on the Partners tab) is one of:
- **Capital investment**, by category: Shop purchase, Shop renovation / interiors, Equipment / furniture, Rent / security deposit, Other capital.
- **Loan to the cafe (working capital)**: repaid by the cafe from profit over time.
- **Loan repaid by the cafe**: can't be more than what is outstanding.
- **Withdrawal**: profit share or personal use.

Each entry also says **where the money went**: *paid directly* to a seller, contractor or vendor (doesn't touch cafe cash or bank; the default for capital), into the cafe bank, into the counter, or kept by a person (handover cash). Withdrawals and loan repayments say where they were paid from. Older entries: "Working capital" became a loan; other capital entries count as paid directly; edit any that went through the cafe's bank or counter.

**Records → Partners** shows, per partner: capital by category and share, the working capital loan (lent, repaid, outstanding) with a **Repay loan** button, and withdrawals. At the top: total capital, loans outstanding, cafe profit so far, and profit still available to repay loans. A bill a partner paid from their own money can be settled as "count it as their loan to the cafe" (repaid later from profit) or **"count it as their investment (capital)"** with a capital category (adds to their share; never repaid as a loan).

**Download partner money statement PDF** (top of the Partners tab) gives every partner's capital, share, loan lent / repaid / owed and withdrawals, the cafe's profit position, then for each partner their capital by category, a loan ledger with the amount owed after each entry, and every entry with where the money went. **Statement PDF** on a partner's card does the same for one partner, with signature lines.

The monthly cash review shows partner money in its own section, separate from what the cafe earned and spent.

## Loans

Records → **Loans** (also from each calendar day) shows every loan in one place, month by month:
- **Loans the cafe owes:** working capital loans from partners (recorded on the Partners tab) and loans from anyone else - bank / NBFC, relative or friend, supplier, other - with borrowed, repaid and balance at month end, interest and repay-by date if given, and a **Repay** button for each.
- **Loans given by the cafe** (staff, suppliers, others), with received back and what is still to collect.
- **Loan entries** day by day (tap a day to open it on the calendar, tap an entry to edit), and staff **salary advances** for reference (they come off salary).
- **+ Loan taken / + Repay a loan / + Loan given / + Repayment received.** Each entry says where the money went or came from: the cafe bank, the counter (cash loans), cash a person holds, or - for a loan taken - paid directly by the lender (e.g. to a supplier). Bank, counter and handover balances follow it; repaying more than is owed is refused.
- **Download loan statement PDF** for the month.

The calendar shows a **Loans** card for each day and a brown dot on days with loan entries; the Loans tab and the calendar stay on the same month. Loans never count as cafe income or expense: the cash review shows them under "Partner money & loans", and the Dashboard shows loans owed and to collect.

## Undoing a settlement

Settled something by mistake (a wrong tap, or worked out wrongly)? **Review settlements** (Expenses → Money owed to partners → Review / undo settled items, Records → Partners, or Staff → Salary → Review settlements) lists every settled partner bill and staff salary month.
- **Partner bills:** **Undo** puts the item back to owed and reverses its effect (bank, counter or handover cash goes back up; a loan created by "count it as their loan" is removed). **Undo & settle again** opens the repay screen straight away. For bills counted as a loan or an investment, **Change to their investment (capital)** / **Change to their loan to the cafe** switches it in place (the partner's loan and capital update; nothing else changes). **Records → Loans** checks that every bill "counted as their loan / investment" has its loan entry: any that don't (older settlements, or a loan entry deleted by hand) are listed in a **Bills counted as a partner's loan** card with **Add the missing loan entries** (it never adds one twice); loans dated in a different month from their bill (a loan is dated the day the partner paid, e.g. a salary for August paid on 1 Sept) are noted. Deleting a loan entry that came from settling a bill puts that bill back to "owed". In Purchases, a bill paid from a partner's own money says **"cafe still owes …"** in red only until it is settled; after that it says how: "repaid to … by UPI / bank / in cash / from handover cash", "now …'s loan to the cafe" or "counted as …'s investment". **Money owed to partners** and **Review settlements** list the period chosen in Records (e.g. Aug 2026) and say how many are in other months; **Show all months** lists everything.
- **Staff salary:** **Undo settlement** (also on the Salary card) removes the settlement - round off, the unused-leave choice and its goodwill - with an option to also delete the payment recorded at settlement (untick if it really was paid).

## Monthly cash review

Records → **Cash review** (also from the Cash tab) shows all the cafe's money for a month:
- **Where it is:** counter, cash with each person (handovers), and the bank / UPI account, at the start and end of the month (or now, for the current month), with the total.
- **What changed it:** cash sales, UPI / card sales, udhaar collected, partner investments, bank interest, purchases paid, bills & expenses paid, partner withdrawals, partners repaid, counter short / over at counts, and bank adjustments. These always add up to the change in the total.
- Money moved between places (handovers, deposits, cash withdrawn from the bank) is listed separately, since it doesn't change the total.
- Counter counts that didn't tally, with the incharge; tap one to open that day.
- What is owed to partners for bills they paid themselves (not in the totals, as no cafe money has moved yet).
- **Download cash review PDF** for the month.

## Cash handover

Records → **Handover** follows the counter cash handed to each partner (or staff member) at the daily count, month by month:
- **Received:** handovers from the counter, cash taken from the counter, cash received from another person.
- **Where it went:** bills and purchases paid from it (choose "*name* - from cafe cash they hold" as **Paid by**), deposits in the cafe bank, cash put back in the counter, cash given to someone else, and cash kept as a partner withdrawal (also shown on the Partners tab).
- **Still with them:** carried forward to the next month. A warning appears if more was used than was handed over.

**Download handover statement PDF** creates the month's statement for everyone (a table of who holds what, then each person's summary and entries with a running balance); **Statement PDF** on a person's card does the same for just them, with signature lines.

Cash put back in, or taken out of, the counter changes that day's expected counter cash. Tap any line to edit it.

## Staff salary

Staff → **Salary** shows each person's salary for a month:
- **What they're owed:** salary on a 30-day basis (daily rate = monthly salary ÷ 30; a full month is always the full salary; a part month is days worked × daily rate), days employed, leave taken against the paid leave allowance (2 days for each full month worked, none in a joining or leaving month), deductions for extra leave, and allowances.
- **Unused leave:** paid leave days not taken are owed as extra pay.
- **Payments:** what's been paid and on which dates, compared with the due date (the 7th of the next month by default).

**Salary advance** (in the staff profile or on the Salary card) records money given early against a month's salary, reducing that month's balance.

**Final settlement** closes a month. You can round off the total: to the nearest ₹1, down to the rupee, to the nearest ₹10, down to ₹10, or an amount you type (within ₹100), e.g. ₹13,332.40 settled as ₹13,330. The round off shows on the Salary card and the salary slip, and Bills and the Dashboard use the rounded amount. If the person chooses not to take the extra pay for unused leave, it's recorded as goodwill, which you can give back later with **Give bonus**. **Salary slip** shows the month's slip, which you can download as a PDF or send on WhatsApp.

## Records: big icon view
Records → **▦ Big icons** (under the title) turns the scrolling tab strip (Sales, Purch., Orders…) into a grid of
large icon tiles, four per row, with full names. **☰ Small tabs** switches back. The choice is remembered on each
phone; tabs a login's role can't use stay hidden in both views.
The same switch is on the Dashboard: the date buttons (☀️ Today, 🌙 Yesterday, 🗓️ This month (1st to today),
⏮️ Last month (the whole month), calendar tiles for 7 / 15 / 30 / 90 days, 📆 Custom) and **📄 Reports** become big tiles too. One setting covers both screens.

## How saving works

- Each list (sales, purchases, …) is saved to the server a moment after every change. The top bar shows **Saved to cloud hh:mm**, **Saving…**, or **Offline — N changes will upload**.
- If both phones change the same list at the same time, the changes are merged record by record. Additions, edits and deletions from both phones are all kept.
- Changes from the other phone appear within a few seconds, or straight away when the app is reopened.
- **↻ Refresh** in the top bar pulls the latest data from the server and recalculates every screen. Screens also recalculate after every saved change, when the Dashboard is opened, and when the date changes.
- **Backup & restore → Download backup** still produces a full JSON backup for safekeeping.

### How the cafe got by (monthly funding)
Reports → **Profit & loss + how the cafe got by (PDF)**, or tick *How the cafe got by, month by month* in the report list.
**Period** (Reports sheet): **Year → Month → Week**. Year chips (from the first record to now), month chips (Whole year,
Jan … Dec; 📅 marks the Calendar's month), then week chips (Whole month, Week 1 … 5 — Monday to Sunday, cut to the
month, with their dates). It opens on the month the Calendar shows, and choosing a month moves the Calendar and
Records to that month too. Quick choices stay: Today, Yesterday, 7 days, All time, Custom (from / to).

The report starts with **Profit & loss**, always in one order: 1. Sales, 2. − Purchases, 3. − Expenses (4. −
salaries earned, not paid yet), **= PROFIT** (green) or **= LOSS** (red). Then:
- **Who paid the purchases and expenses**: cafe counter cash, cafe account (UPI / card / bank), each partner's own
  money (with how much is still owed, now their loan, their investment, or repaid), handover cash, vendor udhaar.
- **How the loss was covered** / **Where the profit went**: the profit or loss, loans per lender, partner bills,
  udhaar…, ending "Cafe cash & bank went UP / DOWN by" (a change, not a balance), and **Actual balances** (bank
  account and counter cash on the first and last day).
- **Every entry**: sales one line per day, then one line per purchase **bill** and per expense, each with **Paid by**;
  items left out of the profit / loss are listed last under "LEFT OUT".
- **Loans: owed at the start and end** per lender.
- **✍️ Choose what counts** (Reports sheet): tick / untick each expense, each one-time setup bill (left out unless
  ticked), any other purchase bill and the salaries not paid yet, with the profit / loss updating as you tick. Your
  choices are kept on this phone; **Back to automatic** clears them for the period.
Partner capital and loans are never in the profit. The **Partner investment report** shows capital put in (all time,
with shares) and a **Working capital loans from partners** table for the period, and no longer prints the all-time cafe
profit next to partner money. The detailed section
explains every month in words, lists each loan (by lender), partner capital, own-pocket bills, repayments, withdrawals,
customer udhaar and unpaid vendor bills, notes capital paid straight to a seller, and ends with the loans still open.

### One date for the whole app (day / month / year)
The calendar's selected day and month are shared by the whole app. Records → Sales, Purchases, Invest and Expenses
have a **Day / Month / Year** switch with ‹ › arrows: day and month views group entries by day with day totals
(tap a day to open it), the year view lists one row per month (tap to open that month). Each view starts with
totals for the period (payment modes, paid-how, by partner, by category). Bills, Handover, Bank, Cash review,
Loans and the Cash tab's counter log all show the same month — moving any of them (or the calendar) moves all of
them. Under the calendar, **Month at a glance** shows sales, purchases, expenses, profit and partner money, and
opens the matching Records view.
The **Cash** tab follows the same Day / Month / Year switch: Day shows that day's counter working (opening, cash
sales, paid from till, should-be, counted, difference, handover) with a button to record or update that day's count;
Month shows cash sales, paid from the till, short / extra, handovers by person and the counter log; Year shows one
row per month. The **Partners** tab shows what each partner put in or took out in the period (capital, loans,
repayments, withdrawals, own-pocket bills and paybacks) and every balance "as at" the end of the period.

### Staff: roster, flexible allowances, salary and payslips
- **Shifts:** two by default (Morning 8am–4pm, Evening 4pm–12am). Rename them, change timings or add/remove shifts
  under Staff → Roster → *Edit shifts* (renaming updates the roster and usual shifts).
- **Roster week grid:** staff × days; tap a box to cycle Morning → Evening → both → off. *Fill empty days with usual
  shifts*, *Copy last week*, *Clear this week*, and a cover row per shift (red when nobody is on). *One day* view too.
  A usual shift can be a shift, *Both shifts* or *Flexible*.
- **Allowances that change:** house rent (per month), food and travel (per month or **per day worked**). Change them
  for one month only or from a month onward (Staff → Salary → *Edit month*, or the staff form for "from this month").
- **One-off lines per month:** overtime, festival bonus (add) or damage, fine, canteen (deduct).
- **Unused paid leave is never paid or turned into goodwill automatically.** Each month choose *Pay extra*, *Don't pay*
  or *Goodwill*; final settlement asks if no choice was made. Salary rules can switch this to always / never pay.
- **Salary card:** earnings and deductions listed separately, total, payments, balance.
- **Payslip:** A4 PDF with employee details, earnings vs deductions, gross, total deductions, net pay in words,
  payments, balance and signature lines; the same layout on screen and as WhatsApp text.

### Posts (jobs) and who works which post, day & shift
**Staff → Team → a person → Edit:** a **main post** (shown on payslips) and **Also does** chips — one person can
hold several posts. The list is grouped:
- Kitchen: Head Chef, Chef / Cook, Helper Chef, Tandoor Chef, Chinese Chef, South Indian Chef, Sweets / Halwai,
  Barista / Tea Maker, Dishwasher
- Service: Waiter, Captain / Supervisor, Counter Billing, Cashier, Host / Reception, Delivery Boy
- Cleaning & safety: Sweeper & Cleaner, Housekeeping, Security Guard
- Management & office: CEO, Owner / Director, Restaurant Manager, Operations Manager, Purchase Manager, Store Keeper,
  HR, Accountant, Sales, Marketing
- **+ Your own posts** for anything else (`settings.customPosts`). Older role names (Cook, Helper…) keep working.

**Roster → One day:** assigning someone with several posts asks which post(s) they work in that shift — **more than
one post in the same shift is allowed** (e.g. Waiter + Counter Billing in the morning); each name shows its posts
(tap to change) and each shift shows how many are on each post (🍽️ Waiter 2 · 🔥 Tandoor Chef 1).
**Week** boxes show a small post icon when someone works a post other than their main one that day; changing shifts
keeps the chosen post. Roster entries keep the posts as `posts` (and the first as `post`); staff phones see posts (`roles`) but never pay.

### Bills: fixed vs variable
Every bill is either **Fixed** (same every month until changed — rent by default) or **Variable** (different every
month — electricity, wifi, mobile and new bills by default). Variable bills are never copied between months: a month
has an amount only once you **Enter bill** (amount, optional due date and a note such as units or bill number) or
record a payment. Until then the month shows *not entered*, with up to three earlier months for reference only —
they are not counted in "Still to pay". Fixed bills change from a month onward (or for one month only) and can have
a due day; unpaid bills past their due date are marked **overdue**. *Manage bills* sets each bill's kind and due day,
fixed amounts, and adds or removes bills. **Bill history** shows every bill for the last six months side by side.

### Staff meals (cost of feeding staff)
Staff → Meals. Set up once: **meal types** list what goes into each meal — quantities per person (2 eggs, 0.08 kg
rice) or for the whole cooking (1.5 kg chicken) — with rates taken from your last purchase of that item unless typed;
**oil, masala, gas** is an amount per plate; the **weekly menu** says what is cooked each day (2 meals by default,
1–3 possible). "Start with a typical menu" adds sabzi with rice / roti, aloo paratha, chicken, chicken biryani with
raita and egg days, to edit. The number eating comes from attendance (employed, not absent / on leave); any day can be
changed (another meal, a guest). The tab shows each day's cost, the month's cost, plates and cost per plate, by meal
and by person, and warns about items without a rate. The cost is part of purchases already, so it is not charged
again; it also appears in each person's "what they cost" and the dashboard's fixed cost card.
Staff meals can also be added from **Master → Quick add**, one per line: "staff dinner chicken biryani 6 people",
"staff lunch aloo paratha yesterday", "staff ate egg curry on 4 Nov", "no staff meal today". The note picks the
closest meal type, lunch / dinner (dinner if not said, the whole day for "no meal" or "both"), the date and the head
count (from attendance if not said). Undoing or editing the note puts the day back as it was.

### Master quick add: memory and more kinds of entries
- **Memory from your records:** every item you have bought (name, unit, category, last rate, usual vendor and
  quantity), vendors and how you usually pay them, udhaar customers, staff, loan parties, bills and meal types are
  given to the AI and used by the on-phone reader. A purchase without a price uses the last rate; without a vendor,
  the usual vendor and payment habit (e.g. Sharma Dairy on udhaar).
- **Hindi / Hinglish words:** doodh, cheeni, anda, pyaz, tamatar, chawal, dahi, murga, sabzi… are understood.
- **Learns from you:** renaming an item or vendor in a purchase the app filed teaches it that word. *What the app
  remembers* (link under Quick add) shows what it knows and lets you teach or forget words ("amul gold" → Milk).
- **One-tap chips:** your most-bought items with your usual quantity and vendor, sales, attendance and staff meal.
- **New kinds of lines:** attendance ("Ravi absent today", "Sita and Ravi half day yesterday"), salary advance
  ("Sita advance 2000 upi"), udhaar paid back ("Amit paid udhaar 500"), loans ("loan from Uncle 50000", "repaid
  loan to Uncle 5000", "gave loan to Ramesh 1000", a partner's loan goes to partner money), and bill amounts
  arriving ("electricity bill 4100 412 units due 15 Nov"). All can be undone or edited like other notes.
- Fixed: in the purchase bill form the first tap on Save after editing a field was lost; it now saves at once.

### Logins, roles and data security (Step 1)
Every person can have their own login with a **role** (Outlets → Logins & roles; owner only):

| Role | Sees and changes |
|---|---|
| Owner (PIN) | Everything, every store, logins, backups |
| Partner | **Sees** everything for one store, **chosen stores** or **all stores** (sales, purchases, expenses, partner money, reports, activity log) but **changes nothing** — only the owner (master partner) alters data. Opening an entry shows it view-only with **✉️ Ask the owner to correct this**; Add buttons say it is view only. Own approved phones and password only |
| Area manager | The manager's rights for one store, **chosen stores** or **all stores** (switches between them); no partner money, loans, bank or salaries |
| Waiter / captain | Counter screen in **dine-in only**: picks a table, adds items, **Send to kitchen** / Add to table; Kitchen (live orders); own duty. No bills, payments, cash or udhaar ("The counter makes the bill") |
| Cook / helper | Kitchen screen (orders to cook, mark ready), menu & recipes to read, own duty |
| Store keeper | Stock & counts, purchases, purchase orders, suppliers (central store / store room); no sales or cash |
| Investor | Sees Dashboard, Calendar and Records (sales, purchases, expenses, invest, partners, loans, cash, bank) of one store, chosen stores or all stores; changes nothing; can send correction requests |
| Manager | Sales, purchases, expenses (salary payments shown without names), bills, customers, stock, menu, assets, vendors, cash count & handover, staff (no pay), roster, attendance, tasks, meals |
| Chef / kitchen | Menu & recipes, stock, purchases (adds), purchase orders, assets, vendors (view), **My duty**, team roster (view), staff meals |
| Billing / counter | **Counter** (adds sales, customers, udhaar payments; last two days only), **blind cash count** (expected amount not shown), **Stock — view only** (levels, low / out, days left, last bought; no prices), **purchase orders** (ask for stock → manager / owner approves → receive the delivery), **My duty**, team roster (view), zones / cleaning checks, notes |
| Full access | Older store logins, as before; pick a role to limit them |

**Counter and kitchen staff** (industry practice: they run the counter / kitchen, they don't manage people or money):
- **Staff → 🙋 My duty**: their own shift today and the next 7 days, duty hours, weekly off, scope of work, today's
  attendance and face check-ins, **their own tasks** (tick them off — the server saves only that, and who did it), and
  their attendance this month — **read-only** ("tell your manager" if wrong). Link a login to a person in Staff → Team
  → profile → **App login**; without it the app matches the login's name.
- **Attendance, roster and tasks of others are view-only** for them: every edit control is disabled with a "View only"
  note (the server refuses such changes anyway). No "+ Add task".
- **Purchases only through an approved order**: billing can't enter a purchase by itself. It asks for stock (Stock →
  📝 Ask for stock fills a purchase order with what is running low), the manager (within the approval limit) or owner
  approves and places it, and billing **receives** the delivery — the server accepts a purchase from billing only as
  the delivery of an order that was approved and ordered (`poappend`). Billing reads purchases without prices.
- The **Manager** runs the outlet: team, roster, attendance, tasks, purchases, expenses, stock, cash, approvals up to
  the limit; no partner money, loans, bank, salaries or backups. **Partner**: everything for their store(s) except
  managing logins. **Owner**: everything. The owner can still switch features per role (Logins → What each role can use).

How it is enforced (server, `src/worker.js`, `POLICY`): each list has a rule per role. The server only sends a
login what its rule allows (whole lists hidden, records filtered, pay fields and bank balance removed, salary
payments redacted). When a restricted login saves, the server merges: anything it can't see is kept exactly as it
is, billing can only add and correct its own entries, and pay details always come from the stored record — so a
staff phone can't read or wipe owner data even if someone tampers with the app. A role change, new password or
store change signs that login out everywhere. A phone used by a different login is cleared first, and lists a
login may not see are removed from the phone.

**🎚️ What each role can use** (Logins & roles; owner only): on/off switches per feature for Partner, Manager,
Staff: Chef and Staff: Billing (Hindi labels on each). Features: Billing / Counter, Kitchen, Menu & recipes, Stock,
Purchases, Purchase orders, Vendors, Assets & checklists, Expenses & bills, Customers & udhaar, Cash count &
handover, Staff (team / roster / attendance / tasks), Staff meals, Dashboard & reports, Calendar, Quick notes, and —
partners only — Partner money / loans / bank, Salaries, Backup & restore. The table above is the usual set
("↺ Usual set" restores it). Off hides the screens **and** the server stops sending that feature's lists
**Chosen stores** (Logins & roles → a partner, investor or area manager login → Store → *Chosen stores…*, tick
them): the login opens only those stores (e.g. an investor in two of your outlets); the store switcher and the
all-outlets figures show only those; everything else is refused by the server. Staff roles stay one store each.

(`FEATURES` / `FEATURE_DEFAULTS` in `src/worker.js`; saved in the `meta` table as `role_features`, for all stores).
A list shared by several features (e.g. the menu, used by Billing and Kitchen) is withheld only when all of them
are off, so one switch never breaks another screen. A feature switched on beyond a role's usual job uses that
job's rules (e.g. a chef given Billing bills like the counter: adds sales, last two days). Owner and older
"full access" logins are never limited. Phones pick up a change the next time the app opens.

Also: **Activity** (owner / partner) lists who changed what and how many entries were added, changed or removed;
**daily server backups** of every store at 2:30 AM, kept 14 days, downloadable from Backup & restore (owner can
also "Back up now"); the old PIN-header import route is switched off (set `ALLOW_LEGACY_PUSH = "1"` to re-enable);
bill photos open only for their own store.

### Menu, recipes & SOPs (Step 5)
Records → **Menu**. Each dish has a **photo**, a **Hindi / local name**, a **veg / egg / non-veg** mark, category,
price, portion, prep time, holding / shelf life, notes, a **recipe** (ingredients per plate, costed from your
purchase prices; a new ingredient can be added right from the dish) and an **SOP** — numbered steps, each with an
optional photo, reorderable.
- The menu is a grid of photo tiles by category with a readiness bar ("12 of 20 dishes ready" = photo, price,
  recipe and SOP set) and what each dish still needs.
- Tap a dish for its **recipe card**: ingredients scaled to any number of plates, the SOP with photos, Edit, a
  one-dish PDF and WhatsApp share.
- **Recipe & SOP book (PDF)**: cover with the dish list, then one page per dish (photo, ingredients for 1 and 10
  plates, numbered steps with step photos); all dishes or one category; costs optional (off for the kitchen copy).
- **Today's prep list**: expected plates per dish (same weekday, last 4 weeks of dishes logged; else last 14 days),
  editable, with the ingredients and "prepare in advance" items needed vs stock and shortfalls; WhatsApp share.
- **Menu analysis** (owner / partner / manager): stars, plowhorses, puzzles and dogs from the last 30 days with
  what to do about each, and a **price check** of dishes above the target food cost (default 30%, editable) with a
  suggested price. The menu warns when dishes cost more than target + 5%.
- Chefs edit dishes but don't see costs or margins; billing can only view.
- Fixed: typing in the dish form no longer redraws it (which lost the next field being typed into).
- **🖨️ Printable menu (PDF)**: a ready-to-print menu of the dishes on the menu.
  - **Layouts**: 🖼️ *with food pictures* (cards: picture, veg mark, name, Hindi name, price — 4 per row on A4, 3 on A5)
    or 📃 *classic list* (dotted price lines, 2 columns on A4). Pictures are the cafe's own dish photos (Menu → dish →
    📷). **The whole photo shows**: the picture boxes take the shape of the dish photos (square photos → square
    boxes) and a photo of another shape is fitted whole, never cut off. A dish without its own photo **borrows the
    photo of the same dish in another style** ("Onion Uttapam (Butter)" uses the "(oil)" one); only dishes with no
    such relative get an illustrated picture, and the screen lists them so photos can be added. Photos load four at a
    time with a longer wait and the small copy as backup ("Loading photos 34 / 96…"), so big menus don't lose the
    pictures on later pages; photos loaded for the preview are reused for the PDF. The footer says "Images are for
    illustration only; actual food may vary".
  - **Looks**: Royal maroon & gold, Emerald & cream, Charcoal & copper, Terracotta (with ornamental borders), Classic
    cream, Dark & gold, Clean white. **Sizes**: A4 (wall / counter) or A5 (table card).
  - **Legal note** at the end (on by default, editable, "reset to the standard note"): images are illustrative and food
    may vary; prices in ₹ inclusive of GST; FSSAI veg / non-veg symbols (egg dishes are marked non-vegetarian on the
    print, as FSSAI requires); allergens handled in the kitchen; no service charge; plus a Hindi line. Legend with
    the green / brown symbols. Edit it if, for example, prices exclude GST.
  - Title, address / timings line, phone, footer note, Hindi names, veg marks, which sections, optional UPI QR. Half /
    Full share one line or card; sections running onto the next page are labelled "(contd.)". Drawn on the phone so
    Hindi prints correctly. Preview, then Make PDF. Choices are remembered on that phone.
- **Paste a list of dishes** (add or update many at once): one dish per line as
  `Category | Name | Price | veg/egg/nonveg | Hindi name` (only Name and Price are required). A preview shows new
  dishes and price changes before importing. A dish whose name already exists gets the new price, category and mark
  but keeps its recipe, SOP and photo. Optionally hide every dish not in the list.
- **📥 Copy menu from another outlet** (owner / partner, when there is more than one outlet): replaces this outlet's
  menu with the chosen outlet's — names, Hindi names, sections, prices, veg mark, photos (copied into this outlet so
  its staff and customers can open them), SOP steps and recipes. Recipe ingredients are matched by name; missing ones
  are added to Stock with no stock. A dish with the same name keeps its id, so its sales history stays linked. This
  outlet's dishes not on the other menu are switched off (or deleted, if chosen). **↩ Undo the last copy** puts the
  previous menu back (server `POST /api/menucopy`; the previous menu is kept in `menubak_v1`).
- **Menu order** is the order of the dish list: sections in the order they first come, dishes in list order — the
  Menu, Counter, printed menu and customer page all follow it. A dish added later (dish form or pasted list), or
  moved to another section, goes at the end of **its own section** instead of after the whole menu.
  **↕ Arrange menu order** moves sections and dishes up / down and sorts a section by price (low → high) or A → Z.
- **On the menu** switch per dish: hidden dishes move to an "Off the menu" group, keep their recipe and history,
  and stop appearing in quick tally and the dish count form.
- Every way a dish goes off notes **who, when and how** (`offBy`, `offAt`, `offWhy`): unticking "On the menu" in the
  dish form, **Paste a list of dishes** with "hide the rest", or **Copy menu from another outlet** (dishes not on the
  other menu). The dish in "Off the menu" shows it ("Off since 11 Dec · by Owner · …") with **↩ Put back on the
  menu**. Dishes switched off before this show "switched off before the app noted who did it".
- A dish photo that doesn't load first tries the full photo, then shows the dish's letter and "photo not loading —
  add it again" (Menu and Counter), instead of a blank box.

### Smart stock, daily checks & asset checks (Step 3)
**Stock** (Records → Stock) now learns from what is actually used: dishes sold (counter bills and tallies) through
their recipes, cooking batches, cafe use and wastage over the last 14 days.
- Each item shows **use per day** and **days left**. An item is **running low** when it is finished, at or below its
  minimum, or won't last until a new delivery arrives (set "Days for a delivery to arrive" per item; default 1).
- **🛒 Order list**: everything running low, grouped by usual vendor, with a suggested quantity (enough for the
  delivery time plus 2 days of normal use; the number of days can be changed). Edit any quantity and send each
  vendor their list on WhatsApp.
- **🛒 Purchase analysis** for every stock item. The Stock list shows "Last bought 14 Dec · 5 litre @ ₹58/litre ·
  Sharma Dairy" (or "never bought yet") under each item. Tap the item for the last 90 days: last bought (days ago),
  last price with ▲ / ▼ % against the purchase before, last quantity and vendor, average price (by quantity),
  lowest and highest (with dates), times bought / total quantity / spend, how often it is bought, vendors by spend
  with their average price and the cheapest one, and the last 8 purchases with ▲ / ▼. Prices include GST; items used
  in g / ml are priced per kg / litre. Purchases are matched to the item by name, as for stock and food cost.
- **Vendor price comparison** (in the item's purchase analysis, last 90 days, when bought from 2+ vendors): each
  vendor with buys and quantity, average price (by quantity), last price and date, lowest price — cheapest first
  (🏆), the others with how much dearer (%) and the ₹ extra paid — and what buying all of it from the cheapest would
  have saved.
- **🍲 Batch analysis** (Stock → 🍲 Batch analysis) for everything cooked and kept: chutney, sambhar, dosa batter,
  aloo masala, gravy, pav bhaji bhaji, roti dough… — set the item's type to **Cooked / prepared**, log each **cooking
  batch**, and put the item in the recipes of the dishes that use it. Last 30 days per item: batches and amount made
  (average batch size), **cost of a batch** and per kg / litre at today's raw-material prices, used and wasted (% of
  what was made), how long a batch lasts, stock now, and a **suggested batch size** (daily use × how long a batch
  lasts or keeps). **Raw material per kg made** shows the usual amount and flags the last batch when it used ±10% or
  more (a sign of wastage or measuring). Each batch is listed with its cost and how long it lasted. Items with high
  waste or an off batch get a **check** mark. The **Log cooking batch** form now fills the raw items from the last
  batch, scaled to the quantity being made (change anything that was different).
- Purchases count for a stock item only when **every word** of the item's name is in the purchase name ("Amul Milk
  1L" is Milk); before, the first word was enough, so buying "Coconut" counted as "Coconut Chutney".
- **🧠 Set minimums from what we actually use**: one tap sets each item's minimum to its daily use × (delivery
  days + 1).
- **Use first or throw**: cooked / prepared items past their "Keeps for (days)" since the last cooking batch.
- **Dishes you may not be able to make**: dishes whose recipe is short of an item, with **Mark sold out** — the
  Counter then shows the dish greyed out as "Sold out" for the rest of the day.

**Daily checks** (Records → Assets, and **✅ Checks** on the Counter): Opening, Closing and a Weekly deep clean, each
line ticked ✔ or ✖ with a note for what's wrong (e.g. "fridge at 9°C"). Owner / manager can edit the lists, the
"done by" time after which a list shows as missed, and how often weekly lists are due. Who did each check and when
is saved. Missed-check warnings start only after the first checklist is filed, so a cafe not using them isn't nagged.

**Asset checks**: set "Check its condition every N days" on an asset (e.g. 1 for the fridge); anyone on shift taps
**Check condition now** → Working / Needs repair / Broken, with a note. The asset list shows each one's condition.

**Needs attention today** (top of the Dashboard — or the Kitchen tab for the chef — with a red number on that tab): items running low, cooked
items to use first, missed or failed checks, broken / needs-repair equipment, checks and services due. Tap a line
to go there. Chef and billing logins can file checks but can't change or delete anyone else's; they only see the
last two days of checks.

### Zones (areas of each outlet)
**Records → 🗺️ Zones** lists every area of the outlet as a big picture tile (each outlet has its own list, kept in
`settings.zones`):
- **＋ Add zones** — tick from Kitchen, Store Room, General Store Shop, Washroom, Indoor / Hall / Outdoor Seating,
  Reception, Billing Counter, Parking, Dish Wash Area, Entrance, Terrace, Office (Hindi names included); each comes
  with check points (e.g. Washroom: floor clean & dry, soap & tissue, dustbin emptied, water & flush). **＋ Your own
  zone** for anything else. Per zone: picture, Hindi name, **how often to check** (twice a day / every day / every
  week / no fixed check), **person in charge**, points to check, notes.
- Tap a zone: **✔ Check now** (✔ / ✖ per point, "All fine", a note) — any ✖ also opens a problem; **🚧 Report
  problem**; open problems with **✔ Fixed** (owner / manager); **things in this zone** (Records → Assets → an asset →
  Zone) with their last condition; recent checks with who and when.
- Tiles show ✔ checked (how long ago, by whom), ⏰ check due, 🚧 open problems, ⚠️ last check found a problem.
- **Needs attention** on the Dashboard: zones due for a check (once zone checks are in use) and open zone problems.
- Who: owner / manager add and edit zones and mark problems fixed; chef and billing staff see zones, check them and
  report problems. Checks and problems are kept in the checks list (`checks_v1`, kinds `zone` / `zoneissue`) so the
  server records who did each. A **Zones (areas)** switch is in Logins → What each role can use.

### Purchase orders with approvals (Step 4)
Records → **Orders**. The order of hands: **staff request → manager approves (up to a limit) or sends it to the
owner → owner / partner approves → sent to the vendor → goods received and checked**.
- **+ New purchase request** (chef, counter, manager, owner): vendor, needed-by date and items. Picking a known item
  fills in its usual vendor and the last price paid (kg / g and litre / ml converted). **From low stock** and the
  Stock order list make a ready request per vendor with the suggested quantities.
- **Manager** approves requests up to the **manager approval limit** (default ₹2,000, set by the owner); bigger
  ones show only **Send to owner**. Managers can also reject (with a reason) or edit.
- **Owner / partners** approve anything; their own requests are approved when saved.
- **Approved** orders: **📲 Send to vendor on WhatsApp** (a numbered purchase order, e.g. PO-0007) or **Ordered by
  phone**.
- **📦 Goods arrived**: enter what actually came and the price on the bill. Short deliveries and prices more than 5%
  above the expected price are flagged. Choose pay later (vendor udhaar), cafe cash or cafe UPI. Each item becomes a
  purchase (so stock and costs update), linked to the order. Part deliveries keep the order open for the rest, or
  tick "nothing more is coming" to close it.
- Every order keeps a **history** (who requested, approved, sent, received, when) and "Needs your action" shows what
  each person has to do; the Dashboard's Needs attention card and the Records badge include orders.
- **Enforced on the server**: the server stamps who approved; a manager can't approve above the limit or change the
  limit; chef / counter logins can only create requests, edit or cancel their own pending ones, and receive goods for
  ordered items — they can't approve, reject or delete.

**Approval rules** (Orders → "Change", owner / partner): manager limit, and whether **orders you create wait for a
separate ✔ Approve** (default) or are approved as soon as you save. **✏️ Edit** works on waiting and approved orders
(until sent to the vendor); changing items, quantities, rates or the vendor of an approved order sends it back for
approval (the old approval is cleared; the server refuses a manager raising an approved order above their limit),
while changing only the note or date keeps it approved.

### Kitchen: picture screen for staff
The **Kitchen** tab (first tab for chef logins; also for manager and counter) does stock and buying the same way
the Counter does billing: big pictures (the item's photo, or a food picture), Hindi words, few choices, Big & simple
mode and voice.
- **🛒 मँगवाना है · Need to buy**: item pictures with low ones first ("कम है" / "खत्म"). Tap one, pick a quantity
  with + / − or quick buttons (½, 1, 2, 5 kg …; the suggested amount is filled in for low items), then **भेजें Send**
  and pick today / tomorrow. One purchase request is made per usual vendor, with last prices, and goes into the
  approval flow (Records → Orders).
- **📦 माल आया · Goods arrived**: orders waiting for delivery as cards. For each item tap **✔ पूरा आया (all came)**
  or **− कम आया (less)** and step the quantity; the expected price is shown with "different price" only if the
  bill differs; pay later / cash / UPI as pictures. Saved as purchases exactly like the Orders screen.
- **🗑️ खराब हुआ · Wasted**: tap the item, the quantity and a picture reason (खराब, जल गया, गिर गया, वापस आया, बच
  गया).
- **📋 गिनती · Count stock**: tap each item and enter what is really there. Staff never see the expected figure
  (a blind count); the difference shows to the owner / manager in Stock → Wastage.
- **✅ जाँच · Daily checks** and "your requests" (waiting for manager / owner / approved).
- Each ingredient now has a **Hindi name** and a **photo** (Records → Stock → tap the item).
- Counter logins only see Need to buy (and checks), because they can't record purchases, wastage or counts.

### Which month a bill or salary is for
Every expense has **"This bill / salary is for"** (a month). Electricity, internet, phone and staff pay paid in the
first half of a month are suggested as the month before; rent and everything else as the month paid; any month can
be picked. Profit, Records → Expenses (month view), reports and the survival check count the expense in that month
(row shows "for October 2026 · paid 5 Nov"); cash and bank still use the day it was paid. Old entries: Records →
Expenses shows **"🗓️ N bills paid early in a month"** — tap it to choose the month for each (or all → the month
before). A month in the description ("Ravi - October 2026 salary") still works as before.

### 🔎 Purchase price of any item (Records → Purchases)
**🔎 Purchase price of any item · price history** (owner / partner / manager — counter logins don't see prices):
type any item (paneer, milk, gas, Campa…; spelling slips forgiven, section names work too). Each matching item shows
its last price per unit, vendor, date and how many times it was bought; with no search, the recently bought items.
Tap one for its **price history**: last price and change, average / lowest / highest (90 days), how often it is
bought, the **vendor price comparison** (cheapest, extra paid elsewhere) and **every purchase** — date, quantity,
vendor, rate and ▲ / ▼ % against the purchase before. When a stock item matches, all purchases with its name count
("Paneer" also finds "Paneer fresh 1kg").
- **🎤 Voice** in the price finder (Hindi or English: "पनीर", "सिलेंडर"), using the same sound-alike matching as the
  Counter search.
- **Purchase order → Find an item to add** (type or 🎤): stock items and anything bought before, matched by English,
  Hindi and sound-alike names; tap to add it with its unit and last rate (and the usual vendor). Say a quantity and
  unit — "2 kilo paneer", "2 लीटर दूध", "do kilo paneer" — and it is added (or the existing line gets the quantity)
  when one item clearly matches.

### 🔐 Owner security — approved phones
Knowing the owner PIN is no longer enough: **owner sign-in needs the PIN and an approved phone.**
- Each phone gets its own long random key in an HttpOnly cookie (`rj_dev`, 5 years; the server keeps only its
  SHA-256 in `owner_devices`). A new phone with the right PIN is **not signed in**: it shows "This phone needs the
  owner's approval" and waits (it tries again every 5 seconds, for 15 minutes, and opens by itself once approved).
- The owner gets an alert ("A phone wants owner access" — checked on start and every minute) and, in **Settings →
  🔐 Owner security**, sees each waiting phone (model, browser, city / IP, time) with **Approve** / **Refuse**,
  the approved phones (this phone marked; rename / remove — the last approved phone can't remove itself) and refused
  ones. A refused phone can't sign in as owner even with the PIN.
- **Recovery code** (Owner security → Make a recovery code): shown once, works once — on a new phone type the PIN,
  then "Lost the owner phone?" and the code. Only its hash is stored; making a new one cancels the old.
- Rollout: phones already signed in as owner are approved on their next start; on a new install the first owner
  phone is approved by itself. Counter / partner logins are unchanged. Wrong PINs stay limited to 10 per 15 minutes,
  and changing APP_PIN still signs every phone out (approved phones stay approved).
- **Where**: **More → Settings → 🔐 Owner security · approved phones**, **Counter → ⚙️ Settings → 🔐 Owner security**,
  and the outlet menu (tap the outlet name).
- **Partner (and full) logins** need an approved phone too: a partner's password on a new phone waits the same way.
  Each account has its own key on a phone (`rj_dev` owner, `rj_dev_<login>` partner), so sharing a phone loses
  nothing. A partner sees **More → My approved phones** (their own phones only) and can approve / refuse their own new
  phone from an approved one; the owner sees and manages every account's phones (marked Owner / partner name). A new
  partner login's first phone, and phones already signed in, are approved by themselves. The recovery code is the
  owner's only — a partner who loses their phone is approved by the owner.
- **Emergency switch**: the Cloudflare variable `OWNER_PHONE_CHECK = off` turns phone approval off (if every
  approved phone and the recovery code are lost). The automatic tests run with it off, except `tests/ownerdevice.cjs`.

### 💵 | 📱 Cash and UPI bills apart (Today's bills)
- Each bill shows its payment as a coloured tag: 💵 Cash green, 📱 UPI blue, 📒 Udhaar amber, ➗ Split purple.
- Filter chips with count and total: **All · 💵 Cash · 📱 UPI · 📒 Udhaar** (a split bill appears under each of its
  parts).
- **⇆ Cash | UPI**: the day's cash bills and UPI bills side by side (bill no, time, amount; a split bill shows its
  part "of ₹137"), with each column's total at the bottom — tally the cash drawer with the left column and the
  PhonePe app with the right. Udhaar and other bills are listed under the table.
- **Records → Sales** has the same chips — **All · 💵 Cash · 📱 UPI · 💳 Card · 📒 Udhaar** with count and total for
  the period (day / week / month / custom). A filter shows only that payment (a split bill only its part, sales
  typed in Records too); tapping a day's "Counter bills" row opens Today's bills already filtered the same way.

### 📲 Check UPI statement (PhonePe) against the bills
Counter → **Today's bills** (any day's bills from Records) → **📲 Check UPI statement** (owner / partner / manager).
Upload the PhonePe Business statement of received payments — **PDF** (read in the phone with pdf.js, `vendor/pdf.min.js`)
or **CSV** — or paste its text. Each payment is matched with the day's UPI money in the app (bills' UPI part incl.
split bills and extra UPI kept with a bill, udhaar / advances paid by UPI, parking by UPI):
1. a payment whose note says **"Bill 48"** (paid on the bill's QR) goes to bill 48 — flagged if the amount differs;
2. the rest go to a bill of the **same amount within 90 minutes** (nearest first); entries with no time (udhaar,
   parking, a sale typed in Records) by amount.
The result: **❌ payments with no bill in the app** (time, ₹, terminal, note, with **+ Add sale** to record it as a UPI
sale), **⚠️ UPI bills not in the statement** (other QR / account, or cash marked UPI), amounts that differ, failed
payments (not received) and the matched list. The time comes from the PhonePe reference (the PDF's time column is
cut short). Terminal chips let you untick QR codes that belong to another outlet.

### Bottom bar and adding entries
- **Owner / partner bottom bar**: Dashboard · Counter · **Calendar** · Staff · Records · More (Calendar is one tap,
  no longer inside More). Manager: Dashboard · Counter · Calendar · Kitchen · Staff · More.
- **No floating + button.** Each screen has its own add buttons: Dashboard quick buttons (New bill, Purchase,
  Expense, Report), and in Records a **+ Add sale / + Add purchase / + Add expense / + Add partner money** button at
  the top of the open tab. Quick tally is in Records → Sales (day view) and on the Menu; PDF reports from the Dashboard.

### 🏷️ Outlet type (Counter → ⚙️ Settings → Outlet type)
Pick what the outlet is; it fills in the settings below (change any before Save):

| Type | Billing style | Waiters | Several bills per table | Tables | Parking | General store |
|---|---|---|---|---|---|---|
| 🛺 Food cart | Cafe (tokens) | — | — | — | — | — |
| 🏪 Self-service kiosk | Cafe (tokens) | — | — | — | — | — |
| ☕ Cozy cafe (2–4 tables) | Standard (dine-in / takeaway / delivery) | — | — | 4 | — | — |
| 🍽️ Restaurant | Restaurant (tables, KOT) | ✓ | ✓ | 8 | — | — |
| 🚛 NH dhaba | Restaurant | ✓ | ✓ | 10 | ✓ truck parking | ✓ |
| 🛍️ General store | Standard | — | — | — | — | ✓ |
| 🏭 Central kitchen | Standard | — | — | — | — | — |
| 📦 Central store | Standard | — | — | — | — | — |

Tables are only added (never removed) up to the number shown. Catering, tiffin and hotel orders stay separate
switches for any outlet. Stored as `settings.outletType` (staff phones can read it).

### 🔐 Two-step code for the owner (More → Owner security → Two-step code)
Turn it on, scan the QR (or type the key) in **Google Authenticator / Microsoft Authenticator** on your own phone, and
type the 6-digit code. From then on the server refuses, until a fresh code is given **once per sign-in on each
phone**:
- changing or adding a record dated **before yesterday** in sales, purchases, expenses, bills, cash counts, cash moves,
  udhaar payments or change & refunds;
- **deleting** any of those records (even today's);
- any change to **partner money, loans, between-partner dues, salary settlements or a month close**.
Today's normal entries never ask. When a save needs it, the app asks for the code; **Cancel the change** puts the old
record back. Turning it off needs the current code. Emergency switch (lost the authenticator phone): set the Cloudflare
variable `OWNER_2FA` to `off`.

### 📒 Month statement (Reports → 📒 Month statement / Statement PDF)
The month the way it is written in a notebook, each part with its details, then one final summary:
1. **Sales** by payment method (cash, UPI, card, udhaar) and day by day.
2. **Purchases** by who paid — cafe cash, cafe account, each partner's own money, handover cash, vendor udhaar —
   with every bill under it.
3. **Expenses** by who paid, every entry.
4. **Partners**: what each paid from their own money, how the cafe settled it (repaid by account / cash / handover
   cash, or counted as their investment) and the **loan due** to them at the end.
5. **Cafe cash and account**: opening and closing.
   **Cash: from sales to where it is at the end** — the counter (start, cash sales, cash from the bank, paid from the
   counter, handed over at each cash count to whom and who was in charge, count differences, end) and each person's
   **handover cash** (start, from the counter with date, loans repaid / expenses / bank deposits from it, still with
   them at the end), plus all the cafe's cash (counter + people).
6. **Final summary**: Sales − Purchases − Expenses = **profit or loss**; where the cafe stands (cash + account −
   loan due to partners); and **two ways to read it** — *as it is* (account balance and the loan due) or *if the
   account repays the loan now* (balance 0 and the loan still due). When the cafe started from nothing, what it is
   short by is exactly the loss (e.g. account 4,099 with 11,448 due → short by 7,349 = the loss).
   Then **why cash + account − loans changed by a different amount than the loss**, line by line: costs of this
   month paid in another month (e.g. a salary paid on 3 Sep shows “(paid 3 Sep)”), salaries not paid, costs a partner
   paid that were made their investment, left-out items, **partner loans paid straight to someone with no expense
   (CHECK)**, capital paid in, withdrawals, udhaar — and “Other” for anything left, so every rupee is explained.
   Bank tallies (balance checked against the bank app) that differ from the entries get their own line too, with the
   likely entry of that amount named (e.g. a salary entered as cafe UPI that was sent from someone's own UPI).
   Cash counts that found more or less than the entries said get their own line, and handover cash held by people
   counts as the cafe's cash.
   **Please check these entries** lists likely mistakes: “Paid by” and payment mode disagreeing (e.g. paid by the
   cafe account but mode Cash — the app takes it from the counter), a cash count where the entries said the counter
   would be below zero, two identical investment entries (duplicate), a partner loan
   with no expense behind it (a repair or equipment entered only as a loan never counts as a cost), and a note saying
   “paid on 11 September” on an entry dated in August.
   Expenses show under the pot the money really left: “Cafe cash” with UPI is the cafe account, as the bank balance
   counts it. Cash with no count yet is worked out from the entries and **never goes below zero**: a payment entered as
   “from the counter” when it had no cash is listed to check (change its Paid by) instead of making the opening cash negative. Partner rows use the day the partner paid,
   the same day their dues count it, so each partner's lines add up.
7. **Partner investment** (its own page, also a report on its own): per partner, **# Capital investment** — each
   amount and what it was for (shop purchase, security deposit…) — and **# Loan** — each bill paid from their own
   money and what for, the total, what they **took back** (repaid with cafe account / cash / handover cash) and
   **Settled, no dues** or the **Dues** left.
For owner, partners and investors only (it shows partner money).

### 📕 Month close, profit share and all outlets (More → Month close · or Reports)
One **exact profit / loss per month for each outlet**: sales (+ interest / parking) − purchases − expenses − salaries
earned but not paid yet. One-time setup bills (and anything you untick in Reports → Choose what counts) are left out and
listed. **Investments, loans, partner money, between-partner dues and handover cash are never profit or cost**, so
nothing is counted twice. Before closing, a checklist shows what is unfinished: bills paid from a partner's own money
not settled yet, settled bills with no loan / investment entry (**Fix now**), expenses with no category, sale days with
no cash count, vendor udhaar, salaries not paid, open correction requests. A month can be closed only after it ends.
- **Close** (owner only, with the two-step code when it is on) keeps the month's figures fixed in `monthclose_v1`:
  the profit / loss, what was left out, who paid the costs, and the profit share. If a record in that month changes
  later, the closed figure stays and the screen shows the live difference — **Reopen** and close again.
- **Profit share**: by each partner's capital at month end, or set your own % per outlet (**Set profit shares**, must
  add to 100%) — e.g. a hotel tie-up or an investor with a different split.
- **All outlets together**: each outlet's month (🔒 closed figures, or "live" if not closed there yet — live figures
  leave out setup bills and unpaid salaries), the total, and **each partner's share across all outlets**.
Partners and investors can see all of this; only the owner closes, reopens or changes shares.

### ⚙️ Settings in one place (More → Settings)
More now keeps only the everyday money items (correction requests, my partner money, transfers, month close), plus
**⚙️ Settings** and Language. Everything set up once is in Settings, grouped:
- **This outlet**: Counter, billing & outlet type (UPI, bill details, discounts, billing style, tables, add-ons) ·
  Staff meals · Profit shares · Outlets (or My account).
- **People & access** (owner): Logins & roles · What each role can use · Owner security (approved phones, two-step
  code, sign out all). Staff see their approved phones and Change my password.
- **App**: Language · Backup & restore · Activity.
Each row opens the same screen as before; Back from Logins or Activity returns to Settings.

### 🚚 Transfers between outlets (More → Transfers between outlets)
For a **central kitchen or central store** that supplies the outlets (any outlet can send). **+ Send to another
outlet**: pick the outlet, the items from your stock list (the cost per unit fills in from the last purchase or your
set cost), the quantity and an optional note. The receiving outlet sees **🚚 N transfers to receive** under Needs
attention and taps **Received — add to stock**.
- **Stock**: leaves the sender's stock on the transfer date; enters the receiver's stock when received (matched by
  item name; units converted like purchases).
- **Profit / loss**: the sender shows **+ Sent to other outlets (at cost)**, the receiver **− Received from other
  outlets**, both on the transfer date — so **All outlets together** is not changed and nothing is counted twice.
  No cash moves.
- **Who**: owner, full access, manager / area manager, chef and store keeper send from and receive at their own outlet.
  Billing, waiter, cook, partners and investors cannot. Only the owner enters a transfer dated before yesterday.
- **Cancel**: the sender cancels while it is on the way (the owner also after it was received, with the two-step
  code); stock and books go back in both outlets. Month close warns about transfers not received yet.
- Kept in `transfers_v1` of **both** outlets, written only by the server (`POST /api/transfer`), so the two copies
  always match; normal saving can't change it.

### ✉️ Correction requests (only the owner changes records)
Partner and investor logins are **view only**: the server refuses every change from them (sales, purchases,
expenses, partner money, photos, menu copy…), whatever the phone shows. Anyone who spots a mistake — partner,
investor, manager, chef, counter — uses **More → Ask the owner for a correction** (or the button on an entry they
can't change): what it's about (filled in from the entry) and what is wrong. The owner sees **✉️ N correction requests**
under Needs attention and in **More → Correction requests**, fixes the entry, and marks the request **Fixed** or **Not
changed** with a short answer, which the sender sees under "My requests". Kept in `corrections_v1` (others can only
add, or withdraw their own). Older "Full access" logins can still change data — switch them to a role in Logins & roles.

### 🛒 Stock, arranged like shopping (Records → Stock)
Stock is laid out the way things are bought, not by accounting type:
- **Top**: 🔎 *Find an item* (type or 🎤 speak; sound-alike spellings work: "pyaz" finds Pyaaj), **+ Add stock item**,
  and **Running low** with the **Order list** (what to buy, by vendor, sent on WhatsApp or as a purchase order).
- **12 shelves** as big tiles with the number of items and a red "N low" mark: 🛒 Groceries · 🥔 Vegetables & fruits ·
  🧀 Dairy & cheese · 🍞 Breads & buns · 🍗 Meat & eggs · 🧊 Frozen items (fries, burger tikki) · 🥫 Sauces &
  mayonnaise · 🥤 Water, soda & cold drinks · 🍦 Ice creams · 🍲 Cooked & half-cooked (chutneys, dosa batter, roll
  roti, half-fried chilli potato, manchurian, aloo masala, frozen momos, aloo patties) · 📦 Packaging & disposables
  (boxes, tissues, spoons, plates, kulhad) · 🔥 Gas & water jars. Below the tiles every item is listed shelf by shelf.
- **Rows are simple**: name (and Hindi name), **Low / Out**, uses per day and days left, last bought, and the stock in
  kg / litre (not "16,000 g"). Minimum and cost per gram are inside the item.
- **Tap a shelf** to see just its items, what belongs there, and **+ Add to <shelf>** (category and type filled in).
  Cooked & half-cooked has **Log cooking batch** and **Batch analysis** up front; Gas & water jars has **Log usage**.
- **Less-used tools** are folded under **🧰 More**: Count stock, Log wastage, Log cooking batch, Wastage report,
  Batch analysis, Set minimums.
- **Item screen**: **Category** (the shelf) and **Counts as** (raw / cooked / packaging / drink / cafe use). Typing a
  new name picks the category (e.g. "Amul cheese slice" → Dairy & cheese); picking a category sets the type. Items
  saved before this are placed by their type and name; open one and change the category to move it.
- **Your own categories**: **➕ New category** (last tile) — a name, an icon, what goes there, and what new items
  in it count as (raw / cooked / packaging / drink / cafe use). Open a category → **✏️ Edit** to rename it or change
  the icon. **⚙️ Manage categories** lists all of them with ↑ ↓ to reorder, ✏️ to edit, and **Hide this category
  when nothing is in it** for ready ones you don't use. Deleting your own category keeps its items; they go back to
  their usual category. Each outlet keeps its own list (saved in the outlet's settings, which owner / manager change).
- Counter staff see the same shelves (view only, no prices).

### 🥤 Drinks & water (Campa, Coke, bottled water)
The separate "Drinks for resale" mode (its own product list, quick tally, the Food vs drinks card and drinks report)
is removed: drinks are checked through billing and stock like everything else. Old drink entries stay in the backup.
1. **Stock → 🥤 Water, soda & cold drinks → + Add**: e.g. `Campa water`, type **Drinks & water (sold as is)**, unit `bottle`, bottles per
   crate (pack size), opening stock = bottles counted now. One stock item per size (`Campa water 1L`, `… 500ml`).
2. **Menu**: a dish `Campa water bottle` with its price and recipe **1 bottle** of `Campa water`. Each Counter bill
   takes a bottle off stock.
3. **Purchases**: item name containing every word of the stock name (`Campa water bottle 1L`), category Cold drinks &
   water, qty in crates or bottles — added to stock.
4. **Stock → 🥤 Water, soda & cold drinks** lists them; **More → 📋 Count stock** tallies counted vs expected.

### 🧾 Purchases that are expenses — ✅ Essential or 🌿 Optional
- Purchase categories under **Running the cafe** (gas, drinking water jars, cleaning, stationery, cafe-use supplies,
  kitchen tools, repairs & maintenance, and new **Decoration** and **Furniture & assets**) are expenses, not stock or
  food cost. Each is **✅ Essential** (the cafe can't run without it) or **🌿 Optional** (nice to have, can wait).
  Defaults: gas, water, cleaning, stationery, supplies → Essential; decoration, furniture & assets, kitchen tools,
  repairs → Optional. Change any line in the purchase form ("Counts as an expense"), shown only for these categories
  (`purchase.need`). New items are guessed into Decoration / Furniture & assets from their names too.
- **Expenses** get the same choice ("Essential or Optional" in the expense form, `expense.need`): bills, rent and staff
  are Essential; Maintenance, Staff Bonus and Other are Optional unless marked Essential. Optional ones show a badge.
- **Records → Purchases → Purchases that are expenses**: Essential / Optional / stock totals and **Convert purchases to
  expenses** — the last 4 months, with items that look like expenses but were filed as stock (gas cylinder, water jar,
  lights, chairs…) listed first; **✨ Convert all** suggests the kind, set Essential / Optional, Save.
- **Dashboard → Profit breakdown**: Sales − ingredients, drinks & packaging = gross profit; then ✅ Essential expenses
  (bills, staff, essential purchases) and 🌿 Optional expenses; net profit is the same total as before.
- **Survival check** counts only Essential spending; Optional purchases and expenses are listed as "Optional spending".

### 🩺 Survival check (Dashboard)
Can sales pay for what the cafe needs every month? The Dashboard card shows last month and this month (on pace);
**Open survival check** has a month picker (last 6 months), a verdict (✅ survives ≥110% · ⚠️ just covers · ❌ short
by ₹X), and the breakdown:
- **Essentials:** goods & ingredients bought (food, drinks for resale, packaging, gas, water jars, cleaning…), monthly
  bills (rent, electricity, internet, phone and the owner's own monthly bills such as cylinder or water), staff pay
  and bank charges. Bills and pay count in the month they are for; one not paid yet counts at its expected amount.
- **Not counted:** repairs & maintenance, kitchen tools / equipment, assets, staff bonuses, "Other" expenses (shown
  separately as one-offs); partner money and loans never.
- A running month scales sales and goods to the whole month. **Diagnosis:** goods % of sales vs the target food
  cost, rent % (aim 10–15%), staff % (aim 20–30%), and the break-even sales for the month and per day.
**Opening date:** the first sale, or the date set in the sheet (**Cafe opened on**). Months before it show 🔒 "not
open yet" and are left out of the 6-month list; in the opening month the monthly bills count only for the days the
cafe was open, and staff pay counts from the opening day too (staff who joined earlier are paid from that day).
**Where the inputs come from:** Sales: counter bills, tiffin, catering, hotel orders and sales typed in (tap the
line for Records → Sales). Goods: this month's purchases in essential categories (the sheet shows the amount bought
so far and the per-month pace). Staff pay: each person's salary in Staff → Team, by days worked this month (listed
per person; tap it for the Salary tab). Bills: Monthly bills. Per day: sales so far ÷ days open so far, and
break-even ÷ the days open this month. In the first 7 days the verdict is ⏳ "too early", and the rent % / staff %
tips and the 6-month row show "too early" instead of figures projected from a few days.
Owner / partner / full-access logins only.

- **First week of a month (or of a new outlet)**: with fewer than 7 days of sales the check says **⏳ Too early to
  tell** instead of scaling a few days up to a whole month; it shows the sales so far.
- **Where the sales come from**: the Money in card lists the month's sales by source (counter bills, tiffin
  payments, catering payments, hotel orders, sales typed in) with the number of entries; tap it to open Records →
  Sales for that month. The "opened on" date is the first sale (or the date set in the check).

### Smart management (Step 7)
On the Dashboard (owner, partners, manager):
- **📲 Daily summary — send on WhatsApp**: today or yesterday in a few lines — sales vs a usual day like it, bills,
  Cash / UPI / Udhaar, discounts, cancelled bills, purchases, expenses, cash count (matched / short / over and who was
  in charge), wastage, absent staff, low stock, overdue and due-soon bills, checks not done and problems, broken
  equipment, orders waiting for approval, watch-outs and tomorrow's forecast. Send or copy it.
- **Tomorrow**: expected sales (same weekday, last 4 weeks) and the top dishes with plates, with a prep list button.
- **Watch out** (also in Needs attention): cash short 3+ times (or ₹500+) in 30 days with the same person in charge;
  a vendor's latest price 10%+ above what you usually pay; one login giving discounts above 5% of their sales
  (₹300+ in 30 days); 3+ bills cancelled by one person in a week; wastage this week more than double the usual;
  yesterday's sales 30%+ below a usual day like it.
- A cancelled Counter bill now leaves a record (bill number, items, amount, who, when), shown in Today's bills and
  the daily summary.

### Customer accounts (Step 2)
Customers get their own page at **/c** (e.g. `https://<your-site>/c`), completely separate from the staff app.
- **Sign-in**: phone number + a 6-digit code from the cafe (free — no SMS). Open a customer (Records → Customers),
  tap **Give app access**, and send the code on WhatsApp. **New code** replaces it (signing out the old phone);
  **Remove access** turns it off. Owner, partners, manager and counter can give codes; chef can't. The server keeps
  only a scrambled copy of the code; wrong codes are limited to 10 per 15 minutes.
- **What they see**: their udhaar due (with a UPI QR / pay button for the exact amount when a cafe UPI ID is set),
  their payments, visits and loyalty tier with how many visits to the next reward, offers, their bills (with items for
  Counter bills) and the menu with photos, veg marks and "sold out today".
- **What they can't**: customers have their own cookie that the staff API never accepts, and the server builds their
  page itself from the stored data — they receive nothing else (no other customers, sales totals, money or settings).
  Only menu photos of dishes on the menu can be opened by a customer.
- Matching is by the customer's name on bills (as in Customers & loyalty) and payments recorded against them.

### Order types & Live orders (Counter)
At the top of the Counter: **🍽️ Dine-in · 🛍️ Takeaway · 🛵 Delivery** (the choice is remembered on the phone). Zomato and
Swiggy order types were built and then switched off at the owner's request; the code stays for a possible direct link later.
- **Dine-in**: pick a table (busy tables show their running amount; owner / manager tap **✏️ Edit** at the end of the
  table row, or ⚙️ Settings → Edit tables, to rename, add, remove or reorder tables — a table with an open order
  can't be removed or renamed). Each table is a picture for staff who don't read English: 🏠 a table inside a
  house, brown, **अंदर · Indoor**, or ⛱️ a table under an umbrella with the sun, green, **बाहर · Outdoor**, with
  the table number in a big badge and **खाली · free** or the running amount. Indoor / outdoor is guessed from the
  name (outdoor, outside, बाहर, garden, terrace…) and switched by tapping the picture in ✏️ Edit tables
  (saved as `settings.tableZones`). Then add items,
  **Send to kitchen** — no payment yet. More items for the same table join the same order (marked new for the
  kitchen). The bill is made from Live orders when the guests ask, then paid as usual (cash / UPI / udhaar,
  discounts). While a live order is loaded for billing, an orange **🧾 Billing Table 1 · ✕ Stop** bar shows; tapping
  ✕ Stop, Takeaway or Delivery lets go of it (the order stays open in Live orders), and an order paid or cancelled
  on another phone releases the Counter by itself.
- **Takeaway**: pay first; the order goes to the kitchen.
- **Delivery** (own rider): name, phone, address (room / ward for hospital orders) and delivery charge, then
  **Pay now** or **Cash on delivery** (collected when delivered).
- **Zomato / Swiggy**: accept the order on the partner app, add the same items here (platform prices: optional
  markup % and packing charge per platform), type the platform order ID. The sale is kept at what the cafe gets
  (customer price − commission %) and shows as **payout waiting** until **Record payout** (Sales); payouts go into
  the bank figures. The same platform order can't be entered twice.
- **📋 Live orders** (Counter, and Kitchen → 🔥 Orders to cook) shows every open order with a timer (red when past
  the dishes' prep time) and a **step-by-step guide in Hindi and English** with one big button per step:
  dine-in: cook → serve to table → make bill → table cleared; takeaway: cook → pack → hand over; delivery: cook →
  pack → out for delivery (rider name, cash to collect) → delivered; Zomato / Swiggy: accept on the app → cook (and
  press "Food ready" on the app) → pack → hand to rider **only after matching the order ID / OTP**. Packing uses a
  checklist (lid tight, spoon & tissue, sauces, bill or order ID on the bag, hot and cold apart) — every line must be
  ticked.
- Sales show **Counter bills by order type**, with what customers paid on Zomato / Swiggy.
- A direct link to the Zomato / Swiggy accounts (orders arriving automatically) needs an approved integration
  (e.g. through a middleware such as UrbanPiper); the app is ready to take such orders as Live orders.

### 🛎️ Waiter alerts (dine-in)
Counter → **🛎️ Waiter** turns alerts on for **that phone**: all tables, or only 🏠 indoor / ⛱️ outdoor tables (from
each table's zone). Then:
- When the kitchen marks a dine-in order **Ready**: beep, vibration, Hindi voice "टेबल 3 का खाना तैयार है, ले जाएँ"
  and a green banner on every screen ("Table 3 ready — serve"). Food waiting over 3 minutes turns the banner red and
  repeats the reminder every 2 minutes.
- When the bill is paid (and the food was served): "टेबल 3 साफ़ करें" and a banner to clear the table.
- The waiter screen lists each job with the table picture and number, the items to take, how long it has been ready,
  and big **✔ Served · परोस दिया** / **✔ Table cleared · साफ़ हो गई** buttons (who did it is saved on the order).
  It keeps updating while open; other phones see the changes within a few seconds.
The voice plays even when the counter's 🔇 is on, so the waiter phone is always heard. Any login that can see live
orders can use it (billing logins work well for waiters).
**Self-service outlets:** Counter → ⚙️ Settings → **Dine-in service** — "🛎️ Waiters serve at the tables" (default)
or "🙋 Self service — customers collect at the counter" (`settings.waiterService`, per outlet). Self service hides
the 🛎️ Waiter button, banner and alerts on every phone of that outlet, and the Live orders guide says "call order N
to collect it at the counter" (✔ Collected) instead of serving at the table.

### 🔎 Counter search (type or speak)
- A search box above the sections finds dishes as you type: English name, Hindi / local name, or section
  ("south" → Masala Dosa, Idli), and forgives spelling slips ("paner tika" → Paneer Tikka). **Sound-alike**: English
  dish names written in Hindi letters — how voice search in Hindi writes them — are matched by sound ("ऑरेंज मोजीतो" →
  Orange mojito, "लाइम सोड़ा" → Fresh lime soda, "वाटरमेलन मोहित" → Watermelon mojito, even "कलकत्ता" → Kala khatta,
  "मोमोज" → Momo): both sides become one sound pattern (Hindi letters read with their built-in "a", vowels merged,
  t/ट, d/ड/ड़, v/w, f/ph, j/z treated alike) and words are compared with small differences allowed; weak look-alikes
  are hidden when a clear match exists. Tap results to add them;
  **✕** clears; tapping a section also clears the search.
- **🎤 Voice** (phones whose browser supports it; Hindi when the app is in Hindi): say a dish to find it. Say a number
  first — "2 masala chai", "do idli", "दो चाय" — and it is added straight to the bill when one dish clearly matches
  (if two match, e.g. "3 chai" with Masala and Ginger Chai, it only shows them to pick).

### 🧾 Bills on partner money and expenses (+ Add money · + Expense)
Every partner money entry (capital, loan, repayment, withdrawal) can carry **bill / receipt photos** — camera or
gallery, as many as needed (shop purchase papers, renovation bills, equipment invoices). Tap a thumbnail to view it, ×
to remove it. Photos upload to the cafe server like other photos (the entry keeps links). The entry in Records →
Investments shows "🧾 2 bills", and the partner statement PDF notes "2 bill photos in the app".
**Expenses** have the same **Bills / receipts** section (rent receipt, electricity bill, plumber's bill…); the expense
row shows "🧾 1 bill", and editing an expense shows its bills to view, add or remove.

### 🔁 Counted twice in what the cafe owes (Records → Partners / Loans)
A loan (or investment) entry made from a partner's bill must belong to exactly one bill settled as “their loan /
investment”. If the bill still shows as owed, was settled as repaid, or has two entries, the partner looks owed
twice. A red card lists each one; **Fix — count each once** marks the owed bill “their loan” (keeping the entry) or
removes the extra entry (a bill's own entry that lost its link is re-linked, never removed); entries are matched on
any date. Each partner card also has **What makes up what the cafe owes** — every unsettled bill, loan and repayment
behind the figure, with loans no bill claims in red. The Month statement shows a partner's rows that don't add up as “Not from this month's
entries – CHECK”, explains it under Please check these entries, and gives it its own line in “Why … changed”.

### ↩️ Paid back more than lent (Records → Partners / Loans)
If a partner's **loan repayments are more than their loans** (e.g. bills they paid left “owed” or settled as
“repaid by bank”, while the payback was also entered as a loan repayment), a red card shows it — and when the
cafe has paid back more than the partner paid, by how much (“the same money is counted twice”). **Fix** makes the
covered bills that partner's loan, so the loan repayments already entered pay them: oldest owed bills first, then
bills settled as repaid by bank / cash / handover cash (that second payback comes off the account). Nothing else
changes. The settle form warns before repaying a bill by bank / cash when repayments already exceed the loans,
deleting a loan that repayments rely on asks first, the Month statement lists it under “Please check these entries”,
and the partner page says “Paid back ₹X too much” instead of a negative due.

### 🤝 Between partners (Records → Partners)
Partners can owe each other, outside the cafe's books:
- **Paying on another partner's behalf**: in **+ Add money** (capital or loan to the cafe), **Whose money was it?** →
  "Paid by Rishabh on Amit's behalf". It counts as **Amit's** capital / loan (his share), and **Amit owes Rishabh**
  that amount.
- **+ Partner owes partner**: any other money one partner owes another (e.g. a personal loan for their share).
- **Settle / + Paid back**: one partner paying another back (cash, UPI, bank, or adjusted against profit share).
  Part payments are fine.
- The **🤝 Between partners** card shows the net per pair ("Amit owes Rishabh ₹30,000"; debts both ways cancel out),
  with **History** (tap an entry to change or delete it). Each partner's card shows what they owe / are owed.
- None of it touches cafe cash, bank, profit or capital totals. Kept in `partnerdues_v1` (owner / partner logins only,
  like the rest of partner money). A partner with entries here can't be removed.
- **Statement PDF** (all partners, or one partner's): a **Between partners** table with who owes whom now, and in each
  partner's section their entries (paid on their behalf, owes, paid back) with **"<name> owes"** and **"Owed to
  <name>"** columns and where it stands now. Capital paid on someone's behalf says "paid by … on …'s behalf".
- **On a partner's own phone** (partner login): **👤 My partner money** at the top of Records → Partners, and in
  **More**. It shows the partner's capital and share, loan still owed to them, withdrawals, bills the cafe owes them,
  and **I owe … / … owes me** with a **Pay back** button, recent entries, and **📄 My statement PDF**. The login is
  matched to the partner by name; if not, the phone asks once ("Which partner are you?", changeable via "Not …?").

### 🍽️ Items sold (owner / partner / manager)
- Dashboard → **Items sold** card: the top dishes for the dashboard's period; **All menu items ›** opens the report.
- The report lists **every menu item**, including those not sold, for **Today, Yesterday, This week, 7 days, This
  month, Last month, 30 days or a custom range**: quantity, amount (bill prices before bill discounts; tallied plates
  at the menu price), and ▲ / ▼ against the same number of days just before. Staff meals are left out. Sort by most
  sold, ₹ earned, menu order or section (with section totals). **PDF** for sharing.

### 💳 Smart payment at the Counter
- **Cash**: likely notes for the total (₹137 → ₹140 / ₹150 / ₹200 / ₹500 with the change shown), note buttons ₹10–₹500,
  **coins ₹1, ₹2, ₹5, ₹10**, **↶ Undo** (last note or coin) and Reset. Change to give back is spoken in Hindi.
- **Short of cash?** "₹37 more needed" offers **Rest ₹37 by UPI** or **Rest ₹37 on udhaar**, which opens Split with
  both parts filled.
- **➗ Split** (part cash, part UPI, part udhaar): type each part; **Rest** fills what is left; it shows "₹57 still to
  cover" until it adds up. An udhaar part asks for the customer's name; a UPI part shows a QR for that amount. It is
  still **one bill** (`mode:"Split"`, `split:{Cash,UPI,Credit}` in ₹). If everything ends up in one part it saves as a
  plain Cash / UPI / Udhaar bill.
- Each part is counted where it belongs: cash count and shift counts get only the cash part, UPI / bank only the UPI
  part, the Udhaar board and the customer's own page only the udhaar part. Reports by payment mode, Today's bills,
  the bill PDF ("Paid by: Cash Rs. 100 + UPI Rs. 37") and Records → Sales show the parts.

### ↩️ Change & refunds (Counter → ↩️ Change & refunds)
Money going back to customers that isn't plain change from the counter. Kept in `changebook_v1` (counter logins can
only add: an entry, then a separate "settled" / "checked" record, so nothing is overwritten).
- **No change in the counter** (Cash → "Give back ₹363" → *No change in the counter?*): the bill is saved, then type
  what the counter could give now (e.g. ₹300) and choose how the rest goes:
  - **🕒 Give later** — the customer comes back (name / phone optional);
  - **💰 Keep as advance (jama)** — a known customer; used up on their next udhaar bills;
  - **🙋 Someone paid from own money** — a staff member of the outlet (staff list and counter logins; the counter login using the phone comes first; never the owner / partners; *Someone else…* to type a name), in cash or UPI. **The cafe owes them**
    until paid back (owner / manager: *Paid back from counter*, *Paid by cafe UPI* or *Adjusted (salary / other)*);
  - **📱 Sent from cafe UPI / bank**.
- **Customer sent extra by UPI by mistake** (UPI → *Customer sent more than ₹…?* → amount received): the bill is saved
  and the extra is returned — **cash back from the counter** (default, billing staff can do it), someone's own money,
  cafe UPI, give later or keep as advance. Every extra UPI waits for the **owner / manager to check it in the bank**
  (✓ Found in bank / ✗ Not received); the owner's alerts show what is waiting, and what the cafe owes people.
- **💰 Take an advance**: a customer pays now (cash / UPI) for later bills. Advances are udhaar payments beyond what
  they owe: the Udhaar board lists them as *Advance (jama)*, and the udhaar name buttons at the Counter show
  "jama ₹63"; billing that customer on udhaar uses the advance first.
- The board also lets you add one without a bill (*Customer sent extra by UPI*, *Change not given*) and shows the last
  30 days (who, when, how it was settled, bank check).
- **Counter cash**: extra cash a customer left (change given later, paid by someone else or by cafe UPI) is expected
  in the counter ("+ Extra cash kept"); cash handed back for extra UPI and settlements paid from the counter go out
  ("− Change & refunds paid from counter"). **Bank**: extra UPI received (unless marked not received) and change /
  repayments sent by cafe UPI.

### 🧮 Counter cash by notes & coins, shift by shift
- **Shift times**: each shift count has **Shift started at** (filled from the last handover that day, else the
  shift's start in Settings, e.g. Evening 4pm → 16:00) and **Shift change / counted at** (now by default). Lists show
  "Morning · 08:00 → 16:05 · Ravi → Sonu". The day's closing count also keeps its **time counted**.
- **🪙 Notes & coins report** (owner / partner / manager; Calendar → day → *Notes & coins*, or Records → Cash →
  *Notes & coins report*): a month calendar (days with counts shaded, with the last count's total), opening on the
  day chosen in the Calendar. Tap a day for every count that day — each shift (start → change time, who → to whom,
  note) and the day closing (with what was left in the counter) — note by note and coin by coin (₹500 × 2 = ₹1,000 …,
  notes total, coins total). Below, the whole month as one table (each count × each denomination) and **Month PDF**.
- **Notes & coins**: every cash count can be done note by note and coin by coin — notes ₹500, ₹200, ₹100, ₹50,
  ₹20, ₹10 and coins ₹20, ₹10, ₹5, ₹2, ₹1. Type how many of each; the amounts, number of notes / coins, notes total,
  coins total and grand total fill in.
- **Shift count** (Counter → 🧮 Shift cash count, or Records → Cash → ➕ Count cash for this shift): at the end of a
  shift the person handing over picks the shift (from Staff → shift times, the current one is chosen), who counted
  and who it is handed to, and counts by notes & coins. Owner / manager see what it should be: the cash at the start
  (the previous count that day, or the day's opening cash) + cash counter bills since then (by bill time), and the
  difference. Cash purchases, expenses, parking and udhaar paid back have no time, so they are not split by shift —
  the day's closing count still checks everything. Counter logins count blind (no expected figure), as for the day.
- **Records → Cash** lists the day's shift counts (shift, time, who → to whom, notes + coins, cash bills, tallies /
  short / extra); tap one to see or correct its notes & coins.
- **Calendar**: each date with shift counts shows a small badge per shift (M, E… the first letter of each shift):
  green = counted and tallies, red = short, amber = extra, grey = not counted. The day panel's Counter cash card lists
  **By shift**: each shift's count (time, who → to whom, notes + coins, cash bills, tallies / short / extra) or "not
  counted", and **➕ Count a shift** — for a past day it asks the time it was counted.
- **Day's closing count** has the same notes & coins counter and **Use the last shift count**; the notes & coins
  must add up to the cash counted, and they are kept on the day's record. **Left in counter by notes & coins**: the float left
  in the counter can be counted the same way (it fills the float); with both counts the app shows the handover note by
  note (counted − left in counter) and stops leaving more of a note than was counted. Shown on the Cash screen. Shift counts: `shiftcash_v1` (manager,
  counter logins add).

### Adding photos: camera or gallery
Every place that takes a photo — parking vehicle and document photos, dish and SOP step photos, ingredient photos,
purchase bill photos, asset photos and staff ID photos — first asks **📷 Take photo with camera** or **🖼️ Choose
from gallery**. The camera choice opens the phone's back camera directly (`capture="environment"`), since some
phones show only the gallery for a plain photo picker.

### 📱 Android app (APK)
`android/` is a small Android app: the live cafe web app in a full-screen window (always the latest version from the
server, so web updates need no reinstall), with the phone's camera (photo buttons open the camera or gallery; face
check-in), location (attendance), saving files the app makes (bill PDFs, salary slips, reports, backups open the
share sheet: WhatsApp, Files, Drive, PDF viewer), WhatsApp / phone / UPI / map links opened in their own apps, and Back
closing the open screen first. Package `com.rimjhim.cafe`, Android 7+.
Build without Gradle: `ANDROID_SDK=… KEYSTORE=… KEYPASS=… bash android/build.sh` (SDK "build-tools;35.0.0" and
"platforms;android-34", Java 17+, ImageMagick). The signing key is never committed; an update installs over the old
app only when signed with the same key (otherwise uninstall the old app first).

### Opening the app on a staff phone
Until the server answers "who is signed in?", a phone uses the last login it saw (kept on the phone as
`who_cache_v1`, cleared on sign-out), so a staff phone never shows the owner's screens for a moment while opening.
A staff phone with nothing saved yet starts with the counter screens and no lists until the answer comes.

### 📄 Bill PDF for the customer
After a bill is saved (**📄 Bill PDF for the customer**) or later from **Today's bills → 📄 Bill PDF**: type the
customer's name and phone (filled in if known) and share the PDF (WhatsApp etc.). The bill shows the cafe name,
address, phone and GSTIN, bill number, date and time, order type / table / token, customer, items with qty, rate and
amount, discount, delivery charge, total, how it was paid and a thank-you line. The cafe details are set once per
outlet in Counter → ⚙️ Settings → **Bill details**. If they are missing, the first bill PDF asks for the address
once and saves it for every phone of the outlet — also from a counter login (`POST /api/billinfo`, allowed for a
counter login only while no address is saved; owner / partners / managers can always change it). The bill PDF screen
also has **Order type on the bill** (Dine-in / Takeaway / Delivery) to correct a bill; the change is saved on it.

### 🧮 How a dish's ingredient cost is worked out
For each recipe line: **amount per plate × cost of one recipe unit**. The cost of one unit comes from the **latest
purchase of that ingredient**: its rate (with GST) divided by how many recipe units are in one purchase unit:
1 kg = 1000 g, 1 litre = 1000 ml, **1 dozen = 12 pcs, 1 tray = 30 pcs**, or the ingredient's **pack size**
(Stock → ingredient → "1 tray / packet / box / bottle = how many…", e.g. oil tin = 15000 g). If the purchase unit
can't be converted (e.g. bought per "tin" with no pack size), the cost is **not guessed**: the line says what to set.
A purchase belongs to an ingredient when its name matches as a whole word ("Eggs 1 tray" → Egg, but "Veggies" or
"Eggless cake" are not Egg). A cost typed by hand on the ingredient always wins. The dish form lists every line with
its amount, unit cost and the purchase it came from, and flags a line costing more than 60% of the price.

**Formulas used everywhere** (dish form, menu tiles, recipe card, recipe PDF, menu analysis):
- **Food cost %** = ingredient cost per plate ÷ selling price × 100. **Earns per plate** = price − ingredient cost.
- **Price for the target food cost** = cost ÷ target (default 30%), rounded up to the next ₹5.
- A **cooked ingredient** (gravy, dough…) costs its last batch: raw materials used ÷ quantity made.
- A dish **without a recipe** has no known cost: food cost and earnings show **—** (never 0% / the full price).
  If some ingredient has no price yet, the figures show **+** / ***** (real cost higher, earnings lower).
- **Menu analysis** (last 30 days): popular = at least 70% of an even share of plates among the dishes on the menu;
  earning well = at or above the plate-weighted average earnings of fully costed dishes. Dishes without a full cost
  are listed under "Not costed yet" instead of being classed.
- **Dashboard top dishes**: money is what customers actually paid — the bill's price after its discount, the
  Zomato / Swiggy payout share (after commission, packing left out), delivery charges left out; plates logged without
  a bill use the menu price. "After ingredients" = that money − cost per plate × plates.
- **Profit counts staff pay earned but not paid yet** (Calendar month, Dashboard, PDF report): a month's salaries
  as in the Salary tab, less what was paid for that month, shown as "Staff salaries earned, not paid yet" and spread
  evenly over the month's days for shorter ranges. Paying it later (marked for that month) moves it into expenses, so
  the profit stays the same. This is why the Calendar profit and the Survival check agree. Cash, bank and partner
  money screens follow actual cash and are not changed by it.
- **Margins** for drinks and the general store = (selling − cost) ÷ selling (margin, not markup).

### 🧑‍🍳 Staff details (Staff → Team → ✏️ Edit)
Each staff member has: **name, mobile number, age** (typed, or worked out from the date of birth), **address**, **ID
proof** (Aadhaar / Voter ID / PAN / Driving licence / Passport / Ration card / Other) with its number (an Aadhaar
must have 12 digits) and **photos of the front and back**, **date and time of joining**, **salary**, **bonus** (amount
and what it is for, e.g. Diwali), **paid leave days a month** (blank = the shop rule; used in the salary
calculation), **duty hours** (from–to, hours shown) and **weekly off**, **scope of work**, **lock-in period**
(months; the end date is shown) and **notice period** (days). The profile shows them all with the ID photos.
Salary, bonus and paid leave are seen and changed by the owner / partners only (the server keeps them from managers);
ID numbers are shown masked to anyone but the owner / partners; counter and kitchen logins never get these details.

#### 💸 Staff pay in Records → Expenses
- A staff category (Staff Salary, house rent, food / travel allowance, bonus) asks **Paid to · किसको दिया** — pick the
  person (required). The description fills in by itself ("Ramu - November 2026 salary") and the payment counts in
  that person's Salary tab.
- **Who paid** is asked too: from **Cafe cash** → **Cash taken from the counter by · काउंटर से किसने लिया**; from
  **Cafe UPI / bank** → **Sent (UPI / bank) by · किसने भेजा** (staff and partners; defaults to whoever is signed in).
  A partner's own money or someone's handover cash already names the person. For staff pay it is required, in
  Records → Expenses and in the Salary tab's Settle month, Advance, Bonus and the profile's Pay form. The expense list
  shows **Paid to: Ramu · Paid by: Sita**; cash payments come out of the expected counter cash. Old entries without it
  show "Paid by: not noted" and ask for it when edited.
- **A manager can record a salary they paid** (e.g. from counter cash). Before, the server dropped it silently. Now it
  is kept and marked "waiting for owner OK"; the manager sees only their own entries (others' pay stays hidden) and can
  correct them until confirmed. The owner sees it in **Needs attention**, as a pill in Expenses and in a "Staff pay
  recorded by managers" box at the top of the Salary tab, with **✓ OK**. After the OK it is locked for the manager.
  It counts as paid (and out of the counter) as soon as it is recorded, so the cash count matches.

### 🙂 Attendance with face and location check
- **Register the face** (owner / manager): staff profile → **📷 Register face**: three photos with the front camera.
  The phone turns the face into 128 numbers (face-api, MIT licence, in `public/vendor/faceapi`; it runs on the phone
  and no photo goes to any other company). The numbers and one photo are kept on the staff record (never sent to
  counter / kitchen logins).
- **Set the cafe location**: Staff → Attendance → **📍 Set cafe location** while standing in the cafe, and the
  allowed distance (default 100 m).
- **Check in / out**: Staff → Attendance → **🙂 Face check-in / out**, or **🙂 Staff check-in** on the Counter, on any
  cafe phone. Tap your name, look at the camera, tap 📸. The phone sends the face numbers, its GPS and the selfie to
  the server (`POST /api/checkin`), which compares the face with the registered one (distance < 0.5) and the
  GPS with the cafe (distance − GPS accuracy ≤ allowed distance). The first tap of the day is **In**, the next
  **Out**; a second tap within a minute is refused. Times use Indian time.
- **Result**: a check-in that passes both checks marks the day **Present** ("🙂 by face"), unless a person already
  set a status. A failed check is saved and flagged but attendance is not marked. Attendance shows a badge per check-in
  (🟢 In 09:02 🙂✓ 📍✓, red when a check fails); tap it to see the selfie next to the registered photo, how alike
  they are, the distance and a map link. Check-ins are kept 120 days (`checkins_v1`, written only by the server).

### 🛍️ Takeaway details: Customer / Zomato / Swiggy
Counter → ⚙️ Settings → **Takeaway details** has a switch for each (per outlet, `settings.takeawaySrc`), all off by
default. Each one that is on shows as a choice under 🛍️ Takeaway: **🛍️ Counter** (plain), **🧍 Customer** (name and
phone typed on the counter, saved on the bill and the kitchen ticket, and linked to the customer's account by name),
**🔴 Zomato** / **🟠 Swiggy** (the platform flow: order ID, commission % and packing set in the same settings, payout
waiting until recorded). Turning a switch off removes the choice on every phone.

### 🍱 Tiffin service (optional, per outlet)
Counter → ⚙️ Settings → Extra businesses → **🍱 Tiffin service: On**. Records → **Tiffin** (also the 🍱 Tiffin button
on the Counter) has four parts:
- **🏷️ Plans**: name, meals (🌅 breakfast / ☀️ lunch / 🌙 dinner), number of tiffins, price, Sunday off, what is in
  it. Also the time choices close for each meal (default breakfast 07:00, lunch 10:30, dinner 17:00).
- **📋 Menu & choices**: for today, tomorrow or the day after and each meal: what is always in the tiffin (e.g. 4 roti ·
  rice · salad) and **choice groups**, e.g. Dal: Dal fry / Dal makhani · Sabzi: Paneer matar / Shahi paneer
  (suggestions offered). A day with no menu uses the last menu for that meal.
- **👥 Subscribers**: name, phone, plan, meals, start date, pickup or 🛵 delivery address, Sunday off, note, and the
  payment (cash / UPI / udhaar, recorded as a sale). Each subscriber is linked to a customer (made if new). Detail:
  tiffins left, next meals and their choices, payments, **🔁 Renew** (adds tiffins + payment; a finished plan restarts
  from the next meal), **⏸️ Pause days**, **⏹️ Stop / ▶️ Restart**, edit.
- **🍳 Kitchen list** (today / tomorrow): per meal the number of tiffins, how many of each option (e.g. Dal makhani 6 ·
  Dal fry 4), skipped count, and each subscriber with their choice, pickup / address. Tap a row to set a customer's
  choice or skip (e.g. when they phone).

**Customer app (/c)**: give the subscriber app access (Records → Customers → Give app access). Their page shows
**tiffins left** and the next meals (today and tomorrow) still open, with big option buttons for each group and
**⏭️ Skip this meal**. Each tap saves at once (`POST /api/cust/tiffin`); the server checks the subscriber is theirs, the
meal is due, the option is on the menu and the cutoff has not passed (IST). No choice = the first option.
**Tiffins left** = tiffins bought − meals served since the start (skipped meals, paused days, Sundays off and meals
after a stop are not counted; a meal counts once its choice time has passed).
Lists: `tiffinplans_v1`, `tiffinsubs_v1`, `tiffinmenu_v1`, `tiffinpicks_v1` (manager / billing write, chef reads; chef
can also set menus).

### 🎉 Party catering (optional, per outlet)
Settings → Extra businesses → **🎉 Party catering: On**. Records → **Catering** (Counter: 🎉 Party orders):
- **📖 Catering menu**: its own items, separate from the cafe menu: rate per plate / kg / piece / litre / tray, group,
  minimum order.
- **🎉 Orders**: customer, phone, event, guests, date and time, venue, items (per-plate items take the guest count;
  "Per plate × guests" updates them), extras (transport, service staff, utensils, packing), discount, notes. Shows
  the total and per-guest price. An advance can be taken when saving. Status: Enquiry → Confirmed → Food ready →
  Delivered → Settled (or Cancelled). Orders in the next 2 days are highlighted.
- **Money**: each payment received (advance, part payment, balance) is a sale on that day (cash / UPI). At settlement
  the balance is paid now or **put on udhaar** under the customer's name, so sales always add up to the order total.
- **📄 Quotation / bill PDF** to share on WhatsApp, and a **🍳 Prep list** per day (total of each item for the
  confirmed orders).

### 🏨 Hotel collab orders (optional, per outlet)
Settings → Extra businesses → **🏨 Hotel orders: On**. Records → **Hotels** (Counter: 🏨 Hotel order):
- **🤝 Hotels & rates**: each hotel has its own rates: a discount % on the cafe menu, its own price for any dish, extra
  dishes only for that hotel, and "only the listed dishes" (a separate hotel menu). Payment: on account (monthly) or
  with each order.
- **🏨 Orders**: tap the hotel, room / guest, tap dishes (hotel prices, menu price struck out). **Send to kitchen**
  makes a bill (on the hotel's account = udhaar under the hotel's name, or cash / UPI), a delivery ticket on Live
  orders and the dish counts for stock. A same-day order can be cancelled (the bill is removed and kept as a cancel
  record).
- **🧾 Statements**: per month, each hotel's orders and total, what is due now, and a **statement PDF** with every
  order and payment. Hotel payments are recorded as usual udhaar payments.

### 🏷️ Billing style per outlet (set once in Settings)
Counter → **⚙️ Settings** → **Billing style · बिलिंग का तरीका** (owner / partner / manager) fixes how **every phone of
that outlet** bills (`settings.serviceStyle`). The Counter never switches style by itself and there is no switch on the
Counter any more.
- **Standard** (not chosen yet — how outlets worked before): each order picks dine-in / takeaway / delivery; the
  waiter-alert choice stays as it was.
- **☕ Cafe — self service**: rush hour token billing below is the normal Counter. No tables or waiter alerts.
  For a single delivery / Zomato / Swiggy bill tap it under **Other order**; after that bill (or **← Back to tokens**)
  the Counter is back on tokens.
- **🍽️ Restaurant — waiters at the tables**: Dine-in → pick a table (indoor / outdoor, Settings → Edit tables) →
  send to the kitchen; waiter alerts on. **A table can hold more than one bill at the same time** (tick in Settings,
  on by default for restaurants; `settings.multiBill`): tapping a table that has a bill asks *Add to Bill 1 / + New bill*,
  the tile shows "2 bills · ₹total" and the bills read "Table 4 · Bill 2" in kitchen tickets and Today's bills.
  Each bill is paid on its own.

### ⚡ Rush hour mode (fast billing with tokens)
The Counter shows no "Rush hour" banner: just the Dine-in / Takeaway buttons, Other order, the open tokens and
Pay now / Pay later.
The Counter of a **Cafe** outlet (Billing style above). The counter skips the order steps (no order type, tables,
kitchen tickets or waiter jobs):
- **🍽️ Dine-in / 🛍️ Takeaway** buttons in the rush bar (remembered on the phone, Dine-in by default) set the order
  type saved on each rush bill; Pay later tokens keep the choice made when they were opened.
- Tap the items, then **💳 Pay now ➜**: payment is taken at once and the done screen shows a big **Token N** to call
  out when the food is ready.
- Or tap **⏸️ Pay later**: the items are saved as an open token for customers who pay after eating. The token
  screen shows the outlet's tables grouped **🏠 Indoor / ⛱️ Outdoor** (Settings → Edit tables; owner / manager can open
  it right there): one tap puts the table on the token, and tables that already have an open token show "Token N".
  An optional **comment** (blue shirt, 2 people, no onion) goes after the table; the last few comments are offered
  as chips, so usually nothing is typed. The token reads "Garden 1 · blue shirt". Open tokens show as chips above the menu (Token N · name · ₹ · minutes) on every
  phone of the outlet. Tap one to add more items (**Save token**) or to bill it when the customer leaves.
- **❌ Cancel token** (customer left / wrong or duplicate token): tap the token, then Cancel token on the bill or
  in the token bar. No bill is made. Who cancelled, when, why and the items are kept (`checks` kind `tokenvoid`) and
  listed in **Today's bills**; many cancels by one person in a week show in the owner's alerts. The number is not reused.
- Token numbers run in one series per day for Pay now and Pay later. The token is saved on the bill
  (`order.token`, `order.rush`) so sales and reports work as usual.
- Kitchen screens never show rush tokens. If the billing style is changed later, open tokens stay
  until they are billed.

### 🅿️ Parking and 🛍️ General store (optional, per outlet)
Both are **off by default**; Counter → ⚙️ Settings → **Extra businesses** switches each on for that outlet
(`settings.parkingOn` / `storeOn`). When on, Records gets a Parking / Store tab, the Counter a 🅿️ / 🛍️ button, and
the Dashboard an **Other businesses** card. Neither is mixed into cafe sales or food cost.
- **Parking shares the cafe's account:** parking charges count in cafe profit as other income, parking cash in the
  counter's expected cash and parking UPI in the bank check. At closing, the counter cash count shows **🅿️ Parking
  cash** on its own line and a **Separate at closing** box: parking cash to keep aside, the cafe's share of the cash
  counted, and today's UPI split cafe / parking.
- **The general store has its own account:** its cash and UPI never enter the cafe counter, cafe bank check or cafe
  profit. Store → **💰 Money** shows the store drawer's expected cash and the store bank (from its own opening
  balances, cash / UPI bills, stock paid, and money moves: cash taken out, deposited to / withdrawn from the store
  bank, paid from the store bank), a **closing count** (staff can count; shows ✔ or the difference) and recent counts. A **Parking** and a **General store** switch are in Logins → What each role can use.

**Parking** (`parking_v1`): **Vehicle in** — type (🚌 Bus, 🚚 Truck, 🚛 Large container truck, 🛻 Tempo, 🚗 Car, 🏍️ Bike, each
with its **rate per night**, editable), vehicle number, driver and phone, **driver ID** (driving licence or Aadhaar number — **required for bus, truck and
container**, together with the driver's name and 10-digit phone, unless a licence / Aadhaar photo is added; Aadhaar must
be 12 digits and lists show only its last 4), diesel level, what is **left with us** (🔑 key,
🛞 stepney, 🔋 battery, ⛺ tirpal, papers, tools, anything else) and an optional advance; **📷 vehicle photos** (front, number plate, damage) and **📄 document photos** (RC,
driving licence, Aadhaar / ID, insurance, permit, other) — taken with the camera, shown as thumbnails (tap for full
screen), kept in photo storage like bill photos (`pics` on the parking entry). Charged **per night**: every
midnight the vehicle stays over is one night (a stay inside one day = 1 night; Mon evening → Thu morning = 3 nights).
**One night free per stay** when the driver stays in the vehicle / eats here: marked by **🍽️ Driver ate here today**,
a day tapped in the stay calendar, a linked counter meal bill, or the **🛏️ Driver stayed in the vehicle** tick at
check-out. Parking rates → "Free nights per stay" changes the limit (default 1; 0 = every such night free). Parked
vehicles show nights, free nights, amount, paid and due. **🗑️ Delete** (at the bottom of a parking entry) removes a wrong or test entry: anyone who can
park vehicles can delete one still parked; one that has left can be deleted by the owner / manager only. Its payments
leave the parking money (cash count, bank) for those days, and a record (vehicle, dates, amount, who) is kept. **Check out** shows the bill, needs every belonging ticked as given back, and takes the payment
(cash / UPI). Recently left vehicles keep their history.
The form follows the paper parking slip (नाम, आधार, मो., गाड़ी नं., डीज़ल, बैटरी, स्टेपनी, जैक, तिरपाल, पार्किंग,
ड्राइवर साइन): **counts** for battery / stepney / jack / tirpal / papers / tools (✗ = none), **🔑 key with us or
driver kept it**, diesel as a preset (लाल पर, लाल से थोड़ा ऊपर, ¼ … full) or **in words** (e.g. "17 अंगुली"), the
**agreed rate per night** (filled from the vehicle type, can be changed per vehicle), and the **driver's signature**
drawn on the screen (required for bus / truck; kept as a photo). Each stay gets a slip number; **🧾 Parking slip
(PDF)** (on the vehicle and at check-out) prints the same slip in Hindi + English with the signature, Aadhaar masked
to its last 4 digits, and at check-out the nights, free nights, total and paid.

**Driver meal waivers, linked to bills and the calendar:** in the Counter's bill, **🅿️ Parked driver's meal? ·
ड्राइवर का खाना** picks a parked vehicle; saving the bill links it to that stay and makes **that day free** when the bill
is at least the minimum set in Parking → Rates (🍽️ minimum meal bill; 0 = any meal), and the bill-saved screen says
so. **📅 Days** on a parked vehicle (and **Stay calendar** on its page) shows every day of the stay as 💰 charged or
🍽️ free with the meal bill amount; tap a day to switch it (until check-out), with days so far, free days, amount
charged and meals billed. The app **Calendar** day page has a **🅿️ Parking** card: vehicles parked that day (tap
one for its stay calendar), free days given and their value, and money collected.

**General store** (`storeitems_v1`, `storesales_v1`, `storebuys_v1`): **🧾 Bill** (tap items, Cash / UPI, separate bill
numbers), **📦 Stock** (items with buying and selling price, margin %, stock, reorder level, supplier; "stock now"
records a physical count), **📝 Order list** (items at reorder level, quantity to order, grouped by supplier, share on
WhatsApp), **🛒 Buy stock** (supplier bill; updates stock and the latest buying price) and **📊 Margins** (month sales,
profit, margin, profit by item, **low-margin items** under a set % — default 10%). Store items to reorder appear under
Needs attention. Billing logins can bill and see stock but not buy stock.

### House rent per month
House rent allowance can differ month to month. In the staff form choose **House rent is given: Every month** (switch it
off for any month) or **Only in months I switch on**. Each salary card (Staff → Salary) shows **🏠 House rent · month:
Given ₹X / Not given** — one tap changes that month only; other months are untouched. Typing a different amount in
**Edit month** gives rent at that amount for the month. Managers can't see or change these pay settings.

### Purchase categories
Grouped in the purchase form (older entries keep their category):
- **Food ingredients**: Dairy · Vegetables & fruits · Meat, chicken & eggs · Grocery & staples · Oil & ghee · Spices &
  masala · Sauces, syrups & spreads · Bakery · Frozen & ready-to-cook · Tea, coffee & drink ingredients
- **For resale**: Cold drinks & bottled water
- **Packaging**: Packaging (boxes, containers, bags, foil) · Disposables (cups, plates, spoons, straws, tissues)
- **Running the cafe (not food cost)**: Gas (LPG) · Drinking water jars · Cleaning & hygiene · Kitchen tools · Repairs &
  maintenance material · Stationery & printing · Other cafe-use supplies — all kept out of food cost
- Other

Typing an item's name picks its category as you type (onion / pyaaj / kanda / प्याज़ → Vegetables & fruits, milk /
doodh / Amul / दूध → Dairy, Harpic → Cleaning, Roohafza → Sauces, syrups & spreads). Hinglish spellings and Hindi
words are understood. An earlier purchase decides only when its category was picked by hand or is specific — an old
"Other" (or a broad old Grocery / Cafe use supplies) gives way to what the name says. A category chosen by hand is
kept (saved as `catPicked`). On save, a line still on a vague category gets the one its name points to. Notes and
purchase orders use the same rules.

**Old entries:** once, after the data loads on a phone that can change purchases, purchases under "Other" (or Grocery /
Cafe use supplies when the name clearly says something else, e.g. onion) are moved to the category their name points
to; hand-picked ones and delivery charges are never changed. Nothing pops up; Records → Purchases says how many were sorted and offers
**Undo** for 7 days (undone entries are then kept as they were).

### Launch readiness (Step 8)
- **🚀 Get your cafe ready** (Dashboard, owner / partners): a 12-step setup checklist that ticks itself as things
  get done (menu, photos, recipes, stock, staff, tables, UPI, opening cash, bills); logins, PIN and printed menu are
  ticked by hand. **Go** opens the right screen; **Hide** leaves a one-line reminder.
- **हिंदी / English** switch at the top (per phone): tabs, headings, buttons and common words in Hindi; anything not
  in the word list stays English. Dropdown choices, inputs and saved data are never changed.
  **Dish and stock names in Hindi:** in हिंदी mode the Counter tiles and categories, bills, Live orders, packing
  lists, Menu and Kitchen show each item's Hindi name big with the English name small underneath. A saved "Name in
  Hindi" always wins; without one an automatic name is shown (`autoHindi`: a list of ~300 food words — Tea → चाय,
  Boiled Eggs → उबले अंडे — and spelling by sound for the rest). **Records → Menu → अ Hindi names** lists every dish
  and stock item with its suggested name to check, correct and save in one go (✨ Better names with AI when the
  server has the AI: it sends the names shown to the AI, which returns the Hindi name staff would actually say for
  each — e.g. Kala Khatta → काला खट्टा — filled into the boxes to check before Save; needs internet). Saved names show
  on every phone, also in English mode.
- **अ Hinglish → हिंदी**: type a Hindi name in English letters and get Devanagari — under "Name in Hindi" in the dish
  form, the stock item form and zones (an empty box takes the English name), and in the Hindi names sheet (one
  button for every box typed in English letters; a box also converts when you leave it). "aloo pyaaj paratha (tel)"
  → आलू प्याज पराठा (तेल). It uses ~150 common Hinglish kitchen words (tel, desi, lal, meetha, pani, wala…), then the
  food list and spelling by sound; Hindi already typed stays. Works offline.
- **Privacy policy** (`/privacy.html`, written to the DPDP Act 2023) and **Terms of use** (`/terms.html`), linked from
  the sign-in screen and the customer page. The app listing (manifest) has a description and categories.
- **Error monitoring**: errors on any signed-in phone (staff or customer) are sent to the server (up to 5 per
  session) and kept (last 300); owner / partners see them in Activity → **⚠️ App errors on phones**.
- **Tests in the repo**: `tests/*.cjs` (Playwright) with `bash tests/run.sh` (fresh local server per suite); the
  **Tests** GitHub workflow runs them on work branches and pull requests. Suites that need the cafe's real menu file
  skip themselves (business data stays out of the repo).
- **LAUNCH.md**: your own domain on Cloudflare, Play Store listing (PWABuilder / Trusted Web Activity, asset links,
  data-safety answers), and a pre-opening checklist.

### Counter: picture billing (Step 6)
The **Counter** tab (first in the bottom bar; the billing login opens on it) is made for staff who read little.
- Big photo tiles (or a food picture when a dish has no photo), the Hindi name, the veg / non-veg mark and the
  price. The Counter opens on **📋 All items**: every dish, under section headings in the menu's order (see Menu
  order). Then one button per menu section, and **⭐ Most sold** (last 30 days) at the end. Tap a picture to add it;
  the small − takes one off.
- The chosen section (e.g. Paratha, Coolers) **stays chosen**: adding items, a sync from another phone, a reload or
  the app coming back keep it, and the section strip stays scrolled to it (it no longer jumps back to Most sold). The
  strip stays pinned under the top bar while scrolling the dishes. Only if every dish in that section is switched off
  does it show All items, and it returns to the section when they are back.
- **Who made each bill** (owner / partners only): every new bill is stamped with the login that made it — the server
  stamps counter and manager logins itself, so it can't be changed from the phone; bills already there are never
  re-stamped (and only bills dated today / yesterday are stamped). The name shown is the staff member linked to that
  login (App login), else the login's name. Shown as **🧾 Billed by** on Today's bills, when a bill is opened and in
  Records → Sales, with a **Bills by staff** summary (bills, amount, udhaar and discounts per person). Counter staff
  don't see it. Bills from before this show "not recorded".
- **📄 Bill PDF for every login** (counter staff too): **Last bill PDF · #N** on the Counter, **Bill PDF** on each bill
  in Today's bills, and on the done screen after billing (touching that screen keeps it open instead of closing).
- **✏️ Edit bill** (owner / partners only, Today's bills → Edit): fix a wrong bill made by mistake — change
  quantities, remove or add items, change Paid by (Cash / UPI / Card / Udhaar / Split, with the udhaar name). A
  reason is required (Wrong item, Wrong quantity, Wrong payment mode, Customer changed the order, Wrong price, or
  typed). The bill number, date, time and **who billed it** stay. Every edit is kept on the bill (`edits`: who edited,
  when, why, items / amount / payment before and after) and in checks (`kind:"billedit"`). Today's bills shows
  "✏️ Edited by … · reason · Before: …" on the bill (staff see it too) and "Bill N edited · ₹110 → ₹70" in the day
  summary. Dish counts follow the edit. Changing a counter bill in Records → Sales is recorded the same way.
- **📒 Udhaar** (Counter → 📒 Udhaar, or Records → Udhaar): one board for udhaar. **To collect**: total, number of
  people, and by age (0–7, 8–30, 31–60, over 60 days). Each person: amount due, **since** when (payments clear the
  oldest bills first, so it is the oldest bill not yet paid), days (amber over 30, red over 60), unpaid bills, last
  payment and phone, with **💵 Payment received**, **📲 Remind** (WhatsApp, with the amount, date and the cafe's UPI
  ID) and **Open**. Udhaar under a name with no customer record (hotel orders, a name typed at the counter) is listed
  too, with **+ Add to customers** to take payments. Sort: biggest, oldest, A–Z. **We owe** (owner / manager): vendor
  bills bought on credit, by vendor, since when. Counter logins see the board but not what the cafe owes vendors.
- **Bill ➜** shows the order with large + / − buttons and the total in big numbers, and can say the total aloud in
  Hindi (🔊 turns the voice on / off on that phone).
- Pay with pictures: **💵 Cash** (tap the notes the customer gave, it shows the change to give back), **📱 UPI**
  (a QR code with the amount filled in) or **📒 Udhaar** (tap a known name or type a new one).
- **UPI setup** (Counter → ⚙️ Settings, owner / manager): type the UPI ID, or tap **📷 Upload the shop's UPI QR
  photo** (camera or gallery). The app reads the UPI ID and name from the QR — `upi://` codes and Bharat QR (EMV) —
  using the phone's barcode reader or the bundled jsQR (`public/vendor/jsqr`, Apache-2.0). The photo is kept
  (`settings.upiQrPhoto`): if no UPI ID could be read, the UPI pay screen shows that photo and the amount for the
  customer to type.
- Each bill is saved as one sale with its items and bill number, and its plates go straight into the dish counts,
  so stock and the forecast need no separate tally. Quick tally and typed counts now only add plates sold
  without a bill.
- **🏷️ Discount** on the bill: saved offers (e.g. "Hospital staff 15%"), quick 5% / 10% / ₹10 / ₹20, or any
  amount / % with a reason. The sale is saved at the discounted amount, with the original bill, the discount and
  its reason kept on it. A billing login can give at most the limit set under **⚙️ UPI & discounts** (default 10%)
  by itself; saved offers, which only owner / manager can create, have no limit.
- **Today's bills**: every bill with time, items and payment, totals by Cash / UPI / Udhaar, share on WhatsApp, and
  **Cancel bill** (also removes its plates), and the total discount given that day. In Sales lists, a day's counter bills show as one row; tap it to see them.
- **🔠 Big & simple** (per phone, for older staff): larger text and buttons everywhere, two big tiles per row,
  only the Hindi name when there is one, fewer buttons.

## ⚡ Speed
One re-draw used to work out every stock level, purchase price and plate forecast many times over (Dashboard, Stock,
Menu, Kitchen, alerts), and it slowed down as the books grew. These figures are now worked out once per re-draw
(`memoCalc` in `public/index.html`): stock used is indexed by ingredient, purchases by ingredient, plates by day and
dish, and name words are cached. The cache is dropped on every save, every update from the cloud and at the start of
every re-draw, so figures always follow the data. With four months of a busy cafe a full re-draw went from about
1.5–2.9 s to about 0.13 s and the first screen from about 1.7 s to 0.6 s (desktop; phones are slower but gain the
same). `tests/perf.cjs` guards this.

**Forms keep their place.** The purchase form re-draws when an item is added or removed or who paid changes; it now
stays where you are (only a freshly opened form starts at the top), and **+ Add another item** puts the cursor in
the new item's name. The asset form does the same when its dropdowns change. `tests/billform.cjs`.

**Photos.** Counter tiles, the menu list and the customer page show a small copy of each dish photo (240 px, about
10–15 KB instead of 50–100 KB); the dish card still opens the full photo. The small copy is saved with every new
photo (`m.thumb`, `m.thumbFor` = the photo it was made from, so a new photo never shows an old small copy); dishes
with older photos get theirs in the background from a phone that can edit the menu. The offline helper (`sw.js`)
keeps every photo opened once (photos never change once saved), so they show at once next time and offline; up to
800 are kept, and they are cleared on sign-out or when another login uses the phone. `tests/thumbs.cjs`.
