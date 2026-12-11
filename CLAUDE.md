# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

AG^House.vn — a front-end-only demo of a serviced-apartment / rental-room management app (UI text in Vietnamese). Plain HTML + CSS + vanilla JS, no build step, no package manager, no tests, no linter. Deployed as-is to GitHub Pages (branch `main`, root folder; `.nojekyll` disables Jekyll). A separate Laravel backend (`aghouse_backend/`) is referenced in the README but is not in this repo.

## Running locally

```bash
python -m http.server 8000      # then open http://localhost:8000/login.html
# or: npx serve .
```

Opening `index.html` directly from disk also works. Demo login: `admin@aghouse.vn`, `manager@aghouse.vn` or `accountant@aghouse.vn`, any password.

Reset demo data: run `MockDB.reset()` in the browser console (or use the reset button on `pages/settings.html`). Seeding happens only once (guarded by the `aghouse_mock:_seeded` key), so **changes to seed data in `mock-db.js` need a reset to show up**.

## Architecture

Every page loads three scripts in this exact order, and the order matters:

1. `assets/mock-db.js` — defines `window.MockDB` and seeds `localStorage` on first load.
2. `assets/aghouse.js` — defines `window.AG` (`api`, `fmt.vnd/num/date/short`, `toast`, `openModal/closeModal`, `qs`). `AG.api` just delegates to `MockDB.api`.
3. `assets/layout.js` — runs immediately (not on DOMContentLoaded). It builds `.app > aside.sidebar + main > header.topbar + section.content` and **moves** the page's existing body nodes into `.content`. The active menu item comes from `<body data-active="...">`, and items are hidden when `MockDB.can(moduleId, 'view')` is false.

Then an inline `<script>` at the bottom of the page calls `AG.api(...)` and renders tables and cards with template strings into `innerHTML`.

Notes on the layout:

- Never go back to `document.body.innerHTML = ...` re-wrapping, or to deferring the render. Either one destroys every listener the page's inline script attaches with `addEventListener`, and forms, tabs and search then silently stop working.
- Pages under `pages/` use `../assets/...` paths. `layout.js` works out its link prefix (`BASE`) by checking whether the URL contains `/pages/`.

## Styling & CSS versions

- `assets/styles.css` is the active stylesheet (v3.0.0+): theme "Biển & Nắng", flat on white.
  - Brand palette: `#209FBD` (teal, primary), `#A6D9E5`, `#FFD467`, `#FDB666`, `#FFFFFF`. Ramps: `--teal-*`, `--peach-*`, `--sun-*`, `--slate-*`.
  - White text only on `--teal-600` or darker (AA). `#209FBD` carries white text only when it is large and bold.
  - Status colours (`--ok-*`, `--warn-*`, `--bad-*`) are reserved for states; never use them as chart series.
  - Chart series use `--c1…--c4` in that order. These are deeper steps of the brand hues, checked with the dataviz `validate_palette.js`. The raw `#FFD467`/`#FDB666` pair is too close to tell apart. Every chart needs visible values or a legend with numbers.
- Released versions are frozen in `assets/css/versions/style-vX.Y.Z.css`. Never edit them.
- To release a version: edit `assets/styles.css`, then run `tools\release-css.ps1 -Version X.Y.Z -Notes "..."`. The script snapshots the file, regenerates `assets/css/versions.js` and updates `assets/css/CHANGELOG.md`.
- Colours are chosen per data domain through `body[data-active]`, which sets `--accent-*` variables:
  - Money pages (invoices, finance, utilities): peach. People pages (tenants, contracts, tamtru, vehicles, zalo): sun.
  - Peach and sun backgrounds always take dark text (`--accent-on`).
  - Everything else: teal.
- New blocks should use `var(--accent-paint)`, `var(--accent-wash)` or the `.paint--*` / `.wash--*` classes, not hard-coded colours.
- Legacy token names are kept as aliases because older rules and inline styles still use them:
  - `--terra-*` → teal (primary), `--moss-*` → dark teal, `--concrete-*` → slate.
  - `--brand-blue` → teal, `--brand-pink` → peach.
  - The `--tex-*` textures are `none`.
