# Veloft One

Accounting, ERP and CRM for **Veloft Private Limited**, the company that runs **Dukaan Express**. It keeps Veloft's own books and customer records, and it pulls Dukaan's shops, owners, dealers, riders and customers, plus its orders and payouts, so the marketplace shows up in Veloft's books automatically.

Stack (same as Dukaan Express): Next.js 16 (App Router, server actions, `proxy.ts`), Prisma 7 with `@prisma/adapter-pg`, PostgreSQL, Tailwind 4 with shadcn/ui (Radix), zod, exceljs and pdf-lib for exports, and vitest.

> This Next.js version differs from older releases: request APIs (`params`, `searchParams`, `cookies()`) are async, and middleware is now `src/proxy.ts`. Read `node_modules/next/dist/docs/` before changing framework-level code.

## Modules

| Area | Screens |
| --- | --- |
| **CRM** | Contacts & companies (one `Party` table shared with accounting), leads, a deals pipeline (Kanban by stage), and activities: notes, calls, meetings, tasks and follow-up reminders with due dates. The dashboard shows tasks that are due. |
| **Accounting** | Chart of accounts; a double-entry journal (manual, opening balances, void); GST sales invoices and purchase bills (CGST+SGST or IGST from the place of supply, with GSTIN validation, HSN/SAC and PDF invoices); credit and debit notes on sales and purchases (see below); receipts and payments allocated to invoices; expenses with input GST; bank reconciliation (CSV import, match or book); and account and party ledgers. |
| **Reports** | Trial balance, profit & loss, balance sheet, GST summary, receivables and payables with ageing, and ledgers. Each one exports to Excel and PDF. **GSTR-1** builds the month's return as a JSON file for the GST portal. |
| **ERP** | Items and stock (purchases add stock, sales remove it, plus adjustments); a fixed-asset register with straight-line depreciation; and departments / branches as cost centres. |
| **HRMS** | Employees (job, department, reporting line, personal and bank details, salary), departments with heads, attendance, leave, holidays and payroll. See below. |
| **Renewals** | Domains, hosting, SSL, email, software, cloud and licences with start date, renewal (expiry) date and cycle. Each shows the **time left** (for example "16 days left" or "Expired 3 days ago"), colour-coded by urgency, with a bar for how much of the current term is used. **Renew** moves the date on by one cycle from the expiry date and can book the payment as an expense, tagged with the renewal's project and vendor. The dashboard lists renewals that are due soon or expired, and **Reports → Renewals** exports the list. |
| **Projects** | Each business line (Dukaan Express, TentOs, …) is a project. Invoices, bills, expenses and synced postings are tagged with it; **project costing** shows revenue, direct cost, a revenue-share of shared company costs, overall cost and profit per project. A project's app can sync automatically (Dukaan's own feed, or the standard **project feed**, `docs/PROJECT-FEED.md`). |
| **Dukaan sync** | Sync status, "Sync now", posting settings and run history. |
| **Settings** | Company profile (printed on invoices), users, and access roles (see Access control). |

### Credit and debit notes

Notes live in the same table as invoices (`Invoice.docType` = `INVOICE`, `CREDIT_NOTE` or `DEBIT_NOTE`), each with its own number series: `CN/` and `DN/` for sales, `PCN/` and `PDN/` for notes received from vendors.

- A **credit note** posts the invoice entry reversed: it reduces income (or expense), output (or input) GST and the receivable (or payable), and puts returned stock back. When it names the original invoice, it is set off against that invoice's balance straight away; anything left over stays as open credit for the party (a negative balance in receivables/payables), to refund with a payment or keep.
- A **debit note** posts like an invoice and is paid like one.
- A reason is required. An invoice with live notes cannot be voided until the notes are; voiding a credit note undoes its set-off.

### GSTR-1

**Reports → GSTR-1** builds the month's return from sales invoices and notes and downloads it as JSON in the GSTN layout: `b2b`, `b2cl` (inter-state B2C above ₹1,00,000), `b2cs` (other B2C, net of their notes), `cdnr`, `cdnur`, `hsn` (split `hsn_b2b` / `hsn_b2c`) and `doc_issue`. The screen lists what to fix first: missing company GSTIN, invalid customer GSTINs (reported as B2C), lines without HSN/SAC, negative B2CS rows, and any difference between the documents' tax and the ledger's output tax (for example GST on Dukaan commission, which is not invoiced here). The file has not been checked against the GST portal's validator, so review each table after upload.

All money is stored as integer **paise**, and rates are stored in basis points. Every document posts a balanced journal entry, and every report reads only journal lines, so the trial balance always balances.

