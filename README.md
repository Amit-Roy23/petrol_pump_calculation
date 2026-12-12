# Petrol Pump Daily Sales & Collection Software

A production-grade forecourt daily sales and collection management platform built to replace physical station notebook accounting sheets with precision financial and meter calculation.

---

## Architecture Overview

- **Monorepo:** Turborepo + pnpm workspaces + TypeScript (strict mode)
- **Backend API (`apps/api`):** Node.js 22, Express, Mongoose 8, JWT auth (access + rotating refresh tokens), role-based access control, in-memory replica set testing with MongoDB Memory Server.
- **Shared Package (`packages/shared`):** Zod schemas, TypeScript enums, Indian currency & number formatters, integer milli-unit and paise helpers, and a single source of truth **Calculation Engine** (`packages/shared/src/calc/`).
- **Web App (`apps/web`) — "Fuel Ledger":** React 19, Vite, TailwindCSS. The complete daily calculation app. See *Web App* below.
- **Vercel API (`api/`):** Serverless functions (`/api/health`, `/api/login`, `/api/data`) that store the web app's data in MongoDB. The web app and API deploy together as **one Vercel project** — see *Deploy on Vercel*.
- **Mobile Forecourt App (`apps/mobile`):** React Native, Expo SDK 52, Expo Router, `eas.json` preview profile configured for direct Android `.apk` builds.
- **Shared Config (`packages/config`):** Base, Node, and React tsconfig presets.

---

## Core Financial & Business Rules

1. **No JavaScript Floating-Point Drift:**
   - Meter readings stored as integer thousandths (milli-units: `2127209.495` → `2127209495`).
   - Rates and amounts stored as integer paise (₹`100.45` → `10045`).
   - Pure arbitrary-precision math using Decimal.js with exact Indian numbering format (`12,231.79`, `1,23,456.00`).
2. **Client Notebook Rounding Rule:**
   - Litres per nozzle = `closing - opening - testingLitres`, rounded to 2 decimals.
   - Product litres = sum of nozzle litres.
   - Product amount = `truncate(litres * rate, 2)` by default (configurable per station to `ROUND_HALF_UP`).
3. **Reconciliation & Denomination Balancing:**
   - Total Collected = `Cash + Online (P.T.M / UPI) + Card + Due (Credit)`.
   - Attendant Short/Excess = `Total Collected - Total Sale Amount`.
   - Day Closing Denominations (`500 × 92 + 200 × 35 + 100 × 133 + 20 × 6 + 10 × 4 = 66,460.00`) directly balances against sheet cash and adjustments.

---

## Real Client Seed Data (19/06/2026)

- **Product A (Petrol):** ₹100.45 / L
- **Product B:** ₹114.15 / L
- **Machine 219 (Dispenser 1):**
  - Product A: 121.77 L = ₹12,231.79
  - Product B: 139.40 L = ₹15,912.51
  - Sheet Total: ₹28,144.30
  - Collections: Cash ₹22,525.00 + Online ₹5,282.00 + Card ₹333.00 = ₹28,140.00 → **Short ₹4.30**
- **Machine 285 (Dispenser 2):**
  - Product A: 481.82 L = ₹48,398.81
  - Product B: 111.43 L = ₹12,719.73
  - Sheet Total: ₹61,118.54
  - Collections: Cash ₹43,885.00 + Online ₹5,775.00 + Due ₹11,451.00 = ₹61,111.00 → **Short ₹7.54**
- **Day Closing:**
  - Online Total: ₹11,057.00
  - Expected Cash: ₹43,885.00 + ₹22,525.00 + ₹50.00 (Other) = ₹66,460.00
  - Denomination Count: ₹66,460.00 → **Cash Difference: ₹0.00 (Balanced)**

---

## Web App (`apps/web`)

The web app replaces the notebook page directly. Deployed on Vercel, it stores data in MongoDB and syncs across devices (see *Deploy on Vercel*). Run without a backend, it works fully on one device (localStorage), with JSON backup/restore.

