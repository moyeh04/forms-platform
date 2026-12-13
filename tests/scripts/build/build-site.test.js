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
  CLASPRC_JSON: JSON.stringify({
    tokens: { default: { refresh_token: "test-only" } },
  }),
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

test("Deployment: missing or malformed API_URL cannot produce a site artifact", (t) => {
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
});

test("Deployment: API_URL must match the deployment being updated", () => {
  assert.equal(apiUrl(env), env.API_URL);
  assert.throws(
    () => apiUrl({ ...env, APPS_SCRIPT_DEPLOYMENT_ID: "different" }),
    /same deployment/,
  );
});

test(
  "Deployment: built pages inline the variable URL, ship only bundles and " +
    "images, and run cleanly",
  async (t) => {
    const output = path.join(temp(t), "site");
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
    assert.equal(fs.existsSync(path.join(output, "assets/js")), false);
    assert.equal(fs.existsSync(path.join(output, "assets/css")), false);
    assert.equal(fs.existsSync(path.join(output, "shared")), false);

    const version = JSON.parse(fs.readFileSync(path.join(output, "version.json"), "utf8")).version;
    const calledUrls = [];
    const pageHtml = fs.readFileSync(path.join(output, "viewer.html"), "utf8");
    assert.equal(pageHtml.includes("PASTE_"), false);
    assert.equal(pageHtml.includes("test-only"), false);

    const configScript = inlineConfigOf(pageHtml);
    const noop = () => {};
    const doc = {
      readyState: "complete",
      hidden: false,
      documentElement: {
        getAttribute: () => null,
        setAttribute: noop,
        removeAttribute: noop,
      },
      addEventListener: noop,
      querySelector: () => null,
    };
    const window = {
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
    const context = vm.createContext({
      window,
      document: doc,
      fetch: window.fetch,
      URLSearchParams,
    });
    vm.runInContext(configScript, context);
    assert.equal(window.APP_CONFIG.API_URL, env.API_URL);
    assert.equal(window.APP_CONFIG.VERSION, version);
    vm.runInContext(
      fs.readFileSync(path.join(output, "assets/bundles/viewer.js"), "utf8"),
      context,
    );
    assert.ok(
      calledUrls.includes("version.json"),
      "fresh.js queries version.json from the minified bundle",
    );
    await window.App.api.admin("admin.forms.list");
    await window.App.api.call({ action: "getForm", slug: "test" });
    await window.App.api.viewer("viewer.data", "test-token");
    assert.deepEqual(
      calledUrls.filter((u) => u === env.API_URL),
      [env.API_URL, env.API_URL, env.API_URL],
    );
    assert.equal(fs.readFileSync(path.join(root, "web/js/config.js"), "utf8"), sourceConfig);
  },
);

test(
  "Deployment: each built page loads one screen CSS, optional print CSS, " +
    "and one deferred JS bundle stamped with ?v=",
  (t) => {
    const dir = temp(t);
    const output = buildSite(env, path.join(dir, "site"));
    const version = JSON.parse(fs.readFileSync(path.join(output, "version.json"), "utf8")).version;
    assert.match(version, /^[0-9a-f]{12}$/);

    const expectations = [
      { page: "index.html", name: "index", hasPrint: true },
      { page: "admin.html", name: "admin", hasPrint: true },
      { page: "viewer.html", name: "viewer", hasPrint: true },
    ];
    for (const { page, name, hasPrint } of expectations) {
      const html = fs.readFileSync(path.join(output, page), "utf8");
      const window = {};
      vm.runInContext(inlineConfigOf(html), vm.createContext({ window }));
      assert.equal(window.APP_CONFIG.VERSION, version, page + " carries the build version");

      const allLinks = [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]);
      const localStyles = allLinks.filter(
        (tag) => /\brel="stylesheet"/.test(tag) && /\bhref="(?:assets|shared)\//.test(tag),
      );
      const htmlWithoutNoscript = html.replace(/<noscript>[\s\S]*?<\/noscript>/gi, "");
      const blockingExternalStyles = [...htmlWithoutNoscript.matchAll(/<link\b[^>]*>/g)]
        .map((m) => m[0])
        .filter((tag) => /\brel="stylesheet"/.test(tag) && /\bhref="https?:\/\//.test(tag));
      assert.equal(
        blockingExternalStyles.length,
        0,
        page + " has no render-blocking external stylesheet outside <noscript>",
      );
      const fontPreloads = allLinks.filter(
        (tag) =>
          /\brel="preload"/.test(tag) &&
          /\bas="style"/.test(tag) &&
          /\bhref="https:\/\/fonts\.googleapis\.com\//.test(tag) &&
          /\bonload="[^"]*this\.onload\s*=\s*null;[^"]*this\.rel\s*=\s*'stylesheet'/.test(tag),
      );
      assert.equal(fontPreloads.length, 1, page + " preloads Google Fonts non-blockingly");
      const preloadHref = /\bhref="([^"]+)"/.exec(fontPreloads[0])[1];
      const noscriptMatch = /<noscript>([\s\S]*?)<\/noscript>/i.exec(html);
      assert.ok(noscriptMatch, page + " includes a <noscript> Google Fonts fallback");
      const noscriptLink = /<link\b[^>]*>/.exec(noscriptMatch[1]);
      assert.ok(noscriptLink, page + " <noscript> contains a <link>");
      assert.match(noscriptLink[0], /\brel="stylesheet"/, page + " <noscript> link is stylesheet");
      assert.equal(
        /\bhref="([^"]+)"/.exec(noscriptLink[0])[1],
        preloadHref,
        page + " <noscript> font href matches preload href",
      );
      const screenStyles = localStyles.filter((tag) => !/\bmedia="print"/.test(tag));
      const printStyles = localStyles.filter((tag) => /\bmedia="print"/.test(tag));
      assert.equal(screenStyles.length, 1, page + " has exactly one screen CSS bundle");
      assert.equal(printStyles.length, hasPrint ? 1 : 0, page + " print CSS bundle count");

      const screenHref = /\bhref="([^"]+)"/.exec(screenStyles[0])[1];
      assert.equal(
        screenHref,
        `assets/bundles/${name}.css?v=${sha12(path.join(output, `assets/bundles/${name}.css`))}`,
      );
      if (hasPrint) {
        const printHref = /\bhref="([^"]+)"/.exec(printStyles[0])[1];
        const printFile = `assets/bundles/${name}-print.css`;
        assert.equal(printHref, `${printFile}?v=${sha12(path.join(output, printFile))}`);
      }

      const localScripts = [
        ...html.matchAll(/<script\b[^>]*\bsrc="((?:assets|shared)\/[^"]+)"[^>]*><\/script>/g),
      ];
      assert.equal(localScripts.length, 1, page + " has exactly one local JS bundle");
      assert.match(localScripts[0][0], /\bdefer\b/, page + " JS bundle is deferred");
      const jsFile = `assets/bundles/${name}.js`;
      assert.equal(localScripts[0][1], `${jsFile}?v=${sha12(path.join(output, jsFile))}`);

      const imgLinks = [...html.matchAll(/<link\b[^>]*\bhref="(assets\/img\/[^"]+)"/g)].map(
        (m) => m[1],
      );
      assert.ok(imgLinks.length >= 4, page + " stamps static image and manifest links");
      for (const addr of imgLinks) {
        const [file, stamp] = addr.split("?v=");
        assert.equal(stamp, sha12(path.join(output, file)), page + ": " + file);
      }

      assert.equal(
        fs.readFileSync(path.join(root, "web", page), "utf8").includes("?v="),
        false,
        "the source page is not stamped",
      );
    }

    // Deterministic version across identical builds, changes with API_URL.
    const again = buildSite(env, path.join(dir, "again"));
    assert.equal(
      fs.readFileSync(path.join(again, "version.json"), "utf8"),
      fs.readFileSync(path.join(output, "version.json"), "utf8"),
    );
    const moved = buildSite(
      { API_URL: env.API_URL.replace("test-deployment", "other-deployment") },
      path.join(dir, "moved"),
    );
    assert.notEqual(
      JSON.parse(fs.readFileSync(path.join(moved, "version.json"), "utf8")).version,
      version,
      "a new backend address is a new version",
    );
  },
);

