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
3. `assets/layout.js` — on DOM ready, takes the page's whole `document.body.innerHTML` and re-renders it inside `.app > aside.sidebar + main > header.topbar + section.content`. The active menu item comes from `<body data-active="...">`, and items are hidden when `MockDB.can(moduleId, 'view')` is false.

Then an inline `<script>` at the bottom of the page calls `AG.api(...)` and renders tables and cards with template strings into `innerHTML`.

Consequences of the layout re-wrap:

- Any DOM listeners attached before `layout.js` runs are lost. Attach listeners in the inline script that comes after it.
- Pages under `pages/` use `../assets/...` paths. `layout.js` works out its link prefix (`BASE`) by checking whether the URL contains `/pages/`.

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

### Rendering user data

Always pass user-entered values through `AG.esc()` before putting them into `innerHTML` or a template string. All pages do this now, so keep the pattern on new pages.

### Moving to a real backend

As planned in the README: replace `AG.api` in `aghouse.js` with a `fetch` to `https://api.aghouse.vn/v1` + path (Bearer token from `localStorage.aghouse_token`), and stop loading `mock-db.js`. Note that `layout.js` and `index.html` also call `MockDB.currentUser/currentRole/can/api` directly, so those would need replacing too.

## Conventions

- UI text, comments and commit messages are in Vietnamese.
- Brand palette in `styles.css`: primary `#4F6DF5`, accent `#EC4899`, navy `#0F1E3C`. Icons are emoji or inline SVG; there are no external dependencies or CDNs.
- Money is formatted with `AG.fmt.vnd`, dates with `AG.fmt.date` (dd/mm/yyyy).