| Screen | What it does |
|---|---|
| **Today** | Day's total sale in a dispenser-style display, petrol/diesel litres, collected, short/excess per machine, cash-in-drawer check, outstanding dues, last 7 days. |
| **Meter Sheet** | One tab per machine (219, 285 …). Each nozzle: opening (auto-carried from yesterday's closing), closing, optional test litres → litres. Per product `litres × rate = amount` (notebook rounding), machine total. Collections: cash, P.T.M/UPI slips, card slips, due (credit) per customer, remark. Live short/excess. Lock a finished day. Print. |
| **Login & Staff admin** | One login page with **Admin** (owner password → full app), **Manager** (mobile + PIN of a team member whose role is *Manager* → the ledger without Settings, Staff & logins, deleting days or unlocking a locked day; the server enforces this and never sends PIN hashes to a manager) and **Staff** (mobile + PIN → punch screen) tabs. The role is set in Staff & logins → edit. **Staff & logins** (sidebar / header icon, shared by Petrol, LPG and Wine): add / edit / delete staff, choose the parts they work in (one or more), set mobile + PIN, active switch, login status, filters, and the punch register with a part filter. Staff in several parts pick where they're working when punching in. |
| **Staff punch in / out** | Staff open **…/#/punch** on their phone and log in with their mobile number + a PIN the owner sets (Staff → edit worker). Punch in/out needs a **selfie** (front camera, stamped with name, time and GPS) and the phone's **location**; the server records its own time, the distance from the pump (Settings → *Staff punch-in location*) and whether it was at the pump. A staff login never sees the owner's ledger (it can't use `/api/data`). The owner's **Punch in / out register** (Staff page) shows photos, times, map links, hours worked, forgotten punch-outs, per-staff totals and CSV. Stored in MongoDB collections `attendance` and `attendance_photos` (~40 KB per photo). |
| **Staff "My shift" (petrol)** | Petrol staff get a **My shift** tab next to Punch. They pick their machine and shift (Morning / Evening / Night) and press **Start shift**; opening readings are carried forward automatically and can't be changed. They enter closing readings and test litres (live litres × rate and shift total), cash, P.T.M/UPI, card, PPM/PPS, dues (customer names only; new names are added to Dues), expenses paid from cash and a remark, and see their own short / excess live. Changes auto-save; **Submit & close shift** locks it (only the owner can change it after). Server rules: only their own shift, only today / yesterday, not on locked days; other workers' shifts come without money, customers without balances. The owner sees the shift live on the Meter Sheet with *Filled in by staff* / *Submitted by Ramesh · 2:02 pm*, can correct anything, and an owner device with an older copy never overwrites a newer staff save. **Hand-over:** the reading between two shifts is one number – a shift opens at the previous worker's closing; if they left without entering it, the next worker reads the meter and that reading becomes the previous worker's closing too (it is then locked for them). Next day's openings come from the last shift actually worked; a missing closing is never replaced by an older reading, so no litre is counted twice. |
| **Shift money & shift end** | Same on the owner's Meter Sheet and the staff *My shift* screen. **Note count** next to the cash: count ₹2000…₹1 + coins and the total becomes the cash handed over. **P.T.M time** (start – end of the P.T.M batch). **UFILL** is a payment method next to PPM / PPS (added once to older stations; it can be switched off in Settings). **Other cash in** – cash taken that is not fuel sale (lube, change from office…); it adds to the cash the attendant must hand over. **Due → Deposit received** – a credit customer pays now (cash or P.T.M); it lowers their due, and anything above the due shows as **Advance** on the Dues page and is adjusted against later dues. Cash to hand over = sale + other cash in + deposits − P.T.M/UPI − card − PPM/PPS/UFILL − dues given − expenses paid. **End shift / Submit & close shift** opens a closing screen like Day Closing (sale lines, cash that should be in hand, note count, short/excess) and locks the shift; the owner or a manager can *Reopen shift*. |
| **Fuel stock (tank)** | On the Meter Sheet (owner and manager): petrol / diesel stock = opening + received − sold on the meters (test litres go back to the tank) = stock now, carried from day to day. **Stock entry** records a tanker delivery: invoice no., invoice amount and litres per product. **Set opening stock (dip)** sets the litres in the tanks by hand – to start, or to correct after a dip reading. Staff see **Today's stock** (litres only, never invoice amounts) at the top of *My shift*, going down live as they enter readings; the server works out the carried stock with the same rule. |
| **Day balance** | Day Closing lists the cash of every shift (machine · shift · worker) and the total shift cash, the other cash in and **today's other amount / cost** paid from the office cash, then **Today's total balance** = counted cash (or expected cash if not counted) − **today bank** (cash deposited, one line per slip). |
| **LPG TV in / TV return** | Each new connection / TV in entry has a cylinder count: those full cylinders leave stock. Each TV return / TV out has a count too: those cylinders come back into empty stock. Amounts can be edited on the row (entries from the godown keeper arrive with no amount for the office to price). Cylinders: Domestic 14.2 kg, Domestic 5 kg, Commercial 19 kg, **FTL 5 kg**, **Zip lite 10 kg** (set its refill rate in Settings). |
| **Logins** | Admin (password), Manager, Staff, **Godown** and **Delivery** (mobile + PIN). Godown keeper (LPG only): punch plus the cylinder stock screen – received, empty / defective sent, TV in and TV out counts – never money. Delivery boy (LPG only): punch, the delivery trip register (with oil slips) and **Activity**. The godown keeper also gets an **Activity** tab and the SQC / IN-OUT register photos on the stock screen. Wine staff log in on the Staff tab (punch); a wine manager logs in on the Manager tab and sees the wine sheet with the balance sheet. A manager only sees the businesses ticked on their record and the team is view-only for them. |
| **Staff per business** | Staff & logins shows one business at a time (petrol, LPG or wine) with its own counts and punch register – never all staff together. |
| **Cleaning work** | Petrol staff get a *Cleaning* tab: pick the job (watering the driveway, watering the garden, cleaning dirt on the driveway, dusting on the driveway, cleaning the toilet, cleaning the salesroom, cleaning the bedding), take a **before photo** to start it and an **after photo** when it's done. The owner and petrol managers see both photos in the *Cleaning work register* on the Staff page. |
| **Delivery trips** | The delivery boys' notebook. **Start a trip** when the vehicle is loaded: date and time are stamped by the server, vehicle number, driver, helper boy, kilometre at start (pre-filled from the vehicle's last reading) and full cylinders OUT per type (14.2 / 19 / 5 / FTL / Zip lite). **Close the trip** when it comes back: full and empty cylinders IN per type, kilometre at end and a finger **signature**. Sale = out full − in full; km driven = end − start; total sale should come back as the same number of empties – if any type doesn't match, the trip can't be closed without writing the reason (shown in the owner's register). One open trip per delivery boy; the loading can be corrected until it is closed. The owner and LPG managers see every trip on the LPG sheet (signature, totals per cylinder, trips' sales compared with the refills in (A)) and can correct one; only the owner deletes. The godown keeper sees the day's trips read-only. Trips are a register only – they never move godown stock (refill entries already do). |
| **Activities (LPG)** | Same before / after photo flow as petrol cleaning. Delivery boy: car washing, car cleaning. Godown keeper: godown cleaning, cylinder weight check for customer, O-ring / valve checking. Every list (petrol too) ends with **Other** – the staff member must write what they did. The owner and LPG managers see them in the *LPG activity register* on the LPG sheet. |
| **Oil slips (delivery)** | Trips tab → *Oil purchase*: amount, vehicle no. and a photo of the slip; date and time are automatic. The office sees every slip (photo, amount, who) on the LPG sheet and taps **Add to cost (D)** to put it into today's cost; a slip already in cost can't be deleted by the delivery boy. |
| **Godown register photos** | Stock tab → photo of today's **SQC register** and **IN / OUT register** page (more pages allowed). Shown on the LPG sheet with counts. |
| **Lubricants & gift soap (petrol)** | Settings → *Lubricants & gift soap*: items with price and opening stock, plus soap opening stock. In the shift (staff and owner): pick lubricant, qty → amount (price × qty, editable) with live stock and a *Total sell + amount* line; the money is inside the shift cash, so it is added to the cash to hand over and is not counted as fuel sale. **Gift**: car no., the customer's oil amount and soaps given – free, it only lowers soap stock. Day Closing shows the stock table: opening + received (typed there) − sold / given = closing, carried to the next day. |
| **Wine balance sheet** | On the Wine sheet (owner and wine manager): **Cash** in hand = counted (or expected) cash − cash deposited in bank; **Bank** = deposits (one line per slip) + UPI + card; **Total balance** = cash + bank. Depositing only moves money from cash to bank. |
| **Shifts & Staff** | Each machine's day can have 2–3 worker shifts (Meter Sheet → *Add shift*). Each shift has its own worker, timing, readings, money and short/excess; a shift's closing reading becomes the next shift's opening automatically. The **Staff** page shows who is on duty, a monthly attendance grid (shifts per day, litres, short/excess per worker), shift history and CSV export. Shift timings are set in Settings. |
| **LPG business** | Switch **Petrol ⇄ LPG** at the top. The LPG daily sheet follows the client's printed form: Refilling (A), Product sale (B: oven, hose, DPR…), New connection / TV in (C), TV return refunds and Cost (D). Enter qty × rate plus PhonePe and due amounts – cash is calculated. Summary: final amount (A+B+C−TV−D), online (a+b+c), cash (d+e+f), due, net cash in hand, current/EDFS account amounts and final balance. Cylinder stock (full/empty/defective per type) carries forward day to day. LPG reports with CSV. LPG days sync to MongoDB collection `lpg_days`. |
| **Wine shop** | Third option in the business switch. **Sell (counter)**: tap brands to build a bill, choose Cash / UPI / Card / Due (name required), see change to return, complete the sale – stock goes down immediately; today's bills list with cancel + undo. Bills feed the day-end totals and payment split; a later closing count flags bottles gone without a bill. **Wine Sheet**: brand-wise stock register – opening stock carried from yesterday, type received, broken and the closing count; sold = opening + received − broken − closing and amount = sold × MRP. Money: UPI and card slips, due given, expenses, cash that should be in hand, cash counted and short/excess, plus gross profit when purchase prices are set. **Brands & Stock**: add / edit / delete brands (bill name, size, category dropdown, MRP, purchase price, first-day stock), current stock, stock value, low-stock alerts, and **Receive stock (new invoice)** – invoice no., supplier and bottles per brand ("4x12" for cases) that add on top of the existing stock. The sheet opens with a **day-end sale** strip (total, cash / online / card / due) and ends with **What sold today**. **Wine Reports**: daily table, brand-wise sales, CSV. Wine days sync to MongoDB collection `wine_days`. |
| **Day Closing** | Note counter (₹2000…₹1 + coins) vs expected cash (machine cash + due received in cash + other cash − expenses). Other cash in and deposits taken during shifts are listed (they are already inside the shift cash). Total online (P.T.M). Day summary table per machine. |
| **Dues** | Credit customers with running balance (opening due + credit given on sheets − payments received), payment receipt (cash/online), deposits taken by attendants on the Meter Sheet, **Advance** when a customer has paid more than they owe, full ledger. **WhatsApp reminders**: a green WhatsApp button per customer (and *Remind all* to go through everyone who owes) opens WhatsApp with a ready message – balance, recent credit with dates, last payment, UPI ID and station contact – in English or Bengali; the number is checked/saved and the last reminder date is shown. Uses WhatsApp click-to-chat (no API key). |
| **Reports** | Date range (7d / 30d / month / all / custom), totals, daily sales chart, product share, day-wise table, CSV export, print. |
| **Settings** | Station name, products & default rates, machines & nozzles (any count, product per nozzle, starting reading), rounding rule, tolerance, English/বাংলা, light/dark/system theme, backup/restore, sample data, reset. |