- The logo exists in two places: `assets/logo.svg` and the inline mark in `layout.js`. It is a teal tile with a white roof `^`, a yellow sun and a peach beam. Change both together.
- Dashboard (`index.html`): one read-only route `GET /dashboard/summary?month=YYYY-MM&building=`.
  - It takes the period plus the 11 months before it from `financeMonth()`, with revenue mix, collection status and per-building figures.
  - The default period is the newest month with invoices up to the current month.
  - Months without invoices are gaps, not 0. Profit is shown only with `finance:view`.
- `layout.js` swaps the stylesheet when the URL has `?css=X.Y.Z` (or `?css=current` to go back) or when a version was chosen on the Settings page. The choice is stored in `localStorage.ag_css_version`.

## PostgreSQL mode

The site has two storage modes; all route logic stays in `mock-db.js` for both.

- **No server (GitHub Pages, file://):** localStorage, seeded from Excel or demo data.
- **PostgreSQL:** `start-database.cmd` runs `server/server.ps1` (PowerShell `HttpListener` + `psql.exe`, http://localhost:8088, loopback only). It injects `server/client.js` (`window.AG_DB`) into every HTML page. `set-password.cmd` sets a user's password.

How it works:

- `client.js` loads a full snapshot (`GET /api/state`), runs the normal route on it in memory, diffs before/after, and posts the row changes to `POST /api/changes`. `rev` (md5 of the state) detects concurrent edits, including from DBeaver; the client then reloads and reruns the route.
  - A write reuses the in-memory state if it was loaded less than 60 s ago (a read: 1 s). This is safe only because of the `rev` check, so never weaken it in `web.commit()`.
- `server.ps1` keeps one psql session open (`AgPsqlSession`, C# via `Add-Type`) for API calls, instead of spawning a psql process per request (about 500 ms saved each time).
  - Each call is a single SQL statement, framed by `\warn`/`\echo` markers with a random nonce. stderr is drained by its own thread, so a large error message can't deadlock it.
  - Only reads are retried once if psql dies; writes return `NODB`. The schema files still run through the spawn path (`Invoke-Sql`, which needs `ON_ERROR_STOP`).
  - The session is shared by every request, so `web.*` functions must never change session state (`SET`, `set_config(..., false)`, temp tables).
  - Rollback: `"persistent_sql": false` in `config.local.json`.
- Internet deployment: the package, scripts and docs live outside the repo in `D:\MyVibecoding\AnGiaHouse_Production`.
  - `"public_origin": "https://<domain>"` adds that origin to the POST Origin allowlist and makes the session cookie `Secure`.
  - The server still listens only on localhost. The proxy must send `Host: localhost:<web_port>` (HttpListener rejects other hosts).
  - Login lockout: 5 failures per email or 20 per IP within 15 min returns 429 `LOCKED`. It is kept in memory and never sleeps (the server is single-threaded). `X-Forwarded-For` is trusted only when `public_origin` is set and the request is local.
  - Without `public_origin`, local behaviour is unchanged.
- Static JS/CSS/images are served with `Cache-Control: no-cache` + `Last-Modified` (304 when unchanged). HTML and `/api/*` stay `no-store`.
- `server/schema.sql` is applied at every start and must stay idempotent. It owns only the schema `web` (functions, pgcrypto, `web.extras`) and must not alter the 26 `public` tables. Column mapping lives in `web.state()` (read) and `web.commit()` (write): **a new persisted field needs both**.
- Permissions are enforced by `web.can()` in `web.commit()` and `web.secret()`. `web.snapshot()` also leaves out collections the user has no module for: **a page that reads a new collection must be added to that list**. IDs are numbers here, so always compare with `String()`.
- `tools/migrate-excel-to-postgres.ps1` loads the Excel data into PostgreSQL: it runs `MasterImport` in headless Chrome, backs up with `pg_dump` to `..\aghouse_backup` (outside this public repo), then writes through `web.commit()` in one transaction and checks counts and totals. `-Replace` deletes existing business data; `-Force` is also needed once the data has been edited through the website. ASCII only.
- `tools/migrate-history.ps1` adds the multi-month Excel set (`tailieuthamkhao\excel mẫu`, `*_verify.xlsx` + `Bill_*.xlsx`, exported first with `export-master-data.ps1 -History`) to the live database. It only adds, never overwrites, and can be rerun. Without `-Apply` it is a dry run. Rules are in `tools/history-merge.js`: `FIX` (files with a wrong month), combined rentals (`103+104+105` already includes the single-room rows), and past tenants (ended contracts). The raw file stays in `..\aghouse_backup`, never in this public repo. Prefer it over `-Replace`: names and floors were edited by hand.
- The Excel "Thực thu" column is copied unchanged from month to month, so it is not real payment data. The owner chose `-Paid settled -ResetPaid`: earlier months count as fully paid, each building's newest period as unpaid.
- `public.contracts` requires both dates with end > start, which some Excel contracts lack. The table then holds a placeholder and the real values are in `web.extras` (`start_raw`, `end_raw`), handled by `web._dates()`. `web.state()` returns the real ones, so never read contract dates straight from the table.
- Passwords are bcrypt. A plain-text value typed into `users.password_hash` (DBeaver) is hashed by `web.hash_plain_passwords()` at the next login or server start.
- `server/config.local.json` is git-ignored: DB password and `cccd_key` (losing the key makes stored CCCDs unreadable).
- Test writes on a throwaway copy (`docker run postgres:16-alpine` + the SQL files in `D:\MyVibecoding\AGHouse-DBeaver-Guide`), started with `server.ps1 -Config <file> -NoBrowser`, never on the real DB.

## CSKH: Zalo OA + Telegram (PostgreSQL mode only)

Plan, verified API facts, costs and the operations guide are in `docs/zalo-integration.md`. Only official Zalo APIs; never invent endpoints or parameters.

- `server/zalo-schema.sql` is applied by `server.ps1` after `schema.sql`, at every start. It must stay idempotent and only touch schema `web`, plus the `zalo:*` rows in `public.permissions`. If it fails, only the Zalo module is turned off; the website keeps running.
- The website never holds Zalo tokens:
  - Pages call `ZL.call(action, data)` (`assets/zalo.js`) → `AG_DB.zalo` → `POST /api/zalo` → `web.zalo(uid, req, token_key, public_cfg)`.
  - That function checks permissions (`web._zalo_need`; configuration is admin-only) and only reads data or writes queue rows.
- `server/zalo-worker.ps1` (`start-zalo.cmd`) is a separate process:
  - The main thread is a localhost `HttpListener` for `/zalo/webhook` (signature check, answers within 2 s), `/zalo/oauth/callback` (PKCE) and `/zalo/health`.
  - A runspace loop runs every 3 s: events → schedule → token refresh → claim, send and record → template check.
  - It never stops on a single error; jobs it claimed but did not send go back to the queue (`web.zalo_w_release`).
- `mode: "mock"` (the default) points every Zalo URL to `server/zalo-mock.ps1`. Never test against a real OA or real customers without the owner's approval.
- Secrets live in the `zalo` block of `config.local.json`. Tokens are stored encrypted with `token_key` (pgcrypto).
- Sending rules:
  - Jobs are `draft` until staff approve them. `web.zalo_w_claim` rechecks everything right before sending: invoice cancelled or paid, contract ended, opted out, template not ENABLE, outside sending hours, budget.
  - A job stuck in `sending` for 10 minutes becomes `failed/UNKNOWN` and is never resent automatically.
  - Only the customer can undo an opt-out made with `#AG TAT` (`opt_out_by='tenant'`).
- Tests use the throwaway cluster plus the mock. The test harness lives in the scratchpad, not in the repo.
- Telegram is the second channel (`docs/telegram-integration.md`); the admin picks one with `settings.active_channel`:
  - It shares the `web.zalo_*` tables through a `channel` column (`zalo`|`telegram`; Telegram jobs use `channel='tg'`). For Telegram, `zalo_uid` holds the chat id and `zalo_msg_id` is `tg:<chat>:<message_id>`.
  - Any query on links or conversations must filter by channel. Each tenant has one active link per channel.
  - The worker receives with `getUpdates` in its own runspace (no public URL) and sends through `web.tg_w_claim`/`web.tg_w_result`. `server/telegram-mock.ps1` is the mock.
  - The bot token lives only in `config.local.json` › `telegram.bot_token` and appears in the API URL, so never log URLs.
  - Tenants without a Telegram link get `skipped` jobs (`NO_LINK`/`BLOCKED`), listed for staff to notify by hand.
  - Switching channel cancels the old channel's pending notifications (`CHANNEL`). Old conversations become read-only and links are kept.
- Gotchas:
  - Tests at night: the worker respects send hours 7–22 in Asia/Ho_Chi_Minh, so test harnesses run a worker copy with a shifted `TimeZone`.
  - PL/pgSQL variables must not share names with columns.
  - On PowerShell 5.1, write `$o = ConvertFrom-Json $s; return $o`, never `$s | ConvertFrom-Json` inside a function that returns arrays.
  - The machine must not sleep while the worker runs (`keep_awake`).

## Master data from Excel

Real operating data comes from the Excel files in `D:\MyVibecoding\tailieuthamkhao`:

- `DOANH THU ... THANG 12 ....xlsx`: one file per building, covering one month.
- `Bill_*.xlsx`: a multi-building tracking workbook.

The pipeline:

1. `tools/export-master-data.ps1` reads the files through Excel COM, read-only, and writes the raw cell values to `assets/master-raw.js` (`window.AG_MASTER_RAW`).
   - The script must stay ASCII-only, because PowerShell 5.1 reads BOM-less files as ANSI.
   - Re-run it whenever the Excel files change: `powershell -ExecutionPolicy Bypass -File tools\export-master-data.ps1`.
2. `assets/master-import.js` (`MasterImport.build(raw)`) turns the raw cells into the MockDB tables and produces `report.items`, a list of `{level: error|warning|info, building, room, field, message, value}`.
   - All parsing and validation lives here.
   - The DOANH THU sheet comes in 3 column layouts (A/B/C), detected from the row-5 headers.
   - Bill sheets are mapped by header name.
3. `mock-db.js` `seed()` uses the master data whenever it is present. `_seed_source` stores the export timestamp, so a new export automatically reseeds the database and keeps the login session. Without `master-raw.js`, the site falls back to random demo data.
4. `pages/import-report.html` shows the report. The Settings page and the dashboard link to it.

Every page must load `master-raw.js` and `master-import.js` before `mock-db.js`. `master-raw.js` contains real tenant names and phone numbers.

## Testing

There is no test suite. You can drive the pages with headless Chrome:

1. Write a harness HTML in the scratchpad that loads the page in an `<iframe>` and interacts with it through `iframe.contentWindow`.
2. Run `chrome.exe --headless=new --allow-file-access-from-files --user-data-dir=<tmp> --virtual-time-budget=20000 --dump-dom file:///<harness>.html` and read the results that the harness writes into the DOM.

Node and Python are not installed on this machine.

### The fake backend (`assets/mock-db.js`)

- Storage: each collection is a JSON array under the key `aghouse_mock:<collection>` (`users`, `roles`, `permissions`, `owners`, `buildings`, `rooms`, `tenants`, `contracts`, `vehicles`, `tamtru_records`, `invoices`, `utility_readings`, `settings`, `current_user_id`).
- `MockDB.api(path, { method, body })` is a single `if` chain matching path + method. It mimics Laravel-style responses: list endpoints return `{ data: { data: [...], current_page, per_page, total } }` (pages read `data.data || data`), and errors are thrown as `{ error: { code, message } }`. Unknown routes throw `NOT_FOUND`, so **a new page that needs data needs a new route here**.
- Relations (room→building, contract→tenant/room, etc.) are joined on the fly inside each route, not stored.
- ID types are mixed: seeded records have numeric IDs, while records made with `create()` get text IDs like `b_lx3k9a1f`. So:
  - Match IDs in route regexes with `[\w-]+`, never `\d+`.
  - Compare IDs with `String(a) === String(b)`.
  - In pages, put IDs inside quotes in inline handlers (`onclick="del('${AG.esc(id)}')"`) and use `encodeURIComponent` in URLs.
- RBAC: permissions are `'module:action'` strings. The admin role has full access; otherwise `users.perms` (own set, `web.user_permissions` in PostgreSQL) replaces `roles.perms` (`role_permissions`). Without a database, a role that was never edited uses `defaultPerms(slug)`. Module IDs match the `MENU` IDs in `layout.js`.
  - `guard()` checks every non-GET route from its path. Only admins may change accounts and permissions, so nobody can raise their own rights.
  - `layout.js` blocks a page without `view` permission and hides elements with `data-can="module:action"`.
  - `GRID` in `permissions.html` lists only the actions that really exist. A new action needs a cell there, and `DEPS` if it also writes to another module.
  - Building scope (`scope_type`, `user_building_scopes`) is not enforced.
- Deleting: every delete, cancel or overwrite must first call `AG.confirmDelete({ what, items, note, ok })`, then `AG.api(path, { method: 'DELETE', confirmed: true })`. `AG.api` asks by itself when `confirmed` is missing. Never use `window.confirm`.
- Auth guard: `currentUser()` returns `null` when logged out, and `layout.js` then redirects to `login.html` before rendering.
- Invoice generation (`/invoices/generate`) works out electricity and water from `utility_readings` for that month, using prices from `settings`. Vehicle parking fees go into `subtotal_service`. A room with no meter readings gets 0 for electricity, and the route reports how many rooms that was in `missing_readings`.
- Fees: `service_fee` (per room per month) and `vehicle_fee` (per vehicle per month) exist on buildings and, as optional overrides, on rooms (null = use the building's). `roomFees()` in `mock-db.js` resolves them.
  - The invoice service fee uses the resolved room fee.
  - The vehicle fee is only the default for newly registered vehicles. Invoices keep using each vehicle's own `monthly_fee`, because real fees differ per vehicle and many are 0.
  - In PostgreSQL, room overrides live in `web.extras` (`rooms`) and the building's `vehicle_fee` in `buildings.config`.
  - The vehicle count on the Rooms page is derived from the active vehicles of the contract's tenant. It is never stored.

### Contracts

- `assets/contract-doc.js` holds the contract text (verbatim from the owner's "HD mau.pdf"; the deposit contract was written in the same style) and is the single source for preview, PDF (A4 page images) and Word. `fields(D)` maps data to slots. A new slot also needs `FIELD_GROUPS` and `LABEL` in `contract-templates.html`.
- The last clause and the signatures must stay on the same page: check the page count after changing text or spacing.
- Drafts and deposit contracts live in the collection `contract_docs` (`web.contract_docs` in PostgreSQL), never in `contracts`, which is billed monthly. A deposit sets its room to `reserved`.
- `pages/contract-form.html` modes: new, `?type=deposit`, `?doc=` (draft/deposit), `?from=` (deposit → rental), `?id=` (signed contract).
- In PostgreSQL, CCCD and bank account numbers are encrypted and absent from the snapshot. Read them with `secret(kind, rec)`.
- A user's own Word template is stored per browser (IndexedDB `aghouse_templates`) and affects only the Word download.
- `assets/vendor/jsQR.js` (Apache-2.0) reads the QR code on ID cards locally. It is the only third-party library.

### Combined rentals (phòng gộp)

- One tenant renting several rooms has a room with the code `103+104+105`. It is a group only when the building has every room in the code. Nothing extra is stored: `roomList()` in `mock-db.js` derives `parts` on the group, and `group`, `status` and the contract on its members. A group with a busy member is `locked`.
- To count rooms, compute occupancy or check that a room is free, use `roomList()` or `unitRooms()` (no groups), never `all('rooms')`. In the table, the members of a rented group are `vacant`. Never write derived rooms back.
- Meters are recorded on the members; `readingOf()` adds them up for the group's invoice. `/invoices/generate` makes one invoice for the group and skips leftover single contracts of its members.

### Tenants & temporary residence

- Pages: `tenants.html` (tabs, building filter), `tenants-by-building.html` (rooms per building, print, .xlsx export without CCCD), `tenant-form.html` (new, or `?id=` to edit), `tamtru.html`. All use `data-active="tenants"`; `data-sub` marks the submenu item. The submenu is hidden on phones, so the pages also link to each other in the header.
- `tenantRows()` derives `state` (`living | left | none`), `missing` papers and `home`; `residences()` derives the residence list. Neither is stored. An active contract without a `tamtru_records` row counts as pending, with the virtual id `c-<contractId>`; the row is created when it is marked done.
- `POST /tenants` with a `contract` goes through `POST /contracts`, so room and code rules live in one place. A known phone number throws `DUP_PHONE` until `allow_duplicate` is sent.
- Vehicles are never deleted, only set to `inactive` (`active_to` in PostgreSQL).
- Shared scripts: `assets/id-card.js` (QR reader, also used by the contract form), `assets/tenant-card.js` (profile modal), `AG.pager`.

### Income & expenses (Thu chi)

- Pages: `finance.html` (ledger), `finance-report.html` (by month and building), `finance-export.html` (.xlsx/.zip, needs `finance:export`). "Thuế" in the submenu is only a placeholder. All use `data-active="finance"`.
- Rent income is never typed in: it comes from `invoices.paid`. `finance_entries` holds only expenses and income outside invoices. All figures come from `financeMonth()` in `mock-db.js`, which goes by `period` (YYYY-MM); the voucher list filters by `date`.
- Categories are `MockDB.FINANCE_CATS`; their fixed colours are in `Fin.COLORS.cats` (`assets/finance.js`), checked for colour blindness. Changing a category also means updating the labels in `server/schema.sql` (view `web.so_thu_chi`).
- `building_id` is an id or `'none'` (shared cost). Receipt photos are JPEG data URLs kept out of the snapshot: `web.finance_photos` in PostgreSQL, IndexedDB `aghouse_receipts` otherwise. Send `photo: 'remove'` to delete one, because the diff treats null and '' as unchanged.
- `assets/xlsx.js` (`Xlsx.build`, `Xlsx.zip`) needs `contract-doc.js` loaded first. Exports never contain CCCD or passport numbers.

### Business analytics (Phân tích)

- Pages: `analytics.html` (tabs), `analytics-market.html`, `analytics-plan.html`, `analytics-advice.html`, `analytics-report.html`, `analytics-setup.html`, all `data-active="analytics"`. Requirements, tests and limits: `docs/phan-tich-kinh-doanh.md` (public repo: no real figures there).
- Every figure comes from `assets/analytics.js` (`window.BI`), fed by `GET /analytics/data`. KPI results are never stored. `K` holds each KPI's definition and its function; a KPI returns `null` or `[null, 'reason']` when data is missing, never 0. `analytics-ui.js` (`BU`) draws, `analytics-advisor.js` (`BI.ask`) answers questions by keyword rules, with no language model.
- A building without rent invoices in a month has no data; it is not vacant. Period comparisons use only buildings with data in both periods. Profit needs every `required_costs` category.
- Inputs the app did not have live in `bi_records` (`web.bi_records`), one `kind` per type; field specs are `BI` in `mock-db.js`. New actions are always `proposed`. Suggestions must never change rents or contracts.
- `assets/market-data.js` holds sourced figures only: add the URL, grade and status. Grade D is never used in calculations. Targets other than occupancy are internal starting values; never call them industry standards.

### Invoice review & image export

- `GET /invoices/:id` (`invoiceDetail()` in `mock-db.js`) returns the invoice with its room, building, tenant, contract and meter reading, the printable `lines`, and the automatic `checks` (`error | warning | info`). All review rules live there.
- `GET /invoices/checks?month=&year=` runs the same `checks` for every invoice of the month inside `withMemo()`. The memo is a read cache that any write clears; without it, re-parsing the JSON for each invoice takes seconds. `pages/invoices.html` uses the result for the per-building cards (reviewed x/n, invoices with errors or warnings) and the ⛔/⚠️ badges. Clicking a card filters the table and scopes "Kiểm tra lần lượt" to that building (`?building=<id>`).
- Generating invoices goes through the modal on `invoices.html`, for all buildings or a single one. It calls `/invoices/generate` once per building; that route returns `existing_count` and never creates duplicates.
- `PUT /invoices/:id` edits an invoice. The body carries quantities and unit prices plus a required `note`, and the route recomputes every subtotal and the total. It also updates the related data:
  - It writes the room's `utility_readings` when `update_reading` is set. This is refused for combined rentals and needs `utilities:edit`.
  - It moves next month's start reading when that reading continued the old end reading, and warns when next month's invoice now needs fixing.
  - It recomputes `status` from `paid` and the new total.
  - It forces a re-review (`review_total: null`) and clears `image_file`.
  - It appends to `edit_log`.
  - In PostgreSQL, `web._invoice_amounts()` merges the changed keys with the stored row and rebuilds `invoice_items` through `web._invoice_items()`, which the create path also uses. `edited_at`, `edited_by` and `edit_log` live in `web.extras`.
- Recalculating drafts after source data changes (`GET`/`POST /invoices/recalc`, `AG.offerRecalc(scope, fields, reason)`):
  - Invoices store amounts, not formulas, so changing a room or building fee, a price, a contract rent, a meter reading or a vehicle never changes an existing invoice by itself.
  - `billParts()` is the single formula, shared by `/invoices/generate` and `recalcOne()`.
  - Only "open" invoices are recalculated: draft, nothing paid, not sent, the building's newest period, and made by the website (`appMade()`: code `INVyyyymm-XXXXXX`). Imported Excel invoices (`INVyyyymm-<toà>-<phòng>`) carry real figures that the formula cannot reproduce, so they are never touched.
  - Manually edited invoices (an `edit_log` entry without `auto`) are listed as `skipped`, never changed.
  - Electricity and metered water are recalculated only when full readings exist.
  - The save handlers of rooms, building-form, contract-form, contracts (renew), utilities, tenant-form and settings call `AG.offerRecalc`, which asks before writing. `invoiceDetail` adds a warning plus `stale`, and the review modal shows "↻ Tính lại theo dữ liệu mới".
  - A new source field that affects an amount needs `billParts`, `RECALC_FIELDS` and a hook on the page that saves it.
- `POST /invoices/:id/review` records `reviewed_at`, `reviewed_by`, `review_result` and `review_total`. It refuses an invoice that still has errors unless `accept_errors` is true.
- `POST /invoices/:id/send` is refused until the review is valid, meaning `review_total === total`. Changing the total after review forces a re-review.
- `assets/invoice-render.js` draws the invoice with the Canvas 2D API (no libraries) as a 1640px-wide PNG, with a "BẢN NHÁP" watermark until reviewed.
  - It stores a copy in IndexedDB (`aghouse_files` › `invoice_images`, keyed by invoice id).
  - `POST /invoices/:id/image` records `image_file` and `image_saved_at`.
- UI: the review modal on `pages/invoices.html` (deep link `?review=<id>`) and the standalone view at `pages/invoice-view.html?id=<id>`.
- Buildings carry `bank_info`, imported from the "Số TK" lines in Excel and printed on invoices. Bump `MasterImport.VERSION` whenever import logic changes; this forces a reseed.
- The invoice form follows each building's own Excel template, stored as `building.receipt`:
  - Template A, "PHIẾU THU TIỀN NHÀ", comes from the sheet `PHIEU THU TIEN` and is parsed by `parseReceiptA`.
  - Template B, "BIÊN LAI THU TIỀN PHÒNG", comes from the sheet `Hoá đơn in` and is parsed by `parseReceiptB`.
  - The receipt holds the line labels (for example "Phí quản lý" or "Rác-vệ sinh-wifi"), the due note, the bank line, the memo note or pattern, and the footer lines.
  - The receipt's bank account and due day win over the THONG TIN CAN HO sheet.
- Vehicle fees are stored separately in `subtotal_vehicle` (with `vehicle_count` and `vehicle_unit`). `subtotal_service` holds only the service or management fee.

### Browser cache

GitHub Pages lets browsers cache JS and CSS for about 10 minutes, so a new HTML page can end up running against an old `mock-db.js`, and the failure is silent. Every page therefore references assets with `?v=<stamp>`. **Run `tools\bump-asset-version.ps1` before each commit that changes JS or CSS.** To test the deployed site for real, `cdp.ps1`-style DevTools driving works over https; file:// tests can't reproduce cache issues.
- Headless testing caveat: under `--virtual-time-budget`, IndexedDB never resolves. Test IndexedDB in real time instead: start Chrome with `--remote-debugging-port`, have the harness write its results into `document.title`, and poll `http://127.0.0.1:<port>/json/list`.

### Rendering user data

Always pass user-entered values through `AG.esc()` before putting them into `innerHTML` or a template string. All pages do this now, so keep the pattern on new pages.

### Moving to a real backend

As planned in the README: replace `AG.api` in `aghouse.js` with a `fetch` to `https://api.aghouse.vn/v1` + path (Bearer token from `localStorage.aghouse_token`), and stop loading `mock-db.js`. Note that `layout.js` and `index.html` also call `MockDB.currentUser/currentRole/can/api` directly, so those would need replacing too.

## Conventions

- UI text, comments and commit messages are in Vietnamese.
- Brand palette: see "Styling & CSS versions" (`#209FBD` primary). Icons are emoji or inline SVG; there are no external dependencies or CDNs.
- Money is formatted with `AG.fmt.vnd`, dates with `AG.fmt.date` (dd/mm/yyyy).