### HRMS

- **Employees** get their own login (role *Employee*), created from the employee's page. They sign in at the same address and see only **My workspace** (`/me`): check in and out, their month's attendance, leave balances, applying for and cancelling leave, payslips and changing their password. A staff login can also be linked to an employee record, keeping its role.
- **Attendance:** check-in and check-out times are recorded in IST. At check-out, a day with at least the full-day hours is *present*, otherwise a *half day*. A check-in after the start time plus grace is marked *late*. HR can mark or correct any day, or mark everyone without a record present or absent. The weekly off days, start time, grace and full-day hours are set under **Attendance → Attendance rules**.
- **Leave:** leave types each have a yearly allowance (calendar year; empty = no limit) and are paid or unpaid. Requests count working days only (weekly offs and holidays are skipped), can be half a day, can't overlap and can't exceed the balance including pending requests. HR approves or rejects them (a reason is required to reject). Employees can cancel a pending request, or approved leave that hasn't started.
- **Register and payroll:** the monthly register shows each day as present, half day, absent, paid or unpaid leave, holiday, weekly off, or *no record*. Loss of pay = unpaid leave + absences + half days + days before joining or after leaving. Days with no record are flagged, not deducted. Payroll reduces basic, HRA and allowances by loss of pay ÷ calendar days and works out PF on the basic actually paid. The payroll page previews each payslip before it is posted.
- Default leave types: Casual 12, Sick 12, Earned 15 (paid) and Loss of pay (unpaid, no limit).

### Access control

Each user has one **access role**, managed under **Settings → Access roles**. A role gives every screen (an *area*) **no access**, **view** or **edit** (edit includes view):

| Module | Areas |
| --- | --- |
| CRM | Contacts & companies, Leads, Deals pipeline, Tasks & follow-ups |
| Accounting | Sales invoices, Purchase bills, Receipts & payments, Expenses, Bank reconciliation, Journal & ledgers, Chart of accounts, Reports & GST returns |
| ERP | Items & inventory, Fixed assets, Projects & cost centres, Renewals |
| HRMS | Employees, Departments, Attendance, Leave & holidays, Payroll |
| System | Dukaan Express sync; Settings, users & access roles |

There are also two extra rights:

- **See everyone's leads, deals and tasks** (`crm.all`). Without it, a user sees only the leads and deals they own and the tasks assigned to them.
- **See salaries and bank details** (`hr.salaries`). This is needed for payroll. Without it, the salary fields, CTC and payslips are hidden, and saving an employee keeps the stored values.

The menu, the dashboard tiles, every page, every server action and the export/PDF APIs all check the role. A screen the user can't open sends them back to the dashboard with a note.

**Built-in roles** keep what each role could do before access roles existed:

| Role | Access |
| --- | --- |
| Owner / Admin | Everything. This is fixed. |
| Accountant | Edits Accounting and ERP; runs Dukaan sync and payroll; views CRM and HRMS |
| HR Manager | Edits HRMS except payroll, which it can only view; views CRM, Accounting and ERP |
| Sales | Edits CRM; views Accounting and ERP |
| Viewer | Views CRM, Accounting and ERP |
| Employee (self-service) | Only their own workspace (`/me`). This is fixed. |

**Ready-made roles** can be edited or deleted:

- **Head of Sales:** all of CRM for the whole team.
- **Sales Executive:** their own leads, deals and tasks.
- **Head of Accounts:** all of Accounting, plus payroll posting.
- **Accounts Executive:** invoices, bills, receipts and expenses.
- **Purchase & Stores:** purchase bills, items and assets.
- **Project Manager:** projects and renewals.

To start a new role from any existing one, use **Copy to a new role**.

**Designations.** A role can list designations (for example "HOD Sales"). When someone who manages settings gives an employee a login, the role for that employee's designation is suggested. HR users without settings access can only give self-service logins.

**Safeguards:**

- Only an owner can make someone an owner or change an owner's access.
- There must always be at least one active owner.
- You can't remove your own access to settings.
- A custom role still assigned to users can't be deleted.
- Changing a user's role, deactivating them or resetting their password signs them out everywhere.
- Changes to a role apply on the user's next page load.

**Managers and department heads** see a **My team** panel in their workspace. It shows today's attendance for their direct reports and the members of departments they head, and lets them approve or reject that team's leave. HR can still approve any leave.

## Local setup

The app needs Node 22 or later and PostgreSQL. On this machine, the Dukaan dev cluster on port **5433** is used (trust auth, user `postgres`).

