const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");
const crypto = require("node:crypto");
const { JSDOM } = require("jsdom");
const { apiUrl, buildSite } = require("../../../scripts/build/build-site.js");
const { inlineConfigTag, minifyHtml } = require("../../../scripts/build/bundle-page.js");

const root = path.resolve(__dirname, "..", "..", "..");
const env = {
  API_URL: "https://script.google.com/macros/s/test-deployment/exec",
  APPS_SCRIPT_DEPLOYMENT_ID: "test-deployment",
  APPS_SCRIPT_ID: "test-script",
  CLASPRC_JSON: JSON.stringify({ tokens: { default: { refresh_token: "test-only" } } }),
};

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "forms-deployment-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sha12(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").slice(0, 12);
}

function inlineConfigOf(html) {
  const match = /<script>(window\.APP_CONFIG=[\s\S]*?)<\/script>/.exec(html);
  assert.ok(match, "page has an inline APP_CONFIG script");
  return match[1];
}

// Build once per file so bundle, URL, T=0 prefetch, and lazy-chunk tests share the artifact.
let sharedDir = "";
let sharedSite = "";
function getSharedSite() {
  if (!sharedSite) {
    sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), "forms-site-shared-"));
    sharedSite = buildSite(env, path.join(sharedDir, "site"));
    process.on("exit", () => fs.rmSync(sharedDir, { recursive: true, force: true }));
  }
  return sharedSite;
}

test("Deployment: API_URL validation, deployment matching, and CLI missing-URL failure", (t) => {
  const output = path.join(temp(t), "site");
  for (const value of [
    "",
    "PASTE_YOUR_WEB_APP_URL_HERE",
    "https://example.com/exec",
    "http://script.google.com/macros/s/test/exec",
    env.API_URL + "?key=bad",
    env.API_URL.replace("/exec", "/dev"),
    env.API_URL + "';alert(1)",
  ]) {
    assert.throws(() => buildSite({ API_URL: value }, output), /API_URL/);
    assert.equal(fs.existsSync(output), false);
  }
  assert.equal(apiUrl(env), env.API_URL);
  assert.throws(
    () => apiUrl({ ...env, APPS_SCRIPT_DEPLOYMENT_ID: "different" }),
    /same deployment/,
  );

  const cli = spawnSync(process.execPath, ["scripts/build/build-site.js"], {
    cwd: root,
    env: { ...process.env, API_URL: "" },
    encoding: "utf8",
  });
  assert.equal(cli.status, 1);
  assert.match(cli.stderr, /API_URL/);
});