Things that speed up entry or catch mistakes:

- Amount fields take notebook-style sums: `20000+2525` and `500x92` both work. In the P.T.M or card box, typing `1160+114+500` and pressing Enter adds three separate slips.
- Opening readings carry forward. If an opening doesn't match the previous closing you get a warning with one-click fix.
- A closing reading lower than the opening is flagged. So is any nozzle that shows more than 5,000 L in a day.
- Short/excess colours: green when it balances exactly, amber within the tolerance you set, red beyond it.
- Changing the rate on the latest day also updates the default rate for the days after it. Each day keeps its own rate history.
- Fully responsive: a side menu on desktop, a bottom tab bar on phones, and print-friendly pages.

```bash
pnpm --filter @petrolpump/web dev      # http://localhost:5173
pnpm --filter @petrolpump/web test     # notebook-page regression tests
pnpm --filter @petrolpump/web build    # static files in apps/web/dist (host anywhere)
```

On first launch choose **Explore with sample data** to load the two notebook pages from 19/06/2026 (Machine 219 short ₹4.30, Machine 285 short ₹7.54, cash drawer ₹66,460 balanced).

---

## Deploy on Vercel (frontend + backend in one project)

The repo root is the Vercel project. `vercel.json` builds the web app into static files and deploys `api/*.ts` as serverless functions on the same domain, so there's no CORS to configure and nothing else to host.

