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

- `assets/styles.css` is the active stylesheet: theme "Vật liệu", with terracotta, light-concrete and moss paint effects.
- Released versions are frozen in `assets/css/versions/style-vX.Y.Z.css`. Never edit them.
- To release a version: edit `assets/styles.css`, then run `tools\release-css.ps1 -Version X.Y.Z -Notes "..."`. The script snapshots the file, regenerates `assets/css/versions.js` and updates `assets/css/CHANGELOG.md`.
- Colours are chosen per data domain through `body[data-active]`, which sets `--accent-*` variables:
  - Money pages (invoices, finance, utilities): terracotta.
  - People pages (tenants, contracts, tamtru, vehicles): moss.
  - Everything else: concrete.
- New blocks should use `var(--accent-paint)`, `var(--accent-wash)` or the `.paint--*` / `.wash--*` classes, not hard-coded colours.
- Legacy token names (`--brand-blue`, `--brand-pink`, …) are remapped to the new palette because inline styles in the HTML still use them.
- `layout.js` swaps the stylesheet when the URL has `?css=X.Y.Z` (or `?css=current` to go back) or when a version was chosen on the Settings page. The choice is stored in `localStorage.ag_css_version`.

## PostgreSQL mode

The site has two storage modes; all route logic stays in `mock-db.js` for both.

- **No server (GitHub Pages, file://):** localStorage, seeded from Excel or demo data.
- **PostgreSQL:** `start-database.cmd` runs `server/server.ps1` (PowerShell `HttpListener` + `psql.exe`, http://localhost:8088, loopback only). It injects `server/client.js` (`window.AG_DB`) into every HTML page. `set-password.cmd` sets a user's password.

How it works:

- `client.js` loads a full snapshot (`GET /api/state`), runs the normal route on it in memory, diffs before/after, and posts the row changes to `POST /api/changes`. `rev` (md5 of the state) detects concurrent edits, including from DBeaver; the client then reloads and reruns the route.
- `server/schema.sql` is applied at every start and must stay idempotent. It owns only the schema `web` (functions, pgcrypto, `web.extras`) and must not alter the 26 `public` tables. Column mapping lives in `web.state()` (read) and `web.commit()` (write): **a new persisted field needs both**.
- Permissions are enforced in `web.commit()` from `role_permissions`. IDs are numbers here, so always compare with `String()`.
- `server/config.local.json` is git-ignored: DB password and `cccd_key` (losing the key makes stored CCCDs unreadable).
- Test writes on a throwaway copy (`docker run postgres:16-alpine` + the SQL files in `D:\MyVibecoding\AGHouse-DBeaver-Guide`), started with `server.ps1 -Config <file> -NoBrowser`, never on the real DB.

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
- RBAC: `can(module, action)` gives the admin role full access. Otherwise it checks `role_permissions_matrix[roleId]["module:action"]`, then falls back to a hard-coded default module list per role slug. Module IDs match the `MENU` IDs in `layout.js`.
- Auth guard: `currentUser()` returns `null` when logged out, and `layout.js` then redirects to `login.html` before rendering.
- Invoice generation (`/invoices/generate`) works out electricity and water from `utility_readings` for that month, using prices from `settings`. Vehicle parking fees go into `subtotal_service`. A room with no meter readings gets 0 for electricity, and the route reports how many rooms that was in `missing_readings`.

### Contracts

- `assets/contract-doc.js` holds the contract text (verbatim from the owner's "HD mau.pdf"; the deposit contract was written in the same style) and is the single source for preview, PDF (A4 page images) and Word. `fields(D)` maps data to slots. A new slot also needs `FIELD_GROUPS` and `LABEL` in `contract-templates.html`.
- The last clause and the signatures must stay on the same page: check the page count after changing text or spacing.
- Drafts and deposit contracts live in the collection `contract_docs` (`web.contract_docs` in PostgreSQL), never in `contracts`, which is billed monthly. A deposit sets its room to `reserved`.
- `pages/contract-form.html` modes: new, `?type=deposit`, `?doc=` (draft/deposit), `?from=` (deposit → rental), `?id=` (signed contract).
- In PostgreSQL, CCCD and bank account numbers are encrypted and absent from the snapshot. Read them with `secret(kind, rec)`.
- A user's own Word template is stored per browser (IndexedDB `aghouse_templates`) and affects only the Word download.
- `assets/vendor/jsQR.js` (Apache-2.0) reads the QR code on ID cards locally. It is the only third-party library.

### Invoice review & image export

- `GET /invoices/:id` (`invoiceDetail()` in `mock-db.js`) returns the invoice with its room, building, tenant, contract and meter reading, the printable `lines`, and the automatic `checks` (`error | warning | info`). All review rules live there.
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
- Brand palette in `styles.css`: primary `#4F6DF5`, accent `#EC4899`, navy `#0F1E3C`. Icons are emoji or inline SVG; there are no external dependencies or CDNs.
- Money is formatted with `AG.fmt.vnd`, dates with `AG.fmt.date` (dd/mm/yyyy).