```bash
cd D:\Personal\Metech-ERP
npm install
copy .env.example .env      # then fill JWT_SECRET, SECRETS_KEY, DUKAAN_API_KEY, CRON_SECRET (random 48-byte strings)
```

Create the databases once:

```bash
"C:\Program Files\PostgreSQL\16\bin\psql.exe" -h localhost -p 5433 -U postgres -c "create database metech_erp" -c "create database metech_erp_test"
```

Then apply the migrations, seed, and start the server:

```bash
npx prisma migrate deploy
npm run db:seed
npm run dev                 # http://localhost:3100
```

The seed creates the company, the chart of accounts (47 accounts, including the Dukaan ones), the pipeline stages, and three development users. Their emails and password are listed at the top of `prisma/seed.ts`. In production, set `SEED_OWNER_EMAIL` and `SEED_OWNER_PASSWORD` instead.

```bash
npm test          # unit + integration tests (uses TEST_DATABASE_URL)
npm run typecheck
npm run lint
npm run build
```

## Projects and project apps

- **Projects:** they are cost centres of kind *project*. The migration creates **Dukaan Express** (code `DUKAAN`, connector `DUKAAN`) and tags all past Dukaan postings with it. Add more projects (e.g. `TENTOS`) under **Projects**.
- **Departments and branches:** their costs count as shared costs.
- **Project costing** (**Reports → Project costing**, and the **Projects** page) works per period:
  - *Revenue* and *direct cost* come from journal lines tagged with the project.
  - *Shared costs* are untagged expenses plus department / branch costs. They are split across projects by revenue share, using exact paise so the parts add up.
  - *Overall cost* is direct cost plus the shared share. *Profit* is revenue minus overall cost.
  - Projects with no revenue take no share. If no project has revenue, shared costs stay unsplit and are shown as such.
- **App sync:**
  - A project's app connects with the **Veloft project feed v1** (`docs/PROJECT-FEED.md`): two read-only endpoints, `parties` and `events`, behind a service key.
  - The project page stores the URL and the key. The key is encrypted with `SECRETS_KEY`.
  - Sales invoices and notes keep the app's own numbers, so they appear in GSTR-1 as issued. Bills, payments and expenses are booked to the project's bank account.
  - Each event id is applied once (table `SyncEvent`). A run stops at the first event that can't be applied, and the next run retries from there.
- **Scheduled sync:** `POST /api/integrations/sync` (or the older `/api/integrations/dukaan/sync`) with `Authorization: Bearer $CRON_SECRET` syncs every active project that has a connector and scheduled sync switched on.

## Dukaan Express integration

```
 Dukaan Express (Next.js, Azure)                       Veloft One
 ───────────────────────────────                       ──────────
 GET /api/v1/integrations/erp/parties  ◄── pull ──  runDukaanSync()  → CRM parties (upsert)
 GET /api/v1/integrations/erp/events   ◄── pull ──                   → journal entries (once each)
     Authorization: Bearer ERP_API_KEY                 DUKAAN_API_KEY (same value)

 Admin shop / order / customer pages
   "Veloft One" button ───────────────────────────►  /link/dukaan/{shop|order|customer|owner|dealer|rider}/{id}
 ERP contact & journal pages
   "Open in Dukaan admin" ◄─────────────────────────  DUKAAN_BASE_URL + /admin/…
```

**Security.** The integration runs server to server only. Dukaan exposes two read-only feeds, protected by a scoped service key: `ERP_API_KEY` on the Dukaan side and `DUKAAN_API_KEY` here. The key is compared in constant time and the feeds are rate-limited. When the key is unset, the feeds are disabled (HTTP 503). The feeds never include bank account numbers, KYC documents or passwords. Use HTTPS in production.

**Feeds.** Both feeds are cursor-paged: `?after=<cursor>&limit=<1..500>` returns `{ data: { items, nextCursor, hasMore } }`. The cursor is opaque and stores a (timestamp, id) position for each source, and the ERP saves it after every page.

- `parties` returns shops, shop owners, dealers, riders and customers. They become CRM organisations and contacts tagged `dukaan-*`, linked to the Dukaan id, with each owner linked to their shop. CRM notes and tags you add are kept; name, phone and email stay owned by Dukaan.
- `events` returns these money events:

