# Build pipeline: `dist/` and `_site/`

Local preview (`pnpm run dev`) needs **no build**. Publishing runs two small
steps: `pnpm run build` joins the backend source files into one file that Apps
Script accepts (`dist/Code.gs`), and `pnpm run build:site` bundles and minifies
each page's CSS and JavaScript with `esbuild` into `_site/`. This page explains
exactly what happens in both steps, who runs them, and why nothing is hidden.

## The short version

```
pnpm run build
```

runs `scripts/build/bundle-backend.js`, which writes two files into `dist/`:

| Output                 | Made from                                | You do                              |
| ---------------------- | ---------------------------------------- | ----------------------------------- |
| `dist/Code.gs`         | `domain/rules/` + every `backend/*.js`   | Actions pushes it with pinned clasp |
| `dist/appsscript.json` | `backend/appsscript.json` (copied as-is) | Actions pushes it with pinned clasp |

`dist/` is listed in `.gitignore`, so it is **not committed**. It is regenerated
from source whenever you need it: Actions builds it on every run and keeps it
as the `backend-dist` artifact, and `pnpm run setup` builds it locally for the
first deploy.

## What compiles `dist`

Only one program: `scripts/build/bundle-backend.js`. Nothing else, not GitHub, not
Google, not a hidden service. It joins the source files in dependency order,
minifies the bundle to ES2019 with `esbuild` (preserving all top-level Apps
Script entry points and module globals), and compiles it with Node's `vm.Script`.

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
flowchart TD
    subgraph sources["Source files you edit and commit"]
        rules["domain/rules/, domain/form-metadata/<br/>rules and form metadata, also loaded by the pages"]
        gs["backend/*.js<br/>23 modules"]
        manifest["backend/appsscript.json<br/>time zone, scopes, web app mode"]
    end

    cmd["pnpm run build"] --> bundler

    subgraph bundler["scripts/build/bundle-backend.js"]
        s1["1. list files<br/>the two domain files first, then platform/,<br/>then features/, main.js last"]
        s2["2. read each file, trim, add a header comment<br/>// ===== backend/main.js ====="]
        s3["3. join them into one string"]
        s4["4. compile the string with Node's vm.Script<br/>fail loudly on a syntax error"]
        s5["5. write dist/Code.gs"]
        s6["6. copy the manifest to dist/appsscript.json"]
        s1 --> s2 --> s3 --> s4 --> s5 --> s6
    end

    sources --> bundler
    bundler --> dist["dist/<br/>Code.gs and appsscript.json<br/>git-ignored"]
    dist --> push["Actions pushes dist with clasp"]
    push --> live["Deploy: new version of the web app"]
    classDef cDb fill:#F3E2B3,stroke:#B8892D,stroke-width:1.5px,color:#2F2418
    classDef cActor fill:#F4D9D3,stroke:#9A3328,stroke-width:1.5px,color:#2F2418
    classDef cDec fill:#FBEFC9,stroke:#C9A24A,stroke-width:1.5px,color:#2F2418
    classDef cEnd fill:#2F2418,stroke:#2F2418,color:#F8F1DD
    classDef cErr fill:#F6D5CF,stroke:#A12B1F,stroke-width:1.5px,color:#5A140C
    classDef cOk fill:#BFD9CF,stroke:#2E5A55,stroke-width:1.5px,color:#17302D
    class s4 cErr
