# Performance engineering guide

The platform runs on free static hosting (GitHub Pages) plus Google Apps Script
and Google Sheets. Every performance choice in the codebase works within those
platform ceilings without adding paid servers, external caches, or a build
framework. This guide records the constraints, the rules maintainers must keep,
and the budgets and commands used to verify them.

## 1. System performance architecture and platform ceiling

```mermaid
%%{init: {
  'theme': 'base',
  'themeVariables': {
    'fontFamily': 'ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
    'fontSize': '15px',
    'primaryColor': '#DCE9E2', 'primaryBorderColor': '#3F6B66', 'primaryTextColor': '#2F2418',
    'secondaryColor': '#F0E4C8', 'secondaryBorderColor': '#C9A24A', 'secondaryTextColor': '#2F2418',
    'tertiaryColor': '#F6EFDC', 'tertiaryBorderColor': '#CDBB94', 'tertiaryTextColor': '#2F2418',
    'lineColor': '#3F6B66', 'textColor': '#2F2418', 'mainBkg': '#DCE9E2', 'nodeBorder': '#3F6B66',
    'clusterBkg': '#F6EFDC', 'clusterBorder': '#CDBB94', 'titleColor': '#2F2418',
    'edgeLabelBackground': '#F8F1DD',
    'actorBkg': '#DCE9E2', 'actorBorder': '#3F6B66', 'actorTextColor': '#2F2418', 'actorLineColor': '#8FB3AB',
    'signalColor': '#477A73', 'signalTextColor': '#477A73',
    'labelBoxBkgColor': '#F0E4C8', 'labelBoxBorderColor': '#C9A24A', 'labelTextColor': '#2F2418', 'loopTextColor': '#6A5A44',
    'noteBkgColor': '#FBEFC9', 'noteBorderColor': '#C9A24A', 'noteTextColor': '#2F2418',
    'activationBkgColor': '#DCE9E2', 'activationBorderColor': '#3F6B66', 'sequenceNumberColor': '#F8F1DD',
    'transitionColor': '#3F6B66', 'stateLabelColor': '#2F2418', 'stateBkg': '#DCE9E2', 'altBackground': '#F6EFDC',
    'attributeBackgroundColorOdd': '#F8F1DD', 'attributeBackgroundColorEven': '#F0E4C8'
  },
  'flowchart': {'curve': 'basis', 'padding': 14, 'nodeSpacing': 40, 'rankSpacing': 46},
  'sequence': {'mirrorActors': false, 'messageMargin': 34, 'boxMargin': 8}
}}%%
flowchart LR
    user(["Visitor browser<br/>phone or laptop"])
    pages["GitHub Pages CDN<br/>max-age=600, ?v= bundles"]
    gas1["script.google.com<br/>POST text/plain -> 302"]
    gas2["script.googleusercontent.com<br/>V8 cold start, 30 concurrent,<br/>6-minute execution cap"]
    sheets[("Google Sheets / Properties<br/>~150-400 ms per RPC")]

    user -- "HTML + 2-3 bundles" --> pages
    user -- "JSON POST (no preflight)" --> gas1
    gas1 -- "302 redirect" --> gas2
    gas2 -- "batched RPCs + LockService" --> sheets
    classDef cDb fill:#F3E2B3,stroke:#B8892D,stroke-width:1.5px,color:#2F2418
    classDef cActor fill:#F4D9D3,stroke:#9A3328,stroke-width:1.5px,color:#2F2418
    classDef cDec fill:#FBEFC9,stroke:#C9A24A,stroke-width:1.5px,color:#2F2418
    classDef cEnd fill:#2F2418,stroke:#2F2418,color:#F8F1DD
    classDef cErr fill:#F6D5CF,stroke:#A12B1F,stroke-width:1.5px,color:#5A140C
    classDef cOk fill:#BFD9CF,stroke:#2E5A55,stroke-width:1.5px,color:#17302D
    class user cActor
    class sheets cDb
```