```
https://your-app.vercel.app/            → web app (apps/web/dist)
https://your-app.vercel.app/api/health  → status / configuration check
https://your-app.vercel.app/api/login   → POST { password } → token (30 days)
https://your-app.vercel.app/api/data    → GET snapshot / PUT changes (needs token)
```

**1. MongoDB Atlas**
- Create a free cluster and a database user.
- Under *Network Access*, allow `0.0.0.0/0`. Vercel functions don't have fixed IP addresses.
- Copy the connection string (`mongodb+srv://…`).

**2. Vercel project**
- *Add New → Project*, then import this GitHub repo.
- Leave **Root Directory** empty (the repo root) and **Framework Preset** as *Other*. Install, build and output settings come from `vercel.json`, so don't override them.
- Under *Environment Variables*, add:

| Name | Required | Value |
|---|---|---|
| `MONGODB_URI` | yes | Atlas connection string. `MONGO_URI` / `MONGO_URL` / `DATABASE_URL` also work. |
| `APP_PASSWORD` | yes | The password staff type to open the ledger. Changing it signs everyone out. |
| `MONGODB_DB` | no | Database name if it isn't in the URI (default `fuel_ledger`). |
| `AUTH_SECRET` | no | Separate secret for signing login tokens. |

- Click **Deploy**. If you add or change variables later, use *Redeploy*.