```

### Step by step

1. **List the files.** `domain/enums.js`, the parts of `domain/rules/` and
   of `domain/form-metadata/`, each folder's `index.js` last, go first
   (`DOMAIN_FIRST` in the bundler) so the enums and the globals `Rules` and
   `FormMetadata` exist. Every `.js` file
   under `backend/` follows: `platform/` first, then `features/`, each in
   alphabetical order of its path, then `routes.js`, `entry-points.js` and
   `main.js` (`rankOf` in the bundler).
2. **Read, join and minify.** All source files are joined in order and minified
   to ES2019 with `esbuild` (`minify: true`, `target: "es2019"`), keeping every
   top-level Apps Script entry point and module global intact while cutting cold-start
   parse size.
3. **Check it compiles.** `new vm.Script(code, { filename: 'Code.gs' })` makes
   Node parse the whole bundle. If anything is wrong (a missing bracket, a stray
   character) the build stops with the exact line. You find out on your laptop,
   not after deploying.
4. **Write** `dist/Code.gs`.
5. **Copy the manifest** to `dist/appsscript.json`. It carries three things
   Apps Script needs: the time zone (`Africa/Cairo`), the permission scopes
   (Sheets, Drive, mail, external requests, triggers, menu UI), and the web app
   defaults (execute as the deploying user, open to anyone).

Typical output:

```
Bundled 114 files into dist/Code.gs (184000 chars).
```

## Why joining files is safe

Concatenation breaks code when order matters. This project keeps the order
down to one rule, so the bundler can stay simple:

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
    subgraph rule1["Rule 1: a namespace needs nothing to load"]
        fn["var ResponsesRules = (function () { ... })();<br/>reads other namespaces only inside its functions"]
    end
    subgraph rule2["Rule 2: routes.js comes after the namespaces"]
        reg["var Routes = Router.create([<br/>{ action: 'submit', access: Access.PUBLIC,<br/>handler: SubmissionsController.submit }, ...])"]
    end
    subgraph rule3["Rule 3: no handler runs while loading"]
        none["Router.create only checks and stores the rows.<br/>No handler runs until a request arrives."]
    end
    rule1 --> ok(("One order rule"))
    rule2 --> ok
    rule3 --> ok
    classDef cDb fill:#F3E2B3,stroke:#B8892D,stroke-width:1.5px,color:#2F2418
    classDef cActor fill:#F4D9D3,stroke:#9A3328,stroke-width:1.5px,color:#2F2418
    classDef cDec fill:#FBEFC9,stroke:#C9A24A,stroke-width:1.5px,color:#2F2418
    classDef cEnd fill:#2F2418,stroke:#2F2418,color:#F8F1DD
    classDef cErr fill:#F6D5CF,stroke:#A12B1F,stroke-width:1.5px,color:#5A140C
    classDef cOk fill:#BFD9CF,stroke:#2E5A55,stroke-width:1.5px,color:#17302D
    class ok cEnd
```

Each backend file defines one namespace, `var Name = (function () { ... })();`.
The function runs while the file loads, but it only declares the file's
functions and constants and returns the ones other files use; it calls into
another namespace only from inside those functions, which run later. So the
namespaces load in any order.

`routes.js` is the exception. Its rows, such as
`{ action: 'admin.clients.list', access: Access.ADMIN, handler: ClientsController.list }`,
read the namespaces while it loads, so `routes.js` comes after all of them
(`BACKEND_LAST` in the bundler). `Router.create` only checks and stores the
rows; the PIN check happens later, when a request arrives. `entry-points.js` and `main.js`
only declare functions, so they could go anywhere; they come last because they
read best at the end. The test suite loads the bundle in this exact order, so a
mistake here would fail every test.

## What is inside the final file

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
flowchart TD
    A["dist/Code.gs"] --> B["// ===== domain/rules/*.js =====<br/>the parts, then index.js creates the global Rules"]
    A --> C["// ===== backend/platform/... =====<br/>errors, sheet tables, lock, crypto, format, xlsx"]
    A --> D["// ===== backend/features/access/auth/auth.service.js =====<br/>PIN and admin wrapper"]
    A --> E["...  every other feature file, area by area:<br/>access, catalog, intake, outputs"]
    A --> F["// ===== backend/main.js =====<br/>doGet and doPost, the entry point"]
    classDef cDb fill:#F3E2B3,stroke:#B8892D,stroke-width:1.5px,color:#2F2418
    classDef cActor fill:#F4D9D3,stroke:#9A3328,stroke-width:1.5px,color:#2F2418
    classDef cDec fill:#FBEFC9,stroke:#C9A24A,stroke-width:1.5px,color:#2F2418
    classDef cEnd fill:#2F2418,stroke:#2F2418,color:#F8F1DD
    classDef cErr fill:#F6D5CF,stroke:#A12B1F,stroke-width:1.5px,color:#5A140C
    classDef cOk fill:#BFD9CF,stroke:#2E5A55,stroke-width:1.5px,color:#17302D