test(
  "Deployment: CSS bundle url() references resolve to real fingerprinted " +
    "assets and JS bundles parse cleanly",
  (t) => {
    const output = buildSite(env, path.join(temp(t), "site"));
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
      const css = fs.readFileSync(path.join(bundlesDir, file), "utf8");
      for (const match of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) {
        const raw = match[2].trim();
        if (/^(?:data:|https?:|\/\/|#)/.test(raw)) continue;
        cssUrlCount++;
        const [relPath, query] = raw.split("?");
        assert.ok(relPath.startsWith("../img/"), `${file}: rewritten path ${raw}`);
        assert.match(query || "", /^v=[0-9a-f]{12}(?:#.*)?$/, `${file}: stamped url ${raw}`);
        const target = path.resolve(bundlesDir, relPath);
        assert.equal(fs.existsSync(target), true, `${file}: ${relPath} exists in _site/`);
        const stamp = query.replace(/^v=/, "").replace(/#.*$/, "");
        assert.equal(stamp, sha12(target), `${file}: ${relPath} fingerprint matches`);
      }
    }
    assert.ok(cssUrlCount >= 8, "checked rewritten CSS asset urls across bundles");

    for (const file of files.filter((f) => f.endsWith(".js"))) {
      const code = fs.readFileSync(path.join(bundlesDir, file), "utf8");
      assert.doesNotThrow(() => new vm.Script(code, { filename: file }));
    }

    const escaped = inlineConfigTag({
      API_URL: "https://x/</script>\u2028\u2029",
      VERSION: "0123456789ab",
    });
    assert.equal(escaped.includes("</script></script>"), false);
    assert.ok(escaped.includes("\\u003c/script>"));
    assert.equal(escaped.includes("\u2028"), false, "U+2028 is escaped in inline config");
    assert.equal(escaped.includes("\u2029"), false, "U+2029 is escaped in inline config");
    assert.ok(escaped.includes("\\u2028\\u2029"));

    const rawHtml = [
      "<!-- leading comment -->",
      "<!doctype html>",
      '<html lang="en">',
      "  <head>",
      "    <!-- head\n comment -->",
      '    <link rel="preload" as="style" href="https://example.com" onload="a = 1;\n b = 2;" />',
      "    <style>",
      "      /* <!-- keep css comment --> */",
      '      a { content: "  x  "; }',
      "    </style>",
      "    <script>",
      "      // <!-- keep js comment -->",
      '      const s = "<div>  keep  </div>";',
      "    </script>",
      "  </head>",
      "  <body>",
      '    <p title="  keep  ">Built with <span>hi</span> by',
      '      <a href="/x"',
      "        >Name</a",
      "      ></p>",
      "    <span>a</span> <span>b</span>",
      "    <pre>  keep\n  indent  </pre>",
      "  </body>",
      "</html>",
      "",
    ].join("\n");
    const minHtml = minifyHtml(rawHtml);
    assert.equal(minHtml.includes("leading comment"), false, "strips leading HTML comment");
    assert.equal(minHtml.includes("head\n comment"), false, "strips multi-line HTML comment");
    assert.ok(minHtml.includes("/* <!-- keep css comment --> */"), "preserves style block");
    assert.ok(minHtml.includes('const s = "<div>  keep  </div>";'), "preserves script strings");
    assert.ok(minHtml.includes("// <!-- keep js comment -->"), "preserves comments inside script");
    assert.ok(minHtml.includes('title="  keep  "'), "preserves quoted attribute whitespace");
    assert.ok(minHtml.includes('onload="a = 1;\n b = 2;"'), "preserves quoted onload handler");
    assert.ok(minHtml.includes('by <a href="/x">Name</a>'), "preserves inline space and tag close");
    assert.ok(minHtml.includes("<span>a</span> <span>b</span>"), "preserves inline tag spacing");
    assert.ok(minHtml.includes("<pre>  keep\n  indent  </pre>"), "preserves pre block verbatim");
    assert.equal(
      minifyHtml('<div title="a > b" onload="if (a > b) go()">x</div>'),
      '<div title="a > b" onload="if (a > b) go()">x</div>',
      "preserves space-gt inside quoted attributes",
    );
    assert.equal(
      minifyHtml('<p>\n  <a href="/a">foo</a>\n  <a href="/b">bar</a>\n</p>'),
      '<p><a href="/a">foo</a> <a href="/b">bar</a></p>',
      "preserves space between wrapped inline siblings",
    );
    assert.equal(
      minifyHtml("hello <b>world</b>"),
      "hello <b>world</b>",
      "preserves leading non-whitespace text before first tag",
    );
    assert.equal(
      minifyHtml("<pre-wrap>a</pre-wrap><!-- strip --><p>  x  </p><pre>  b  </pre>"),
      "<pre-wrap>a</pre-wrap><p> x </p><pre>  b  </pre>",
      "does not confuse hyphenated custom elements with raw pre blocks",
    );
  },
);

test("Deployment: command line returns failure when API_URL is missing", () => {
  const result = spawnSync(process.execPath, ["scripts/build/build-site.js"], {
    cwd: root,
    env: { ...process.env, API_URL: "" },
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /API_URL/);
});

test(
  "Deployment: built pages emit T=0 inline boot prefetchers in head that " +
    "compile and fire expected actions",
  (t) => {
    const output = buildSite(env, path.join(temp(t), "site"));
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
        location: { search: "", hash: "#/lists" },
        session: { fp_admin_pin: "4321" },
        local: { fp_admin_device: "dev-3" },
        expected: [{ action: "admin.lists.get" }],
        meta: [{ pin: "4321", device: "dev-3" }],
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
        location: { search: "", hash: "#/f/demo-form/settings" },
        session: { fp_admin_pin: "4321" },
        local: { fp_admin_device: "dev-5" },
        expected: [{ action: "admin.forms.get", id: "demo-form" }],
        meta: [{ id: "demo-form", pin: "4321", device: "dev-5" }],
      },
      {
        page: "admin.html",
        location: { search: "", hash: "#/f/demo-form/questions" },
        session: { fp_admin_pin: "4321" },
        expected: [{ action: "admin.forms.get", id: "demo-form" }],
        meta: [{ id: "demo-form", pin: "4321", device: "" }],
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
        location: { search: "", hash: "#/f/demo%20form/%73ettings" },
        session: { fp_admin_pin: "4321" },
        expected: [{ action: "admin.forms.get", id: "demo form" }],
        meta: [{ id: "demo form", pin: "4321", device: "" }],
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
      assert.ok(scripts.length >= 3, `${c.page} has theme, APP_CONFIG and boot prefetch in <head>`);
      const cfgScript = scripts[scripts.length - 2];
      const bootScript = scripts[scripts.length - 1];
      assert.doesNotThrow(() => new vm.Script(bootScript, { filename: c.page + ":boot" }));
      assert.equal(bootScript.includes("\\u003c"), false, "raw boot JS is not backslash-mangled");
      assert.equal(
        /<\/script|<!--/i.test(bootScript),
        false,
        "boot JS has no HTML close sequences",
      );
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
      assert.equal(win.__FP_BOOT__.length, c.expected.length, `${c.page} ${c.location.hash} count`);
      c.expected.forEach((exp, i) => {
        assert.equal(typeof win.__FP_BOOT__[i].at, "number", "boot entry stamps numeric at");
        for (const [k, v] of Object.entries(exp)) {
          assert.equal(sent[i][k], v, `${c.page} prefetch[${i}].${k}`);
        }
        if (c.meta?.[i]) {
          for (const [k, v] of Object.entries(c.meta[i])) {
            assert.equal(win.__FP_BOOT__[i][k], v, `${c.page} meta[${i}].${k}`);
          }
        }
      });
    }

    const pageUrls = {
      "index.html": "http://localhost/index.html?f=demo-form",
      "admin.html": "http://localhost/admin.html#/",
      "viewer.html": "http://localhost/viewer.html?t=tok-1",
    };
    for (const [page, url] of Object.entries(pageUrls)) {
      const html = fs.readFileSync(path.join(output, page), "utf8");
      assert.equal(html.includes("<!--"), false, `${page} strips HTML comments`);
      const dom = new JSDOM(html, { url, runScripts: "outside-only" });
      t.after(() => dom.window.close());
      const { window } = dom;
      const { document } = window;
      assert.equal(document.doctype?.name, "html", `${page} parses html5 doctype`);
      assert.ok(document.querySelector("#app"), `${page} parses #app root`);
      assert.equal(
        document.querySelector("footer")?.textContent.replace(/\s+/g, " ").trim(),
        "Built with ❤️ by Mohamed Yehia",
        `${page} preserves footer text spacing`,
      );
      const fontLink = document.querySelector('link[rel="preload"][as="style"]');
      assert.ok(fontLink, `${page} parses preload font link`);
      vm.runInNewContext(`(function(){${fontLink.getAttribute("onload")}})`).call(fontLink);
      assert.equal(fontLink.rel, "stylesheet", `${page} font onload flips rel to stylesheet`);
      assert.equal(fontLink.onload, null, `${page} font onload clears handler`);

      window.localStorage.setItem("fp_theme", "dark");
      if (page === "admin.html") window.sessionStorage.setItem("fp_admin_pin", "4321");
      const sent = [];
      window.fetch = async (_u, o) => {
        sent.push(JSON.parse(o.body));
        return { ok: true, json: async () => ({ ok: true }) };
      };
      let started = 0;
      window.App = {
        admin: { start: () => started++ },
        viewer: { start: () => started++ },
      };
      const inlineScripts = [...document.querySelectorAll("script:not([src])")];
      assert.ok(inlineScripts.length >= 3, `${page} has inline head/body scripts`);
      for (const s of inlineScripts) window.eval(s.textContent);
      assert.equal(
        document.documentElement.getAttribute("data-theme"),
        "dark",
        `${page} inline theme script applies fp_theme`,
      );
      assert.equal(window.APP_CONFIG.API_URL, env.API_URL, `${page} inline APP_CONFIG runs`);
      assert.equal(sent.length, 1, `${page} inline boot prefetcher fires in JSDOM`);
      if (page !== "index.html") {
        document.dispatchEvent(new window.Event("DOMContentLoaded"));
        assert.equal(started, 1, `${page} inline DOMContentLoaded startup runs cleanly`);
      }
    }
  },
);

test(
  "Deployment: admin.html extracts data-chunk=timetable into fingerprinted " +
    "lazy bundles and registers __FP_CHUNKS__.timetable",
  async (t) => {
    const output = buildSite(env, path.join(temp(t), "site"));
    const adminHtml = fs.readFileSync(path.join(output, "admin.html"), "utf8");
    assert.equal(
      adminHtml.includes("admin-timetable"),
      false,
      "initial admin.html does not eagerly load timetable chunk",
    );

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
    assert.equal(
      window.App.admin.timetable,
      undefined,
      "timetable code absent from initial bundle",
    );

    // Partial failure (CSS fails while JS succeeds) retries only the failed asset
    // without re-injecting the already-loaded sibling, and scripts use async = false.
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
    assert.equal(appended.length, 2, "first attempt injects both stylesheet and script");
    assert.equal(appended[1].async, false, "lazy script preserves ordered non-async execution");

    const p1 = window.App.loadChunk("timetable");
    const p2 = window.App.loadChunk("timetable");
    assert.equal(p1, p2, "concurrent calls share one cached chunk promise");
    await p1;
    assert.equal(
      appended.length,
      3,
      "retry only re-fetches failed stylesheet, never duplicates JS",
    );
    assert.equal(appended[2].tagName, "LINK");
    assert.equal(appended[2].getAttribute("href"), ttChunk.css);
    assert.equal(appended[1].getAttribute("src"), ttChunk.js);
    assert.equal(
      typeof window.App.admin.timetable,
      "function",
      "chunk defines App.admin.timetable",
    );
    window.__FP_CHUNKS__ = { bad: { js: "https://evil.example/chunk.js" } };
    await assert.rejects(() => window.App.loadChunk("bad"), /Invalid chunk URL/);
  },
);
