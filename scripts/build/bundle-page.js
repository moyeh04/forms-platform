/**
 * Bundles and minifies one HTML page's local CSS and JS into
 * `_site/assets/bundles/`, fingerprints CSS `url(...)` assets, inlines
 * `APP_CONFIG` plus a T=0 boot prefetcher in `<head>`, and stamps static links.
 */
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const { sourceOf } = require("./site-map.js");

const ROOT = path.resolve(__dirname, "..", "..");
const BUNDLES_DIR = "assets/bundles";
const CONFIG_SRC = "assets/js/config.js";
const JS_TARGET = ["es2020"];
const BOOT_TIMEOUT_MS = 30000;

const LINK_LINE = /([ \t]*)(<link\b[^>]*>)(\r?\n?)/g;
const SCRIPT_LINE =
  /([ \t]*)<script\b[^>]*\bsrc="((?:assets|shared)\/[^"?#]+)"[^>]*><\/script>(\r?\n?)/g;
const HEAD_CLOSE = /([ \t]*)<\/head>/i;
const REL_ATTR = /\brel="([^"]+)"/;
const HREF_ATTR = /\bhref="([^"]+)"/;
const MEDIA_ATTR = /\bmedia="([^"]+)"/;
const LOCAL_ASSET = /^(?:assets|shared)\/[^?#]+$/;
const LOCAL_IMG_HREF = /(<link\b[^>]*\bhref=")(assets\/img\/[^"?#]+)"/g;
const CSS_COMMENT_OR_URL = /\/\*[\s\S]*?\*\/|url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const EXTERNAL_URL = /^(?:data:|https?:|\/\/|#)/i;
const URL_PARTS = /^([^?#]*)(.*)$/;
const UNSAFE_INLINE_SCRIPT = /<\/script|<!--/i;

const BOOT_PREFETCH_BY_PAGE = {
  "index.html":
    "var q=new URLSearchParams(window.location.search);" +
    'var s=(q.get("f")||window.location.hash.replace("#","")||"").trim();' +
    'if(s)send("getForm",{slug:s},{action:"getForm",slug:s});',
  "admin.html":
    'var pin=window.sessionStorage.getItem("fp_admin_pin")||"";if(!pin)return;' +
    'var dev="";try{dev=window.localStorage.getItem("fp_admin_device")||"";}catch{}' +
    "var adm={pin:pin,device:dev};" +
    'var h=(window.location.hash||"").replace(/^#\\/?/,"").split("/").filter(Boolean);' +
    'if(!h.length||h[0]==="clients"||h[0]==="lists")' +
    'send("admin.forms.list",{pin:pin,device:dev},{action:"admin.forms.list",admin:adm});' +
    'else if(h[0]==="f"&&h[1]&&h[2]!=="settings"&&h[2]!=="questions"&&h[2]!=="timetable"){' +
    "var slug=decodeURIComponent(h[1]);" +
    'send("admin.submissions",{slug:slug,pin:pin,device:dev},' +
    '{action:"admin.submissions",slug:slug,admin:adm});}',
  "viewer.html":
    'var q=new URLSearchParams(window.location.search);var t=q.get("t")||"";if(!t)return;' +
    'var f=q.get("f")||"";var k="";' +
    'try{k=window.sessionStorage.getItem("fp_viewer_key_"+t)||"";}catch{}' +
    'var body={action:"viewer.open",token:t};if(f)body.slug=f;if(k)body.accessKey=k;' +
    'send("viewer.open",{token:t,slug:f,key:k},body);',
};

/**
 * Reads the UTF-8 source text of a published site asset.
 * @param {string} publishedPath Published path such as `assets/css/theme.css`.
 * @return {string} The source text.
 */
function readSource(publishedPath) {
  const src = sourceOf(publishedPath);
  if (!src) throw new Error(`Unknown site asset: ${publishedPath}`);
  return fs.readFileSync(path.join(ROOT, src), "utf8");
}

/**
 * Reads `rel`, `href`, and `media` attributes from a `<link>` tag.
 * @param {string} tag The `<link>` tag text.
 * @return {{rel: string, href: string, media: string}} Parsed attributes.
 */
function parseLink(tag) {
  return {
    rel: REL_ATTR.exec(tag)?.[1] || "",
    href: HREF_ATTR.exec(tag)?.[1] || "",
    media: MEDIA_ATTR.exec(tag)?.[1] || "",
  };
}

/**
 * Collects a page's local stylesheets and scripts in document order.
 * @param {string} html Source page HTML.
 * @return {{screenCss: !Array<string>, printCss: !Array<string>,
 *     scripts: !Array<string>}} Asset paths to bundle.
 */
function collectAssets(html) {
  const screenCss = [];
  const printCss = [];
  const scripts = [];
  for (const match of html.matchAll(LINK_LINE)) {
    const { rel, href, media } = parseLink(match[2]);
    if (rel !== "stylesheet" || !LOCAL_ASSET.test(href)) continue;
    if (media === "print") printCss.push(href);
    else if (!media || media === "all" || media === "screen") screenCss.push(href);
    else throw new Error(`Unsupported stylesheet media "${media}" on ${href}.`);
  }
  for (const match of html.matchAll(SCRIPT_LINE)) {
    if (match[2] !== CONFIG_SRC) scripts.push(match[2]);
  }
  return { screenCss, printCss, scripts };
}

/**
 * Rewrites local `url(...)` paths in CSS to fingerprinted bundle-relative paths.
 * @param {string} css Stylesheet text.
 * @param {{cssPath: string, output: string,
 *     hash: function(...(string|!Buffer)): string}} opts Rewriting context.
 * @return {string} Rewritten CSS.
 */
function rewriteCssUrls(css, opts) {
  const cssDir = path.posix.dirname(opts.cssPath);
  return css.replace(CSS_COMMENT_OR_URL, (whole, _quote, rawUrl) => {
    if (rawUrl === undefined) return whole;
    const trimmed = rawUrl.trim();
    if (!trimmed || EXTERNAL_URL.test(trimmed)) return whole;
    const [, assetPart, suffix] = URL_PARTS.exec(trimmed);
    const resolved = path.posix.normalize(path.posix.join(cssDir, assetPart));
    if (resolved.startsWith("..")) {
      throw new Error(`${opts.cssPath}: url(${rawUrl}) leaves the site root.`);
    }
    const target = path.join(opts.output, resolved);
    if (!fs.statSync(target, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`${opts.cssPath}: missing asset ${resolved} for url(${rawUrl}).`);
    }
    const hashIndex = suffix.indexOf("#");
    const fragment = hashIndex === -1 ? "" : suffix.slice(hashIndex);
    const rel = path.posix.relative(BUNDLES_DIR, resolved);
    return `url("${rel}?v=${opts.hash(fs.readFileSync(target))}${fragment}")`;
  });
}

/**
 * Concatenates, minifies, and writes one CSS or JS bundle.
 * @param {!Array<string>} files Published asset paths in order.
 * @param {{output: string, name: string, loader: string,
 *     hash: function(...(string|!Buffer)): string}} opts Bundle options.
 * @return {?{published: string, stamp: string}} Bundle metadata, or null.
 */
function buildBundle(files, opts) {
  if (!files.length) return null;
  const joined =
    opts.loader === "css"
      ? files.map((cssPath) => rewriteCssUrls(readSource(cssPath), { cssPath, ...opts })).join("\n")
      : files.map(readSource).join("\n;\n");
  const tf = { loader: opts.loader, minify: true };
  if (opts.loader === "js") tf.target = JS_TARGET;
  const { code } = esbuild.transformSync(joined, tf);
  const published = `${BUNDLES_DIR}/${opts.name}`;
  fs.writeFileSync(path.join(opts.output, published), code);
  return { published, stamp: opts.hash(code) };
}

/**
 * Builds the inline config script tag, escaping `<`, U+2028, and U+2029.
 * @param {{API_URL: string, VERSION: string}} config Page configuration.
 * @return {string} The inline `<script>` tag.
 */
function inlineConfigTag(config) {
  const json = JSON.stringify(config)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `<script>window.APP_CONFIG=${json};window.App=window.App||{};</script>`;
}

/**
 * Builds the inline T=0 boot prefetcher `<script>` for a built page.
 * @param {string} page Page file name such as `index.html`.
 * @return {string} The inline `<script>` tag, or ''.
 */
function bootPrefetchTag(page) {
  const body = BOOT_PREFETCH_BY_PAGE[page];
  if (!body) return "";
  const src =
    "(function(){try{" +
    'var c=window.APP_CONFIG,u=c&&c.API_URL;if(!u||typeof fetch!=="function"||!window.location)' +
    "return;var b=(window.__FP_BOOT__=[]);" +
    "var send=function(action,meta,payload){" +
    'var o={method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},' +
    'body:JSON.stringify(payload),redirect:"follow"};' +
    'var ac=typeof AbortController==="function"?new AbortController():null;' +
    "var entry=Object.assign({action:action,at:Date.now(),timedOut:false},meta);" +
    "if(ac){o.signal=ac.signal;entry.abort=function(){ac.abort();};}" +
    'var tm=ac&&typeof setTimeout==="function"?setTimeout(function(){' +
    `entry.timedOut=true;ac.abort();},${BOOT_TIMEOUT_MS}):0;` +
    'var done=function(){if(tm&&typeof clearTimeout==="function")clearTimeout(tm);};' +
    "var req=fetch(u,o);req.then(done,done);entry.promise=req;b.push(entry);};" +
    body +
    "}catch{}})();";
  const { code } = esbuild.transformSync(src, { loader: "js", minify: true, target: JS_TARGET });
  const out = code.trim();
  if (UNSAFE_INLINE_SCRIPT.test(out)) throw new Error(`Unsafe inline boot script for ${page}.`);
  return `<script>${out}</script>`;
}

/**
 * Replaces a page's local stylesheet `<link>` tags with its bundled links.
 * @param {string} html Page HTML.
 * @param {{screen: ?{published: string, stamp: string},
 *     print: ?{published: string, stamp: string}}} bundles Built CSS bundles.
 * @return {string} Updated HTML.
 */
function rewriteLinks(html, bundles) {
  let placedScreen = false;
  let placedPrint = false;
  return html.replace(LINK_LINE, (whole, indent, tag, eol) => {
    const { rel, href, media } = parseLink(tag);
    if (rel !== "stylesheet" || !LOCAL_ASSET.test(href)) return whole;
    const isPrint = media === "print";
    const target = isPrint ? bundles.print : bundles.screen;
    if ((isPrint ? placedPrint : placedScreen) || !target) return "";
    if (isPrint) placedPrint = true;
    else placedScreen = true;
    const addr = `${target.published}?v=${target.stamp}`;
    const mediaAttr = isPrint ? ' media="print"' : "";
    return `${indent}<link rel="stylesheet" href="${addr}"${mediaAttr} />${eol}`;
  });
}

/**
 * Injects inline `APP_CONFIG` and the boot prefetcher into `<head>`, drops
 * `config.js`, and collapses all other local scripts into one deferred bundle.
 * @param {string} html Page HTML.
 * @param {{page: string, js: ?{published: string, stamp: string}}} bundles Built JS bundle.
 * @param {{API_URL: string, VERSION: string}} config Page configuration.
 * @return {string} Updated HTML.
 */
function rewriteScripts(html, bundles, config) {
  let placedJs = false;
  const boot = bootPrefetchTag(bundles.page);
  const headInject = `${inlineConfigTag(config)}${boot ? "\n    " + boot : ""}`;
  const withHead = html.replace(HEAD_CLOSE, (_m, indent) => {
    return `${indent}  ${headInject}\n${indent}</head>`;
  });
  return withHead.replace(SCRIPT_LINE, (_whole, indent, src, eol) => {
    if (src === CONFIG_SRC || placedJs || !bundles.js) return "";
    placedJs = true;
    const srcUrl = `${bundles.js.published}?v=${bundles.js.stamp}`;
    return `${indent}<script defer src="${srcUrl}"></script>${eol}`;
  });
}

/**
 * Stamps local static image and manifest `<link>` hrefs with `?v=`.
 * @param {string} html Page HTML.
 * @param {string} output Package folder.
 * @param {function(...(string|!Buffer)): string} hash Content fingerprinter.
 * @return {string} Updated HTML.
 */
function stampStaticLinks(html, output, hash) {
  return html.replace(LOCAL_IMG_HREF, (_whole, prefix, file) => {
    return `${prefix}${file}?v=${hash(fs.readFileSync(path.join(output, file)))}"`;
  });
}

/**
 * Builds and writes the CSS and JS bundles for one page.
 * @param {string} page Page file name such as `index.html`.
 * @param {{output: string, hash: function(...(string|!Buffer)): string}} opts Build options.
 * @return {{page: string, html: string, screen: ?Object, print: ?Object,
 *     js: ?Object}} Source page and bundle metadata.
 */
function bundlePageAssets(page, opts) {
  const html = readSource(page);
  const name = path.basename(page, ".html");
  const assets = collectAssets(html);
  fs.mkdirSync(path.join(opts.output, BUNDLES_DIR), { recursive: true });
  return {
    page,
    html,
    screen: buildBundle(assets.screenCss, { ...opts, name: `${name}.css`, loader: "css" }),
    print: buildBundle(assets.printCss, { ...opts, name: `${name}-print.css`, loader: "css" }),
    js: buildBundle(assets.scripts, { ...opts, name: `${name}.js`, loader: "js" }),
  };
}

/**
 * Renders the final built HTML for one bundled page.
 * @param {{page: string, html: string, screen: ?Object, print: ?Object,
 *     js: ?Object}} bundled Result of `bundlePageAssets`.
 * @param {{output: string, config: {API_URL: string, VERSION: string},
 *     hash: function(...(string|!Buffer)): string}} opts Render options.
 * @return {string} Built HTML for `_site/`.
 */
function renderPage(bundled, opts) {
  const withLinks = rewriteLinks(bundled.html, bundled);
  const withScripts = rewriteScripts(withLinks, bundled, opts.config);
  return stampStaticLinks(withScripts, opts.output, opts.hash);
}

module.exports = {
  BUNDLES_DIR,
  bootPrefetchTag,
  bundlePageAssets,
  inlineConfigTag,
  renderPage,
  rewriteCssUrls,
};