If a variable is missing, the site shows a "Server setup needed" page that names it. You can also open `/api/health`.

**How data works once deployed**
- Each device signs in once with `APP_PASSWORD`. All devices then share the same data.
- Edits upload in the background, under a second after you stop typing. A cloud icon shows *Synced / Saving… / Offline*.
- With no internet, entries are kept on the device and upload when the connection returns.
- Other devices pick up changes when the tab regains focus, and every 30 seconds.
- Language and theme are per-device settings. Everything else is shared.
- MongoDB layout: collection `days` holds one document per date. Collection `kv` holds `settings`, `customers`, `receipts` and a `meta` revision counter.
- *Settings → Download backup* still exports everything as JSON.

**Run the same thing locally**

```bash
# repo-root .env.local
APP_PASSWORD=dev-password
# MONGODB_URI=mongodb+srv://...   (omit to use an in-memory database)
```

```bash
pnpm --filter @petrolpump/web dev   # http://localhost:5173 — web app + /api
pnpm test:api                       # API tests
```

Without `APP_PASSWORD` in `.env.local`, the dev server runs the app in device-only mode, which is the original offline behaviour.

> The older Express API (`apps/api`) and the Expo app (`apps/mobile`) are not part of the Vercel deployment; `vercel.json` installs only the web app, the shared package and the root API dependencies.

---

## How to Run

### 1. Install Dependencies
```bash
pnpm install
```

### 2. Start Local MongoDB Replica Set (Docker)
```bash
docker compose up -d
```

### 3. Run Automated Tests
```bash
# Run shared calculation engine tests (all section 9 test cases)
pnpm --filter @petrolpump/shared test

# Run API foundation integration tests (including MongoDB transactions & seed verification)
pnpm --filter @petrolpump/api test
```

### 4. Seed Database with Real Notebook Data
```bash
pnpm seed
```

### 5. Start Development Servers
```bash
# Starts API server on port 5000 and Web frontend on port 5173
pnpm dev
```

---

## Open Questions & TODOs for Client Confirmation

- [ ] **Product B Identity:** Confirm if the second product (rate ₹114.15) is Diesel or Premium Petrol (seeded as "Product B", renameable in master).
- [ ] **Machine vs Attendant Numbers:** Confirm if "219" and "285" refer strictly to physical dispenser machines, or shift/attendant book identifiers.
- [ ] **Shift Frequency:** Confirm if sheets are closed strictly once per day or per shift (e.g., Morning/Evening).
- [ ] **Bank Settlement:** Confirm if card swipe amounts are reconciled with physical bank batch settlement slips later.
- [ ] **Tank Stock Tracking:** Confirm if dip reading / underground tank stock tracking is required in subsequent phases.