| Event | Journal entry in Veloft's books |
| --- | --- |
| `order.delivered` (from the Commission row written at delivery) | **Dr** Cashfree clearing (online), or **Dr** rider wallet (COD collected by a Dukaan rider), or nothing (COD where the shop delivers, already netted in the shop's earning). **Cr** payable to shop (`shopEarning`), **Cr** rider wallet (`riderFee`), **Cr** platform commission (optionally less 18% output GST). The remainder goes to delivery income (**Cr**) or delivery cost (**Dr**). The dealer's share is **Dr** dealer commission expense and **Cr** dealer payable. |
| `shop_settlement.paid` | **Dr** payable to shop, **Cr** payout bank |
| `dealer_payout.paid` | **Dr** dealer payable, **Cr** payout bank |
| `rider_withdrawal.paid` | **Dr** rider wallet, **Cr** payout bank |
| `rider_wallet.adjustment` | **Dr** or **Cr** rider wallet against delivery cost |
| `refund.processed` (delivered orders only) | **Dr** refunds expense, **Cr** Cashfree clearing. A refund on an order that was never delivered has no effect, because its collection was never booked. |

Veloft acts as an agent: shop sales are not Veloft's revenue, but commission and delivery margin are. Revenue is recognised when an order is delivered. Each event posts once, keyed by `sourceRef = dukaan:<event id>`, so re-running the sync (or using "Re-read from start") never creates duplicates. When Cashfree settlements reach the bank, reconcile them against **Cashfree clearing** on the bank reconciliation page.

**Running a sync:**

- Click "Sync now" on **Dukaan Express sync** (Owner or Accountant).
- Run `npm run sync:dukaan` from the CLI.
- Schedule it with `POST /api/integrations/dukaan/sync` and `Authorization: Bearer $CRON_SECRET`, for example from an Azure Container Apps job every 15 minutes.

**Settings.** On the Dukaan sync page you can choose the bank account that pays Dukaan payouts and whether commission includes 18% GST.

### Changes needed on the Dukaan side

The Dukaan change is small and separate, and lives in the Dukaan repo:

- `src/server/services/erp-feed.ts`: the two feeds.
- `src/app/api/v1/integrations/erp/[feed]/route.ts`: the key check and rate limit.
- `src/components/admin/erp-link.tsx`, plus one line each in the admin shop, order and customer pages: the "Veloft One" button, shown only when `ERP_URL` is set.
- The `ERP_API_KEY` and `ERP_URL` entries in `.env.example` and in the OpenAPI list.
- `tests/integration/erp-feed.test.ts`.

To connect the two apps locally:

1. Generate one random key.
2. Put it in Dukaan's `.env` as `ERP_API_KEY`, and in Veloft One's `.env` as `DUKAAN_API_KEY`.
3. Set `ERP_URL=http://localhost:3100` in Dukaan, and `DUKAAN_BASE_URL=http://localhost:3000` here (use whatever port Dukaan's dev server runs on).
4. Restart both apps and click "Sync now".

## Deploying (planned: same Azure account as Dukaan)

The `Dockerfile` follows Dukaan's: a standalone Next.js server, and `prisma migrate deploy` on start-up (`RUN_MIGRATIONS=false` turns it off). The suggested setup is a new Container App plus a new database on Dukaan's existing Azure Postgres server, with these secrets: `DATABASE_URL`, `JWT_SECRET`, `SECRETS_KEY`, `DUKAAN_BASE_URL`, `DUKAAN_API_KEY` and `CRON_SECRET`. Dukaan's Container App then gets `ERP_API_KEY` and `ERP_URL`. Nothing has been created in Azure yet; that needs approval first.

## Project layout

```
prisma/schema.prisma           data model (parties, CRM, ledger, documents, ERP, sync state)
prisma/seed.ts                 company, chart of accounts, pipeline, dev users
src/proxy.ts                   session check for pages
src/server/accounting/         chart of accounts, posting engine, documents, reports, bank CSV, invoice PDF
src/server/dukaan/             feed contract, pure event→journal mapping, sync runner
src/server/erp/payroll.ts      payslips + payroll journal
src/app/(app)/…                screens (server components + server actions)
src/app/api/…                  report/PDF exports, cron sync, health
src/app/(app)/link/dukaan/…    deep links from the Dukaan admin
tests/unit, tests/integration  vitest (integration tests use TEST_DATABASE_URL)
```

## Not built yet (next milestones)

- Webhooks from Dukaan, for near-real-time sync instead of polling.
- Pulling Cashfree settlement reports for automatic clearing-to-bank entries.
- E-invoicing (IRN) and GSTR-3B.
- TDS on vendor payments.
- Automatic depreciation postings.
- Fuller payroll: TDS, ESI, payslip PDFs.
- Email reminders for follow-ups.
- Audit log screen.