```

Google calls three kinds of function by name:

| Function                | Called when                                                                | Defined in                 |
| ----------------------- | -------------------------------------------------------------------------- | -------------------------- |
| `doPost(e)` / `doGet()` | A request reaches the web app address                                      | `main.js`                  |
| `onOpen()`              | The registry sheet opens (draws the **Forms Platform** menu)               | `menu.service.js`          |
| `processDirtyViews()`   | Once, a minute after a change (a time trigger it books and removes itself) | `sheet-views.scheduler.js` |

## The same bundle is what the tests run

This is the point that makes the pipeline trustworthy. The test harness calls
the **same function** (`bundleSource()`) and loads its output into a sandbox:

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
    src["source files"] --> bs["bundleSource()"]
    bs --> disk["pnpm run build<br/>writes dist/Code.gs<br/>what clasp deploys"]
    bs --> sandbox["tests: load the string<br/>into a sandbox with fake Google services"]
    classDef cDb fill:#F3E2B3,stroke:#B8892D,stroke-width:1.5px,color:#2F2418
    classDef cActor fill:#F4D9D3,stroke:#9A3328,stroke-width:1.5px,color:#2F2418
    classDef cDec fill:#FBEFC9,stroke:#C9A24A,stroke-width:1.5px,color:#2F2418
    classDef cEnd fill:#2F2418,stroke:#2F2418,color:#F8F1DD
    classDef cErr fill:#F6D5CF,stroke:#A12B1F,stroke-width:1.5px,color:#5A140C
    classDef cOk fill:#BFD9CF,stroke:#2E5A55,stroke-width:1.5px,color:#17302D
```

So a passing test means the **exact text** that is deployed works, not a
similar copy. The workflow pushes the same `backend-dist` artifact the tests ran.

## When to rebuild

| You changed                                   | Rebuild?             | Then                                                                            |
| --------------------------------------------- | -------------------- | ------------------------------------------------------------------------------- |
| Anything in `backend/` or `domain/rules/`     | Yes, Actions does it | Push to `master`; clasp pushes the bundle and updates the existing deployment   |
| `backend/appsscript.json` (scopes, time zone) | Yes, Actions does it | The same push carries the manifest                                              |
| Only files under `web/`                       | Site bundle only     | Push to `master`; Actions runs `pnpm run build:site` and publishes GitHub Pages |

Run `pnpm run build` yourself only to inspect the bundle or to run the tests
locally; a routine update needs no local build.

Note that `domain/rules/` is used by **both sides**: the browser copy ships
with the website and the server copy is inside the bundle. One push to `master`
updates both, the server first, and Pages is published only after the backend
deployment succeeds. The server is always the final judge.

## What GitHub builds and deploys

`.github/workflows/pages.yml` validates its own syntax with pinned actionlint,
runs the checks and the tests, and creates the `backend-dist` artifact.
For pushes to `master`, `pnpm run build:site` (`scripts/build/build-site.js`
and `scripts/build/bundle-page.js`) packages public files into `_site/`:

- Copies only the static image and icon assets (`web/img/` -> `_site/assets/img/`).
  Raw unbundled `assets/js/`, `assets/css/`, and `shared/` source files are not
  published in `_site/`.