| Layer                             | Hard ceiling                                                                                                                                               | Operational impact                                                     | Platform response                                                                                                                                                                                                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub Pages CDN                  | Fixed `Cache-Control: max-age=600` (10 min), non-configurable                                                                                              | Browsers can cache stale HTML or mix old and new files after a publish | Per-page fingerprinted bundles (`?v=<hash>`) plus `version.json` polling in `web/js/app/fresh.js` ([WORKAROUNDS.md, 24](../architecture/WORKAROUNDS.md#24-a-browser-keeps-showing-the-old-site-after-a-publish)) |
| Apps Script web app transport     | Every `POST` to `script.google.com` returns a `302` redirect to `script.googleusercontent.com`; `OPTIONS` preflight is unsupported                         | Two cross-origin handshakes before the JSON body returns               | Plain-text JSON `POST` (`web/js/app/api.js`) avoids preflight; `<link rel="preconnect" crossorigin>` warms both Google origins during HTML parse                                                                 |
| Apps Script V8 runtime            | Cold starts (~500 ms–1.5 s), **30** simultaneous executions across all visitors (script runs as owner), **6-minute** hard wall-clock timeout per execution | Unnecessary RPCs or long lock holds exhaust concurrency and time out   | `esbuild` minification shrinks `dist/Code.gs` to ~219 KiB; `RequestMemo` deduplicates RPCs; heavy work (Drive checks, mail, view painting) stays outside `Lock.withLock`                                         |
| Google Sheets and Properties RPCs | ~150–400 ms per service call (`openById`, `getValues`, `setValues`, `getProperty`)                                                                         | Per-row loops or repeated reads multiply latency linearly              | Single-range reads/writes, per-request memoization, batched property snapshots, and deferred view rebuilds                                                                                                       |

End-to-end latency on a warm request is dominated by the Apps Script redirect
plus Google Sheets RPC count—not by JavaScript execution in the browser. A
single extra `getValues()` or `getProperty()` call costs more than every DOM
update on the page combined.

---

## 2. Frontend delivery and caching rules

### Unbundled dev vs per-page `esbuild` bundles

Local development and production deliberately use two packaging modes backed by
the same source HTML (`web/index.html`, `web/admin.html`, `web/viewer.html`) and
path map (`scripts/build/site-map.js`):

- **Local preview (`pnpm run dev`) and DOM tests (`tests/harness/dom.js`):**
  serve raw unbundled files directly from `web/` and `domain/`. No build step is
  needed to edit or test. Keep script and stylesheet order valid in `web/*.html`
  because both dev mode and the bundler read that exact order.
- **Production publish (`pnpm run build:site`):**
  `scripts/build/build-site.js` and `scripts/build/bundle-page.js` package
  `_site/`:
  - Copies only static images and icons (`web/img/` -> `_site/assets/img/`).
    Raw unbundled `assets/js/`, `assets/css/`, and `shared/` folders are never
    published in `_site/`.
  - Concatenates each page's screen stylesheets (and any `media="print"`
    stylesheets separately), rewrites every relative `url(...)` to resolve from
    `assets/bundles/` with a `?v=<hash>` fingerprint (skipping comments and
    failing on missing targets), minifies with `esbuild`, and writes
    `_site/assets/bundles/<page>.css` (plus `<page>-print.css` where present).
  - Concatenates each page's local scripts in document order (excluding
    `assets/js/config.js`), minifies as classic ES2020 JavaScript with `esbuild`,
    and writes `_site/assets/bundles/<page>.js`. Assets tagged with
    `data-chunk="<name>"` (such as `admin.html`'s timetable CSS and JS) are
    extracted into fingerprinted `_site/assets/bundles/<page>-<name>.{css,js}`
    chunks registered on `window.__FP_CHUNKS__` and loaded on demand by
    `App.loadChunk()`.
  - Computes a deterministic `siteVersion` over `API_URL`, source pages, copied
    images, and minified bundles, writes `_site/version.json`, and rewrites each
    page's HTML to reference one screen CSS bundle, one optional print CSS
    bundle, one `<script defer>` JS bundle, and `?v=`-stamped image/manifest
    `<link>` tags.

See [BUILD-PIPELINE.md](../architecture/BUILD-PIPELINE.md#what-github-builds-and-deploys)
for the step-by-step build sequence.

### Critical-path HTML and asset rules

Keep these invariants on all three pages (`web/index.html`, `web/admin.html`,
`web/viewer.html`):

1. **Inline `window.APP_CONFIG`:** at build time `bundle-page.js` replaces
   `assets/js/config.js` with an inline `<script>` carrying `API_URL` and
   `VERSION` (with `<` escaped as `\u003c`). Never make `config.js` a runtime
   network dependency in production.
2. **Deferred scripts (`defer`):** every local `<script>` tag carries `defer`,
   and inline startup blocks (`admin.html`, `viewer.html`) wait for
   `DOMContentLoaded`. Never add parser-blocking `<script src="...">` tags.
3. **Non-blocking print CSS:** print-only stylesheets (`app/print.css` on
   `index.html`, `app/print-sheet.css` on `admin.html` and `viewer.html`) must
   declare `media="print"`. Screen-only rules that hide print containers
   (`.print-sheet`) live in `web/css/app/page.css`, not in inline `<style>`
   blocks.
4. **Double-origin `crossorigin` preconnects:** keep both
   `<link rel="preconnect" href="https://script.google.com" crossorigin />` and
   `<link rel="preconnect" href="https://script.googleusercontent.com" crossorigin />`
   in `<head>`. The `crossorigin` attribute is mandatory so the warmed TLS
   socket matches the CORS connection pool used by `fetch()` across the 302
   redirect.
5. **Inline FOWT theme guard:** the tiny synchronous `<head>` script reads
   `localStorage.getItem("fp_theme")` and applies `data-theme` on
   `document.documentElement` before stylesheets parse, eliminating flash of
   wrong theme without blocking on external JS.
6. **Binary WebP raster assets:** serve photos and illustrations as binary
   `.webp` files in `web/img/` (for example `locked-image.webp`, `parrot.webp`,
   `pirate.webp`) with explicit `width`, `height`, and `decoding="async"` so the
   browser decodes off the main thread and avoids CLS. Never store raster images
   as base64 `.txt` payloads fetched by JS. Load rare imagery on demand (as
   `web/js/admin/shell/locked.view.js` preloads `locked-image.webp` only when
   the lock modal opens).

### Client SWR, hover prefetch, and `localStorage` security boundary

Stale-while-revalidate (SWR) caching in the browser masks Apps Script latency on
repeat navigation:

- **In-memory read cache (`web/js/app/read-cache.js`):** serves cached reads
  within a **15 s** fresh window with zero network calls and serves stale hits
  immediately up to **5 min** (`300 000 ms`) while revalidating silently in the
  background. Admin views (`Forms`, `Responses`, `Setup`, `Clients`, `Lists`)
  wire `onFresh` callbacks that repaint in place only when data changed and no
  unsaved edits or active note are open. Writes call `invalidateForWrite` to
  drop only affected action families and cancel stale in-flight write-backs
  while keeping unrelated views warm; auth errors, logout, and PIN changes wipe
  the entire cache. Admin responses that return companion payloads (`admin.login`,
  `admin.clients.list`, `admin.lists.get`, `admin.submissions`) seed the cache
  inline so login, Clients, Lists, and WhatsApp Responses boot in one round-trip.
- **T=0 boot prefetch (`scripts/build/bundle-page.js`) and hover intent
  (`web/js/admin/shell/calls.page.js`):** published `admin.html` starts the
  matching primary read during HTML parse for `#/` (`admin.forms.list`),
  `#/f/<slug>` (`admin.submissions`), `#/f/<slug>/settings|questions|timetable`
  (`admin.forms.get`), `#/clients` (`admin.clients.list`), and `#/lists`
  (`admin.lists.get`). Inside the dashboard, `A.bindPrefetch` warms inactive nav
  links, form card buttons, and form tabs after a **120 ms** pointer-hover
  debounce when the target is not already fresh and `A.unsaved` is false.
- **`localStorage` public SWR (`web/js/form/public-cache.model.js`):** loaded
  only by `web/index.html`, because `localStorage` is shared across the origin
  and persists across tabs and restarts. Enforce this boundary strictly:

| Data class                                                                                                                                              | Allowed in `localStorage`?   | Rule                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Public `getForm` definition (`form`, public `steps`/`fields`/resolved options, `state`)                                                                 | **Yes** (SWR cache)          | May paint the page shell and questions immediately while live `getForm` revalidates in the background                                                        |
| Reservation `taken` slot availability                                                                                                                   | **Never trusted from cache** | On reservation forms, keep slot buttons disabled/gated until live `getForm` delivers fresh `taken` counts; never let cached availability enable slot booking |
| Trusted-device pass (`fp_admin_device`)                                                                                                                 | **Yes** (existing)           | Grants zero access without the PIN; only separates the admin's lockout counter ([SECURITY.md](../backend/SECURITY.md#secrets-inventory))                     |
| Admin data (forms list, responses, clients, lists), admin PIN, student edit keys, viewer tokens/access keys, student PII (names, codes, phones, emails) | **Never**                    | Admin PIN stays in tab-scoped `sessionStorage` (`fp_admin_pin`) only; private data stays in memory for the active view                                       |

### Back/forward cache (`bfcache`) rules

Restoring a page from `bfcache` makes mobile Back/Forward navigation instant and
avoids repeating an Apps Script `getForm` or `viewer.data` round-trip:

- **No persistent Web Locks or open coordination handles:** `web/js/app/fresh.js`
  must never hold a long-lived `navigator.locks` lock (or persistent
  `BroadcastChannel` / `WebSocket`) while idle. It instead uses `pageshow`
  (`if (e.persisted) check(true)`) so a page restored from `bfcache` immediately
  re-checks `version.json`.
- **Attach `beforeunload` only when unsaved edits exist:** an always-attached
  `beforeunload` listener (even when its callback does nothing) prevents
  `bfcache` in Firefox and older Safari. Toggle `beforeunload` strictly when a
  dirty flag transitions between clean and unsaved (adding it when edits become
  unsaved and removing it on save, discard, or view teardown).

### Rendering and GPU hygiene

Course forms and admin response lists run on mid-range phones in both LTR
English and RTL Arabic:

- **`content-visibility: auto` on long card lists:** apply
  `content-visibility: auto` paired with a realistic `contain-intrinsic-size` on
  long stacks of response/team cards (`.team-list > .block`) so off-screen cards
  skip layout and paint until scrolled into view.
- **Compositor-only animations:** animate only `transform` and `opacity` so work
  stays on the compositor thread. Avoid animating paint- or layout-triggering
  properties such as `background-position` or `inset-inline-start` in infinite
  or frequent loops; prefer translating a pseudo-element or child layer with
  `transform` instead.
- **Separate `clip-path` and `filter: drop-shadow(...)` from interactive or
  scrolling subtrees:** `web/css/app/page.css` uses `clip-path: polygon(...)`
  and `filter: drop-shadow(...)` for the cut-paper `.sheet` silhouette. Applying
  both directly on a container that holds live `<input>` fields or long
  scrolling content forces GPU offscreen rasterization on every keystroke or
  scroll frame. When refactoring or adding decorative surfaces, place
  `clip-path` and `drop-shadow` on a static backdrop layer (`pointer-events: none`)
  rather than wrapping scrolling or text-input descendants.
- **In-place DOM patching:** update only the affected node (such as one error
  line, one progress cell, or one card status badge) instead of clearing and
  rebuilding the whole container on every input event, filter change, or
  single-row save.

---

## 3. Backend Sheets, locks and quotas playbook

### Scoped per-request memoization (`RequestMemo`)

`backend/platform/sheets/request-memo.js` eliminates duplicate Google service
RPCs within a single execution without risking stale state across executions:

- **Explicit scope stack (`RequestMemo.withScope`):** every web request enters
  through `Router.reply` (`backend/platform/http/router.js`), and every sheet
  menu action, trigger, and setup entry point enters through
  `backend/entry-points.js` wrapped in `RequestMemo.withScope(fn)`. Nested calls
  push an isolated frame and pop in `finally`. Calls outside any scope pass
  straight through to Google services with zero caching.
- **What is memoized inside a scope:**
  - `openById(id)` — one `SpreadsheetApp.openById` handle per spreadsheet ID.
  - `props()` / `prop(key)` — one batched `PropertiesService.getScriptProperties().getProperties()`
    snapshot; `Properties.setProp` and `Properties.deleteProp` update an
    already-loaded snapshot in place (`RequestMemo.setProp` / `deleteProp`) so
    subsequent reads in the same request need no extra `getProperties()` RPC.
  - `getTable(key, loader)` — parsed and raw tab data in `FormsRepository`,
    `ListsRepository`, `ClientsRepository`, and `ResponsesRepository`.
    `ResponsesRepository` keeps separate keys for raw rows (`resp_raw:`), live
    parsed rows (`resp:`, skipping `JSON.parse` on soft-deleted rows), and full
    rows including deleted (`resp_all:`). Scalar readers (`readSlotCounts`,
    `findByKeyHash`, `maxTeamNumber`, and `nextRef` via `tableLength`) avoid
    cloning or parsing JSON cells when only scalar columns are needed.
  - `hasHeaders(key)` / `markHeaders(key)` — `Table.ensureHeaders` verifies a
    tab's header row at most once per request, and `Table.ensureTab` skips
    re-applying `@` plain-text formatting and `setFrozenRows(1)` on existing
    populated tabs.
  - `timeZone()` — one `Session.getScriptTimeZone()` call per request.
- **Deep-copy anti-aliasing:** `getTable` deep-clones cached arrays, plain
  objects, and `Date` instances (`cloneValue_`) and `props()` returns a fresh
  copy so caller mutations never poison cached entries. Use
  `RequestMemo.tableLength(key)` when you only need a row count.
- **Lock-boundary invalidation:** in `backend/platform/sheets/lock.js`,
  acquiring the **outermost** `Lock.withLock` (`LOCK_DEPTH_ === 0`, waiting up
  to `20000 ms`) calls `RequestMemo.clearTables()` and `RequestMemo.clearProps()`
  before running the critical section. Re-entrant nested `Lock.withLock` calls
  (`LOCK_DEPTH_ > 0`) do not clear again. Spreadsheet handles, verified headers,
  and the time zone survive the lock boundary because they do not change across
  concurrent writes. Every write also invalidates its repository's own table key
  immediately after modifying the sheet.

### `Lock.withLock` security invariant

Never pull live credential lookups out of `Lock.withLock` in an attempt to
shorten lock hold times. Brute-force throttle counters **and** live credential
verification must execute atomically inside `ScriptLock`:

| Guard                         | Pre-lock fast-fail (safe)                                                                 | Atomic inside `Lock.withLock` (mandatory)                                                                                                                                                                                                                                                                                                          |
| ----------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AuthService.requireAdmin`    | None needed beyond JSON/route dispatch                                                    | Reads `ADMIN_PIN_HASH`, checks `AuthDevices.known`, compares PIN hash, and reads/updates fail counter; PIN/device mutators (`setAdminPin`, `unlockAdmin`, `forgetAll`, `setDays`) also lock                                                                                                                                                        |
| `ClientsAccess.requireClient` | Checks `BAD_TOKENS` lockout counter before locking so locked bursts fail without queueing | Re-reads `BAD_TOKENS`, reads `Clients` via `REV_CLIENTS`-guarded `SheetCache` (180 s TTL; API revocations/rotations bump `REV_CLIENTS` immediately inside the lock, while direct manual row deletions in Google Sheets expire within 180 s unless revoked via the dashboard), checks `active`/`expires`, checks access key + `client_key:` counter |
| `KeysService.findByKey`       | Checks `editKey.enabled` and per-form `badkey:` lockout counter before locking            | Re-reads `badkey:`, hashes key, reads live `Responses` row via `findByKeyHash`, increments counter on miss; mutators (`editSubmission`, `cancelResponse`, `TransfersDecision.decide`, `cancelTransfer`) also re-verify `keyHash` inside their write lock and fail closed if omitted                                                                |

Keeping credential lookups inside `Lock.withLock` guarantees two invariants:

1. **Immediate revocation and rotation:** changing the PIN, revoking a client
   link, or resetting/cancelling an edit key takes effect on the very next
   locked request with no check-then-act window.
2. **No unauthenticated read amplification:** bursts of invalid guesses hit the
   pre-lock lockout fast-fail instead of fanning out concurrent `getValues()`
   calls against Sheets.

What **does** stay outside `Lock.withLock` is slow non-authoritative work:
form-rule validation, Drive sharing checks (`UrlFetchApp` / `DriveApp`),
confirmation emails (`MailApp`), and background sheet-view repainting.

### Apps Script quotas and operational traps

| Service / area                                               | Hard limit or trap                                                                                                                                  | Mandatory rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CacheService`                                               | **100 KiB** UTF-8 byte limit per value, **250**-char key limit, **21,600 s** (6 h) max TTL, best-effort eviction                                    | Measure UTF-8 byte length (Arabic UTF-8 uses 2 bytes/char, so `.length` undercounts). Guard or chunk with versioned manifests (`SheetCache`) before `cache.put` and **never cache unbounded `Responses` tables or PII**. Write- and `onEdit`-invalidated catalog tabs (`Forms`, `Lists`) use `SheetCache.putLongVersioned` (**1800 s** / 30 min TTL) guarded by `REV_FORMS` and `REV_LISTS`. Security-sensitive `Clients` authz rows (`sc:clients`, `REV_CLIENTS`) and separate-sheet non-PII summaries — reservation slot counts (`sc:slots:<formId>`, `REV_SLOTS`) and admin form editor counters (`sc:stats:<formId>`, `REV_STATS`) — stay on a **180 s** TTL with write-through invalidation inside `Lock.withLock` (direct manual row deletions in Google Sheets refresh within 180 s; API mutations invalidate immediately, and locked writes to `Forms`/`Lists`/`Responses` always read live Sheets) |
| `PropertiesService`                                          | **9 KiB** per property value, **500 KiB** total across all script properties                                                                        | Store only compact values (hashes, IDs, `dirty:<formId>` timestamps, trusted-device hashes). Never store form configs, responses, or download blobs in properties                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Sheets writes and deletes                                    | Each single-cell `setValue`, `setFormula`, `setBackground`, `setBorder`, or `deleteRow` is a full RPC (~150–400 ms)                                 | Batch into one `setValues`, `setFormulas`, `setBackgrounds`, `getRangeList(...).setBorder(...)`, or `deleteRows` call per batch/contiguous block; never mutate cells or frame blocks row by row in a loop                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| PDF export (`PrintService.exportPdf_`)                       | Apps Script buffers pending sheet mutations until execution ends; `UrlFetchApp.fetch` to `/export?format=pdf` reads Sheets server state immediately | Always call `SpreadsheetApp.flush()` after painting a print tab (`PrintReservations`, `PrintTeamList`) and **before** fetching the PDF export URL so the PDF reflects the just-written cells                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Background view rebuilds (`SheetViewsScheduler`)             | Formatting tinted tabs takes seconds per form; Apps Script kills any run at 6 minutes                                                               | Never repaint views inside a student request. Stamp `dirty:<formId>`, coalesce one `processDirtyViews` trigger `60 s` later (`VIEW_DELAY_MS_`) using the `views_booked` cache note (`BOOKED_NOTE_S_ = 300`), run without `Lock.withLock`, stop starting new forms after **4 minutes** (`VIEW_RUN_BUDGET_MS_ = 240000`), clear a mark only if unchanged, and re-book if anything remains                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Bulk Drive downloads (`backend/features/outputs/downloads/`) | 6-minute execution limit, ~50 MB single-file and zip ceiling                                                                                        | Batch team `refs` per request until the 40-file or 25 s budget is spent (chunking large job state in `SheetCache`), skip files above 45 MB (listed on **Not downloaded**), split zips at 40 MB, and stream zips in 3 MB ranged chunks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Backend bundle (`dist/Code.gs`)                              | V8 parses the whole deployed script on every cold start                                                                                             | `scripts/build/bundle-backend.js` minifies the joined bundle with `esbuild` (`target: "es2019"`, keeping all top-level entry points and module globals intact) and verifies syntax with `new vm.Script`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

---

## 4. Performance budgets and how to verify

### Published asset budgets

Measured on `pnpm run build:site` output (`_site/assets/bundles/`) and
`pnpm run build` (`dist/Code.gs`):

| Artifact                | Source files (dev)          | Published files                                                                                                                                   | Current size (raw / gzip)                          | Budget ceiling                             |
| ----------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------ |
| `index.html` bundles    | 11 CSS, 65 JS               | `index.css`, `index-print.css` (`media="print"`), `index.js` (`defer`) + inline config/prefetch                                                   | CSS ~26.9 KiB / 6.7 KiB; JS ~136.6 KiB / 46.3 KiB  | <= 60 KiB gzip combined (screen CSS + JS)  |
| `admin.html` bundles    | 24 CSS, 120 JS (initial)    | `admin.css`, `admin-print.css` (`media="print"`), `admin.js` (`defer`) + inline config/prefetch (excl. lazy `admin-timetable.*`, `admin-marks.*`) | CSS ~59.2 KiB / 12.0 KiB; JS ~249.6 KiB / 81.2 KiB | <= 100 KiB gzip combined (screen CSS + JS) |
| `admin-timetable` chunk | 2 CSS, 16 JS (`data-chunk`) | `admin-timetable.css`, `admin-timetable.js` (loaded on demand via `App.loadChunk("timetable")`)                                                   | CSS ~14.8 KiB / 2.9 KiB; JS ~55.5 KiB / 17.5 KiB   | Lazy (excluded from initial load)          |
| `admin-marks` chunk     | 1 CSS, 3 JS (`data-chunk`)  | `admin-marks.css`, `admin-marks.js` (loaded on demand via `App.loadChunk("marks")`)                                                               | CSS ~5.3 KiB / 1.2 KiB; JS ~10.0 KiB / 3.6 KiB     | Lazy (excluded from initial load)          |
| `viewer.html` bundles   | 14 CSS, 38 JS (initial)     | `viewer.css`, `viewer-print.css` (`media="print"`), `viewer.js` (`defer`) + inline config/prefetch (excl. lazy `viewer-marks.*`)                  | CSS ~37.3 KiB / 8.2 KiB; JS ~71.9 KiB / 25.5 KiB   | <= 35 KiB gzip combined (screen CSS + JS)  |
| `viewer-marks` chunk    | 1 CSS, 3 JS (`data-chunk`)  | `viewer-marks.css`, `viewer-marks.js` (loaded on demand via `App.loadChunk("marks")`)                                                             | CSS ~5.3 KiB / 1.2 KiB; JS ~10.0 KiB / 3.6 KiB     | Lazy (excluded from initial load)          |
| `dist/Code.gs`          | 129 domain + backend files  | 1 `esbuild`-minified Apps Script file                                                                                                             | ~219.3 KiB (minified ES2019)                       | <= 220 KiB raw                             |

Additional asset ceilings:

- **Screen-blocking CSS per page:** exactly **1** local stylesheet bundle;
  Google Fonts load asynchronously via `rel="preload" as="style"` + `onload` +
  `<noscript>`, and print stylesheets stay `media="print"`.
- **Local JS requests per page:** exactly **1** deferred bundle; `APP_CONFIG`
  and the T=0 boot prefetcher are inlined, and built HTML is minified.
- **Raster images:** binary `.webp` only, explicit `width`/`height`,
  `decoding="async"`, zero base64 text blobs.

### Backend RPC budgets per core endpoint

Steady-state warm-cache counts per request, enforced automatically in CI by
`tests/performance.test.js` against `w.metrics` in
`tests/harness/appsscript-mock.js` (zero `formatOps` on every read endpoint):

| Action                                       | `openById` | `getValues` | `setValues` | `propsGetAll` | `lockWait` | Why                                                                                                                                                                                                              |
| -------------------------------------------- | ---------- | ----------- | ----------- | ------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getForm` (team / task / WhatsApp)           | 0          | 0           | 0           | <= 1          | 0          | Served from revision-guarded `SheetCache` (`Forms` + `Lists`)                                                                                                                                                    |
| `getForm` (reservation)                      | 0          | 0           | 0           | <= 1          | 0          | Served from revision-guarded `SheetCache` (`Forms` + `Lists` + `sc:slots:<formId>`)                                                                                                                              |
| `submit` (reservation / team)                | <= 1       | <= 2        | 1           | <= 2          | 1          | Pre-lock validation + post-lock fresh read, in-place prop memo, 1 plain-text append (`formatOps <= 1`)                                                                                                           |
| `lookup` (edit key)                          | <= 1       | <= 1        | 0           | <= 2          | 1          | Pre-lock `badkey:` fast-fail; atomic lookup inside lock (`findByKeyHash` skips parsing other rows)                                                                                                               |
| `admin.forms.list`                           | 0          | 0           | 0           | <= 1          | 1          | Auth lock + 30 min `SheetCache` `Forms` read                                                                                                                                                                     |
| `admin.forms.get`                            | 0          | 0           | 0           | <= 1          | 1          | Auth lock + `SheetCache` (`Forms`, `Lists`, `sc:slots:<formId>`, `sc:stats:<formId>`)                                                                                                                            |
| `admin.login` / `clients.list` / `lists.get` | 0          | 0           | 0           | <= 1          | 1          | Auth lock + `SheetCache` reads; returns `forms` inline so login, Clients, and Lists take 1 round-trip                                                                                                            |
| `admin.submissions` (with `form`)            | <= 1       | <= 1        | 0           | <= 1          | 1          | Registry from `SheetCache`; single `Responses` read (skips `Transfers` on forms without a `Transfers` tab or `members` field; returns `form` and WhatsApp `matching` inline without creating `Requests` on read) |
| `admin.submissions` (key-booking, 20 teams)  | <= 2       | <= 2        | 0           | <= 1          | 1          | Single child `Responses` read + single parent `Responses` read (O(1) parent resolution, never N+1); skips `Transfers` on reservation forms                                                                       |
| `viewer.open`                                | <= 1       | <= 1        | 0           | <= 1          | 1          | Warm auth lock (`Clients` from `SheetCache`) + `Forms` from `SheetCache` + single `Responses` read                                                                                                               |
| `viewer.open` (key-booking, 20 teams)        | <= 2       | <= 2        | 0           | <= 1          | 1          | Warm auth lock (`lockHoldOps <= 4`) + `SheetCache` `Forms` + single child and parent `Responses` reads (O(1))                                                                                                    |
| `admin.marks.save`                           | <= 2       | <= 3        | 0           | <= 1          | <= 2       | Parent lookup outside lock; single-cell `writeMark` (`setValue: 1`, `setValues: 0`); leaves `REV_SLOTS` unchanged                                                                                                |
| `admin.print.marks` (20 teams)               | <= 2       | <= 2        | <= 2        | <= 1          | 1          | O(1) child and parent reads + batched header/member `setValues` (`setValue <= 1`, `formatOps <= 110`)                                                                                                            |
| `admin.keys.extend` (N keys)                 | <= 1       | <= 3        | <= 2        | <= 1          | <= 2       | Batched 2-column write (`keyExpires` + `updatedAt`) independent of N                                                                                                                                             |

### Verification commands

Run these commands after any change affecting frontend delivery, bundling,
caching, locking, or Sheets I/O:

```sh
pnpm run check          # Oxfmt, Oxlint, Stylelint, line width, JSDoc, constants, layer, structure and doc-link checks
pnpm test               # Full node:test suite, including performance budget guards in tests/performance.test.js
pnpm run build          # Builds esbuild-minified dist/Code.gs and prints file count and character size
API_URL=https://script.google.com/macros/s/<deployment-id>/exec pnpm run build:site
                        # Builds _site/ with per-page esbuild bundles, inline APP_CONFIG/prefetch, and version.json
pnpm run dev            # Unbundled local preview at http://localhost:8080 (PIN 4321) for browser DevTools checks
```

When changing backend hot paths, assert exact `w.metrics` ceilings in the
relevant `tests/backend/` suite (see [TESTING.md](../process/TESTING.md)) so
regressions fail CI before deployment. When changing frontend assets or HTML,
inspect `_site/assets/bundles/` sizes after `pnpm run build:site` and verify
DevTools Network (bundle count, `preconnect`, `media="print"`, `.webp` MIME) and
Application > Back/forward cache eligibility.