test(
  "Deployment: built artifact layout, per-page ?v= bundles, CSS urls, HTML minification, " +
    "and version determinism",
  async (t) => {
    const dir = temp(t);
    const output = path.join(dir, "site");
    const sourceConfig = fs.readFileSync(path.join(root, "web/js/config.js"), "utf8");
    buildSite(env, output);
    fs.writeFileSync(path.join(output, "private-marker"), "must not be published");
    buildSite(env, output);
    assert.equal(fs.existsSync(path.join(output, "private-marker")), false);
    assert.deepEqual(fs.readdirSync(output).toSorted(), [
      ".nojekyll",
      "admin.html",
      "assets",
      "index.html",
      "version.json",
      "viewer.html",
    ]);
    assert.deepEqual(fs.readdirSync(path.join(output, "assets")).toSorted(), ["bundles", "img"]);

    const version = JSON.parse(fs.readFileSync(path.join(output, "version.json"), "utf8")).version;
    assert.match(version, /^[0-9a-f]{12}$/);
    const sharedVersion = JSON.parse(
      fs.readFileSync(path.join(getSharedSite(), "version.json"), "utf8"),
    ).version;
    assert.equal(version, sharedVersion, "deterministic version across identical builds");
    const moved = buildSite(
      { API_URL: env.API_URL.replace("test-deployment", "other-deployment") },
      path.join(dir, "moved"),
    );
    assert.notEqual(
      JSON.parse(fs.readFileSync(path.join(moved, "version.json"), "utf8")).version,
      version,
    );

    for (const [page, name] of [
      ["index.html", "index"],
      ["admin.html", "admin"],
      ["viewer.html", "viewer"],
    ]) {
      const html = fs.readFileSync(path.join(output, page), "utf8");
      const w = {};
      vm.runInContext(inlineConfigOf(html), vm.createContext({ window: w }));
      assert.equal(w.APP_CONFIG.VERSION, version);

      const allLinks = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]);
      const localStyles = allLinks.filter(
        (tag) => /\brel="stylesheet"/.test(tag) && /\bhref="(?:assets|shared)\//.test(tag),
      );
      const noNoscript = html.replace(/<noscript>[\s\S]*?<\/noscript>/gi, "");
      const extBlocking = [...noNoscript.matchAll(/<link\b[^>]*>/g)]
        .map((m) => m[0])
        .filter((tag) => /\brel="stylesheet"/.test(tag) && /\bhref="https?:\/\//.test(tag));
      assert.equal(extBlocking.length, 0);
      const fontPreloads = allLinks.filter(
        (tag) =>
          /\brel="preload"/.test(tag) &&
          /\bas="style"/.test(tag) &&
          /\bhref="https:\/\/fonts\.googleapis\.com\//.test(tag) &&
          /\bonload="[^"]*this\.onload\s*=\s*null;[^"]*this\.rel\s*=\s*'stylesheet'/.test(tag),
      );
      assert.equal(fontPreloads.length, 1);
      const noscriptMatch = /<noscript>([\s\S]*?)<\/noscript>/i.exec(html);
      assert.equal(
        /\bhref="([^"]+)"/.exec(/<link\b[^>]*>/.exec(noscriptMatch[1])[0])[1],
        /\bhref="([^"]+)"/.exec(fontPreloads[0])[1],
      );

      const screenStyles = localStyles.filter((tag) => !/\bmedia="print"/.test(tag));
      const printStyles = localStyles.filter((tag) => /\bmedia="print"/.test(tag));
      assert.equal(screenStyles.length, 1);
      assert.equal(printStyles.length, 1);
      assert.equal(
        /\bhref="([^"]+)"/.exec(screenStyles[0])[1],
        `assets/bundles/${name}.css?v=${sha12(path.join(output, `assets/bundles/${name}.css`))}`,
      );
      const printPath = `assets/bundles/${name}-print.css`;
      assert.equal(
        /\bhref="([^"]+)"/.exec(printStyles[0])[1],
        `${printPath}?v=${sha12(path.join(output, printPath))}`,
      );
      const localScripts = [
        ...html.matchAll(/<script\b[^>]*\bsrc="((?:assets|shared)\/[^"]+)"[^>]*><\/script>/g),
      ];
      assert.equal(localScripts.length, 1);
      assert.match(localScripts[0][0], /\bdefer\b/);
      assert.equal(
        localScripts[0][1],
        `assets/bundles/${name}.js?v=${sha12(path.join(output, `assets/bundles/${name}.js`))}`,
      );
      for (const m of html.matchAll(/<link\b[^>]*\bhref="(assets\/img\/[^"]+)"/g)) {
        const [file, stamp] = m[1].split("?v=");
        assert.equal(stamp, sha12(path.join(output, file)));
      }
      assert.equal(fs.readFileSync(path.join(root, "web", page), "utf8").includes("?v="), false);
    }

    // Verify viewer.js bundle runs cleanly against inlined APP_CONFIG.
    const viewerHtml = fs.readFileSync(path.join(output, "viewer.html"), "utf8");
    assert.equal(viewerHtml.includes("PASTE_") || viewerHtml.includes("test-only"), false);
    const calledUrls = [];
    const noop = () => {};
    const doc = {
      readyState: "complete",
      hidden: false,
      documentElement: { getAttribute: () => null, setAttribute: noop, removeAttribute: noop },
      addEventListener: noop,
      querySelector: () => null,
    };
    const win = {
      document: doc,
      sessionStorage: { getItem: () => "", setItem: noop },
      localStorage: { getItem: () => null, setItem: noop },
      matchMedia: () => ({ matches: false }),
      addEventListener: noop,
      setInterval: () => 0,
      MutationObserver: class {
        observe() {}
      },
      fetch: async (url) => {
        calledUrls.push(url);
        return { ok: true, json: async () => ({ ok: true, version }) };
      },
    };
    const ctx = vm.createContext({ window: win, document: doc, fetch: win.fetch, URLSearchParams });
    vm.runInContext(inlineConfigOf(viewerHtml), ctx);
    vm.runInContext(fs.readFileSync(path.join(output, "assets/bundles/viewer.js"), "utf8"), ctx);
    assert.ok(calledUrls.includes("version.json"));
    await win.App.api.admin("admin.forms.list");
    await win.App.api.call({ action: "getForm", slug: "test" });
    await win.App.api.viewer("viewer.data", "test-token");
    assert.deepEqual(
      calledUrls.filter((u) => u === env.API_URL),
      [env.API_URL, env.API_URL, env.API_URL],
    );
    assert.equal(fs.readFileSync(path.join(root, "web/js/config.js"), "utf8"), sourceConfig);

    // Check bundle list, rewritten CSS url()s, JS compilation, inline escaping, and HTML minifier.
    const bundlesDir = path.join(output, "assets/bundles");
    const files = fs.readdirSync(bundlesDir).toSorted();
    assert.deepEqual(files, [
      "admin-marks.css",
      "admin-marks.js",
      "admin-print.css",
      "admin-timetable.css",
      "admin-timetable.js",
      "admin.css",
      "admin.js",
      "index-print.css",
      "index.css",
      "index.js",
      "viewer-marks.css",
      "viewer-marks.js",
      "viewer-print.css",
      "viewer.css",
      "viewer.js",
    ]);
    let cssUrlCount = 0;
    for (const file of files.filter((f) => f.endsWith(".css"))) {
      for (const match of fs
        .readFileSync(path.join(bundlesDir, file), "utf8")
        .matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
        const raw = match[2].trim();
        if (/^(?:data:|https?:|\/\/|#)/.test(raw)) continue;
        cssUrlCount++;
        const [relPath, query] = raw.split("?");
        assert.ok(relPath.startsWith("../img/"));
        const target = path.resolve(bundlesDir, relPath);
        assert.equal(fs.existsSync(target), true);
        assert.equal((query || "").replace(/^v=/, "").replace(/#.*$/, ""), sha12(target));
      }
    }
    assert.ok(cssUrlCount >= 8);
    for (const file of files.filter((f) => f.endsWith(".js"))) {
      assert.doesNotThrow(
        () => new vm.Script(fs.readFileSync(path.join(bundlesDir, file), "utf8")),
      );
    }
    const escaped = inlineConfigTag({
      API_URL: "https://x/</script>\u2028\u2029",
      VERSION: "0123456789ab",
    });
    assert.equal(escaped.includes("</script></script>"), false);
    assert.ok(escaped.includes("\\u003c/script>") && escaped.includes("\\u2028\\u2029"));

    const minHtml = minifyHtml(
      [
        "<!-- leading -->",
        '<!doctype html><html lang="en"><head>',
        '<style>/* <!-- keep --> */ a{content:"  x  ";}</style>',
        '<script>// <!-- keep -->\nconst s="<div>  keep  </div>";</script></head>',
        '<body><p title="a > b" onload="if (a > b) go()">\n' +
          '  <a href="/a">foo</a>\n  <a href="/b">bar</a>\n</p>',
        "<pre-wrap>a</pre-wrap><!-- strip --><pre>  keep\n  indent  </pre></body></html>",
      ].join("\n"),
    );
    assert.equal(minHtml.includes("<!-- leading -->") || minHtml.includes("<!-- strip -->"), false);
    assert.ok(
      minHtml.includes("/* <!-- keep --> */") && minHtml.includes('const s="<div>  keep  </div>";'),
    );
    assert.ok(minHtml.includes('<a href="/a">foo</a> <a href="/b">bar</a>'));
    assert.ok(minHtml.includes("<pre-wrap>a</pre-wrap><pre>  keep\n  indent  </pre>"));
  },
);

test(
  "Deployment: built pages emit T=0 inline boot prefetchers in head that " +
    "compile and fire expected actions",
  (t) => {
    const output = getSharedSite();
    const cases = [
      {
        page: "index.html",
        location: { search: "?f=demo-form", hash: "" },
        session: {},
        expected: [{ action: "getForm", slug: "demo-form" }],
      },
      {
        page: "admin.html",
        location: { search: "", hash: "#/" },
        session: { fp_admin_pin: "4321" },
        local: { fp_admin_device: "dev-1" },
        expected: [{ action: "admin.forms.list" }],
        meta: [{ pin: "4321", device: "dev-1" }],
      },
      {
        page: "admin.html",
        location: { search: "", hash: "#/clients" },
        session: { fp_admin_pin: "4321" },
        local: { fp_admin_device: "dev-2" },
        expected: [{ action: "admin.clients.list" }],
        meta: [{ pin: "4321", device: "dev-2" }],
      },
      {
        page: "admin.html",
        location: { search: "", hash: "#/lists/sections" },
        session: { fp_admin_pin: "4321" },
        expected: [{ action: "admin.lists.get" }],
        meta: [{ pin: "4321", device: "" }],
      },
      {
        page: "admin.html",
        location: { search: "", hash: "#/f/demo-form" },
        session: { fp_admin_pin: "4321" },
        local: { fp_admin_device: "dev-4" },
        expected: [{ action: "admin.submissions", slug: "demo-form" }],
        meta: [{ slug: "demo-form", pin: "4321", device: "dev-4" }],
      },
      {
        page: "admin.html",
        location: { search: "", hash: "#/f/demo%20form/%73ettings" },
        session: { fp_admin_pin: "4321" },
        expected: [{ action: "admin.forms.get", id: "demo form" }],
        meta: [{ id: "demo form", pin: "4321", device: "" }],
      },
      {
        page: "admin.html",
        location: { search: "", hash: "#/f/demo-form/timetable" },
        session: { fp_admin_pin: "4321" },
        expected: [{ action: "admin.forms.get", id: "demo-form" }],
        meta: [{ id: "demo-form", pin: "4321", device: "" }],
      },
      {
        page: "admin.html",
        location: { search: "", hash: "#/new" },
        session: { fp_admin_pin: "4321" },
        expected: [],
      },
      {
        page: "viewer.html",
        location: { search: "?t=tok-1&f=demo-form", hash: "" },
        session: { fp_viewer_key_tok_unused: "x", "fp_viewer_key_tok-1": "123456" },
        expected: [
          { action: "viewer.open", token: "tok-1", slug: "demo-form", accessKey: "123456" },
        ],
      },
    ];
    for (const c of cases) {
      const html = fs.readFileSync(path.join(output, c.page), "utf8");
      const head = html.slice(0, html.indexOf("</head>"));
      const scripts = [...head.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      const cfgScript = scripts[scripts.length - 2];
      const bootScript = scripts[scripts.length - 1];
      assert.doesNotThrow(() => new vm.Script(bootScript));
      assert.equal(bootScript.includes("\\u003c") || /<\/script|<!--/i.test(bootScript), false);
      const sent = [];
      const win = {
        location: c.location,
        sessionStorage: { getItem: (k) => c.session[k] || null },
        localStorage: { getItem: (k) => c.local?.[k] || null },
        fetch: async (_url, opts) => {
          sent.push(JSON.parse(opts.body));
          return { ok: true, json: async () => ({ ok: true }) };
        },
      };
      const ctx = vm.createContext({ window: win, fetch: win.fetch, URLSearchParams });
      vm.runInContext(cfgScript, ctx);
      vm.runInContext(bootScript, ctx);
      assert.equal(win.__FP_BOOT__.length, c.expected.length);
      c.expected.forEach((exp, i) => {
        assert.equal(typeof win.__FP_BOOT__[i].at, "number");
        for (const [k, v] of Object.entries(exp)) assert.equal(sent[i][k], v);
        if (c.meta?.[i]) {
          for (const [k, v] of Object.entries(c.meta[i])) assert.equal(win.__FP_BOOT__[i][k], v);
        }
      });
    }

    for (const [page, url] of Object.entries({
      "index.html": "http://localhost/index.html?f=demo-form",
      "admin.html": "http://localhost/admin.html#/",
      "viewer.html": "http://localhost/viewer.html?t=tok-1",
    })) {
      const html = fs.readFileSync(path.join(output, page), "utf8");
      assert.equal(html.includes("<!--"), false);
      const dom = new JSDOM(html, { url, runScripts: "outside-only" });
      t.after(() => dom.window.close());
      const { window } = dom;
      const { document } = window;
      assert.equal(document.doctype?.name, "html");
      assert.ok(document.querySelector("#app"));
      assert.equal(
        document.querySelector("footer")?.textContent.replace(/\s+/g, " ").trim(),
        "Built with ❤️ by Mohamed Yehia",
      );
      const fontLink = document.querySelector('link[rel="preload"][as="style"]');
      vm.runInNewContext(`(function(){${fontLink.getAttribute("onload")}})`).call(fontLink);
      assert.equal(fontLink.rel, "stylesheet");
      assert.equal(fontLink.onload, null);

      window.localStorage.setItem("fp_theme", "dark");
      if (page === "admin.html") window.sessionStorage.setItem("fp_admin_pin", "4321");
      const sent = [];
      window.fetch = async (_u, o) => {
        sent.push(JSON.parse(o.body));
        return { ok: true, json: async () => ({ ok: true }) };
      };
      let started = 0;
      window.App = { admin: { start: () => started++ }, viewer: { start: () => started++ } };
      for (const s of document.querySelectorAll("script:not([src])")) window.eval(s.textContent);
      assert.equal(document.documentElement.getAttribute("data-theme"), "dark");
      assert.equal(window.APP_CONFIG.API_URL, env.API_URL);
      assert.equal(sent.length, 1);
      if (page !== "index.html") {
        document.dispatchEvent(new window.Event("DOMContentLoaded"));
        assert.equal(started, 1);
      }
    }
  },
);

test(
  "Deployment: admin.html extracts data-chunk=timetable into fingerprinted " +
    "lazy bundles with frozen manifest and partial-failure retry",
  async (t) => {
    const output = getSharedSite();
    const adminHtml = fs.readFileSync(path.join(output, "admin.html"), "utf8");
    assert.equal(adminHtml.includes("admin-timetable"), false);

    const ttCss = path.join(output, "assets/bundles/admin-timetable.css");
    const ttJs = path.join(output, "assets/bundles/admin-timetable.js");
    const adminJs = fs.readFileSync(path.join(output, "assets/bundles/admin.js"), "utf8");
    const dom = new JSDOM(adminHtml, {
      url: "http://localhost/admin.html#/",
      runScripts: "outside-only",
    });
    t.after(() => dom.window.close());
    const { window } = dom;
    window.__PAGE_NO_AUTOSTART__ = true;
    window.matchMedia = () => ({ matches: false, addEventListener() {} });
    window.fetch = async () => ({ ok: true, json: async () => ({ ok: true }) });
    window.eval(inlineConfigOf(adminHtml));
    window.eval(adminJs);

    const ttChunk = window.__FP_CHUNKS__?.timetable;
    assert.equal(Object.isFrozen(window.__FP_CHUNKS__), true, "__FP_CHUNKS__ manifest is frozen");
    assert.equal(Object.isFrozen(ttChunk), true, "each chunk manifest entry is frozen");
    assert.deepEqual(
      { ...ttChunk },
      {
        css: `assets/bundles/admin-timetable.css?v=${sha12(ttCss)}`,
        js: `assets/bundles/admin-timetable.js?v=${sha12(ttJs)}`,
      },
    );
    await window.App.loadChunk("toString");
    assert.equal(window.App.admin.timetable, undefined);

    let failCssOnce = true;
    const appended = [];
    const origAppend = window.document.head.appendChild.bind(window.document.head);
    window.document.head.appendChild = (el) => {
      appended.push(el);
      origAppend(el);
      if (el.tagName === "LINK" && failCssOnce) {
        failCssOnce = false;
        el.dispatchEvent(new window.Event("error"));
        return el;
      }
      if (el.tagName === "SCRIPT") window.eval(fs.readFileSync(ttJs, "utf8"));
      el.dispatchEvent(new window.Event("load"));
      return el;
    };
    await assert.rejects(() => window.App.loadChunk("timetable"), /Could not load/);
    assert.equal(appended.length, 2);
    assert.equal(appended[1].async, false);

    const p1 = window.App.loadChunk("timetable");
    const p2 = window.App.loadChunk("timetable");
    assert.equal(p1, p2, "concurrent calls share one cached chunk promise");
    await p1;
    assert.equal(appended.length, 3, "retry only re-fetches failed stylesheet");
    assert.equal(appended[2].tagName, "LINK");
    assert.equal(appended[2].getAttribute("href"), ttChunk.css);
    assert.equal(appended[1].getAttribute("src"), ttChunk.js);
    assert.equal(typeof window.App.admin.timetable, "function");
    window.__FP_CHUNKS__ = { bad: { js: "https://evil.example/chunk.js" } };
    await assert.rejects(() => window.App.loadChunk("bad"), /Invalid chunk URL/);
  },
);