- For each page (`index.html`, `admin.html`, `viewer.html`), concatenates its
  local screen stylesheets (and any `media="print"` stylesheets separately),
  rewrites every relative `url(...)` to resolve from `assets/bundles/` and
  stamps each target with `?v=<hash>`, minifies with `esbuild`, and writes
  `_site/assets/bundles/<page>.css` (and `<page>-print.css` where present).
- Concatenates the page's local scripts (excluding `assets/js/config.js`) in
  document order, minifies as classic ES2020 JavaScript with `esbuild`, and
  writes `_site/assets/bundles/<page>.js`. Stylesheets and scripts tagged with
  `data-chunk="<name>"` (such as the admin timetable editor) are extracted into
  separate fingerprinted `<page>-<chunk>.{css,js}` bundles, omitted from the
  initial HTML, and registered in `window.__FP_CHUNKS__` for on-demand loading
  via `App.loadChunk`.
- Computes a deterministic `siteVersion` from `API_URL`, the source pages, the
  copied images, and the minified bundles, then writes `_site/version.json`.
- Rewrites each page into `_site/` with an inline `window.APP_CONFIG` script
  (`API_URL` and `VERSION`, `<`, U+2028, and U+2029 escaped) and a tiny inline
  T=0 boot prefetcher (`window.__FP_BOOT__`) in `<head>`, one screen CSS bundle
  link, one optional `media="print"` CSS bundle link, non-blocking Google Fonts
  (`rel="preload" as="style"` + `onload` + `<noscript>`), one deferred JS bundle
  script, and `?v=`-stamped static image/manifest `<link>` tags, then minifies
  the emitted HTML while keeping `<script>`, `<style>`, `<pre>`, and `<textarea>`
  blocks verbatim. The pages in
  the repository stay unstamped and unbundled for `pnpm run dev` and the DOM
  tests. Invalid `API_URL` configuration fails before any artifact is uploaded.
  `web/js/app/fresh.js` compares `APP_CONFIG.VERSION` with `version.json` to
  bring an open page up to date
  ([WORKAROUNDS.md, 24](WORKAROUNDS.md#24-a-browser-keeps-showing-the-old-site-after-a-publish)).

The Apps Script job generates ignored `.clasp.json` and private credentials
from `APPS_SCRIPT_ID`, `APPS_SCRIPT_DEPLOYMENT_ID`, `API_URL`, and the
`CLASPRC_JSON` secret. Pinned clasp pushes the tested backend artifact and
updates the existing deployment ID. Only after that succeeds does Pages publish
the configured `site-dist` artifact. Pull requests and feature branch dispatches
cannot deploy. Deployment runs are serialized rather than cancelled midway.

**Pages Source must be GitHub Actions.** Deploying from a branch serves the
source placeholder and never runs the configuration generator. See
[DEPLOY.md](../operations/DEPLOY.md#updating-later) for setup and manual recovery.

## Troubleshooting

| Symptom                                                | Cause                                                                                         | Fix                                                                         |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `pnpm run build` prints a syntax error with a line     | A real typo in a source file                                                                  | Fix it; the line number refers to the joined file                           |
| `dist/` is missing                                     | It is git-ignored and was not built on this machine                                           | `pnpm install` then `pnpm run build`                                        |
| Backend change is not live after a push                | The **Deploy Google Apps Script** job failed or was skipped (not `master`, or a pull request) | Open the run in the Actions tab and fix the reported variable or credential |
| Manual recovery: pasted code has no effect             | You saved but did not create a **New version** of the deployment                              | Deploy > Manage deployments > pencil > New version                          |
| Manual recovery: `Rules is not defined` in Apps Script | the rules were not pasted (partial paste)                                                     | Paste the whole `Code.gs` from the `backend-dist` artifact                  |
| Menu **Forms Platform** missing                        | Sheet not reloaded after saving the script                                                    | Reload the sheet and wait a few seconds                                     |
