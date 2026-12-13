/**
 * Bundles and minifies each page's local CSS and JS into `_site/assets/bundles/`,
 * fingerprints CSS `url(...)` and static links, inlines `APP_CONFIG` plus a T=0
 * boot prefetcher, and minifies the final HTML without touching script/style blocks.
 */
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const { sourceOf } = require("./site-map.js");

const ROOT = path.resolve(__dirname, "..", "..");
const BUNDLES_DIR = "assets/bundles";
const CONFIG_SRC = "assets/js/config.js";
const JS_MIN = { loader: "js", minify: true, target: ["es2020"], charset: "utf8" };
const CSS_MIN = { loader: "css", minify: true, charset: "utf8" };
const BOOT_TIMEOUT_MS = 30000;

const LINK_TAG = /<link\b[^>]*>/g;
const SCRIPT_TAG = /<script\b[^>]*\bsrc="((?:assets|shared)\/[^"?#]+)"[^>]*><\/script>/g;
const LOCAL_ASSET = /^(?:assets|shared)\/[^?#]+$/;
const LOCAL_IMG_HREF = /(<link\b[^>]*\bhref=")(assets\/img\/[^"?#]+)"/g;
const CSS_COMMENT_OR_URL = /\/\*[\s\S]*?\*\/|url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const EXTERNAL_URL = /^(?:data:|https?:|\/\/|#)/i;
const INLINE_ESC = { "<": "\\u003c", "\u2028": "\\u2028", "\u2029": "\\u2029" };
const TAG_BODY = `(?:"[^"]*"|'[^']*'|[^>"'])*`;
const HTML_TOKEN = new RegExp(
  `<(script|style|pre|textarea)(?=[\\s>])${TAG_BODY}>[\\s\\S]*?</\\1\\s*>|` +
    `<!--[\\s\\S]*?-->|<[!/?a-zA-Z]${TAG_BODY}>`,
  "gi",
);
const TAG_ATTR_OR_WS = /("[^"]*"|'[^']*')|\s+/g;
const STRUCT_TAG = new RegExp(
  "^<\\/?(?:!doctype|html|head|body|meta|link|title|script|style|noscript|main|div|footer|" +
    "header|nav|section|article|aside|p|ul|ol|li|table|t(?:head|body|foot|r|d|h)|form|" +
    "fieldset|h[1-6]|br|hr|pre|blockquote)(?=[\\s/>])",
  "i",
);

const BOOT_PREFETCH_BY_PAGE = {
  "index.html":
    'var q=new URLSearchParams(window.location.search),s=(q.get("f")||window.location.hash' +
    '.replace("#","")||"").trim();if(s)send("getForm",{slug:s},{action:"getForm",slug:s});',
  "admin.html":
    'var pin=window.sessionStorage.getItem("fp_admin_pin")||"";if(!pin)return;var dev="";' +
    'try{dev=window.localStorage.getItem("fp_admin_device")||"";}catch{}var adm={pin:pin,' +
    'device:dev},h=(window.location.hash||"").replace(/^#\\/?/,"").split("/").filter(Boolean);' +
    'try{h=h.map(decodeURIComponent);}catch{return;}if(!h.length)send("admin.forms.list",' +
    '{pin:pin,device:dev},{action:"admin.forms.list",admin:adm});else if(h[0]==="clients")' +
    'send("admin.clients.list",{pin:pin,device:dev},{action:"admin.clients.list",admin:adm});' +
    'else if(h[0]==="lists")send("admin.lists.get",{pin:pin,device:dev},' +
    '{action:"admin.lists.get",admin:adm});else if(h[0]==="f"&&h[1]){var slug=h[1];' +
    'if(h[2]==="settings"||h[2]==="questions"||h[2]==="timetable")send("admin.forms.get",' +
    '{id:slug,pin:pin,device:dev},{action:"admin.forms.get",id:slug,admin:adm});else send(' +
    '"admin.submissions",{slug:slug,pin:pin,device:dev},{action:"admin.submissions",slug:slug,' +
    "admin:adm});}",
  "viewer.html":
    'var q=new URLSearchParams(window.location.search),t=q.get("t")||"";if(!t)return;' +
    'var f=q.get("f")||"",k="";try{k=window.sessionStorage.getItem("fp_viewer_key_"+t)||"";}' +
    'catch{}var body={action:"viewer.open",token:t};if(f)body.slug=f;if(k)body.accessKey=k;' +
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
    rel: /\brel="([^"]+)"/.exec(tag)?.[1] || "",
    href: /\bhref="([^"]+)"/.exec(tag)?.[1] || "",
    media: /\bmedia="([^"]+)"/.exec(tag)?.[1] || "",
  };
}

/**
 * Collects a page's local stylesheets and scripts in document order.
 * @param {string} html Source page HTML.
 * @return {{screenCss: !Array<string>, printCss: !Array<string>, scripts: !Array<string>}} Assets.
 */
function collectAssets(html) {
  const [screenCss, printCss, scripts] = [[], [], []];
  for (const match of html.matchAll(LINK_TAG)) {
    const { rel, href, media } = parseLink(match[0]);
    if (rel !== "stylesheet" || !LOCAL_ASSET.test(href)) continue;
    if (media === "print") printCss.push(href);
    else if (!media || media === "all" || media === "screen") screenCss.push(href);
    else throw new Error(`Unsupported stylesheet media "${media}" on ${href}.`);
  }
  for (const match of html.matchAll(SCRIPT_TAG)) {
    if (match[1] !== CONFIG_SRC) scripts.push(match[1]);
  }
  return { screenCss, printCss, scripts };
}

/**
 * Rewrites local `url(...)` paths in CSS to fingerprinted bundle-relative paths.
 * @param {string} css Stylesheet text.
 * @param {{cssPath: string, output: string, hash: !Function}} opts Rewriting context.
 * @return {string} Rewritten CSS.
 */
function rewriteCssUrls(css, opts) {
  const cssDir = path.posix.dirname(opts.cssPath);
  return css.replace(CSS_COMMENT_OR_URL, (whole, _quote, rawUrl) => {
    if (rawUrl === undefined) return whole;
    const trimmed = rawUrl.trim();
    if (!trimmed || EXTERNAL_URL.test(trimmed)) return whole;
    const [, assetPart, suffix] = /^([^?#]*)(.*)$/.exec(trimmed);
    const resolved = path.posix.normalize(path.posix.join(cssDir, assetPart));
    if (resolved.startsWith("..")) {
      throw new Error(`${opts.cssPath}: url(${rawUrl}) leaves the site root.`);
    }
    const target = path.join(opts.output, resolved);
    if (!fs.statSync(target, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`${opts.cssPath}: missing asset ${resolved} for url(${rawUrl}).`);
    }
    const fragment = suffix.includes("#") ? suffix.slice(suffix.indexOf("#")) : "";
    const rel = path.posix.relative(BUNDLES_DIR, resolved);
    return `url("${rel}?v=${opts.hash(fs.readFileSync(target))}${fragment}")`;
  });
}

/**
 * Concatenates, minifies, and writes one CSS or JS bundle.
 * @param {!Array<string>} files Published asset paths in order.
 * @param {{output: string, name: string, loader: string, hash: !Function}} opts Bundle options.
 * @return {?{published: string, stamp: string}} Bundle metadata, or null.
 */
function buildBundle(files, opts) {
  if (!files.length) return null;
  const joined =
    opts.loader === "css"
      ? files.map((cssPath) => rewriteCssUrls(readSource(cssPath), { cssPath, ...opts })).join("\n")
      : files.map(readSource).join("\n;\n");
  const { code } = esbuild.transformSync(joined, opts.loader === "js" ? JS_MIN : CSS_MIN);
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
  const json = JSON.stringify(config).replace(/[<\u2028\u2029]/g, (ch) => INLINE_ESC[ch]);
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
    '(function(){try{var c=window.APP_CONFIG,u=c&&c.API_URL;if(!u||typeof fetch!=="function"||' +
    "!window.location)return;var b=(window.__FP_BOOT__=[]);var send=function(action,meta,payload)" +
    '{var o={method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},' +
    'body:JSON.stringify(payload),redirect:"follow"};var ac=typeof AbortController==="function"' +
    "?new AbortController():null;var entry=Object.assign({action:action,at:Date.now()," +
    "timedOut:false},meta);if(ac){o.signal=ac.signal;entry.abort=function(){ac.abort();};}" +
    `var tm=ac&&typeof setTimeout==="function"?setTimeout(function(){entry.timedOut=true;` +
    `ac.abort();},${BOOT_TIMEOUT_MS}):0;var done=function(){if(tm&&typeof clearTimeout===` +
    '"function")clearTimeout(tm);};var req=fetch(u,o);req.then(done,done);entry.promise=req;' +
    `b.push(entry);};${body}}catch{}})();`;
  const { code } = esbuild.transformSync(src, JS_MIN);
  const out = code.trim();
  if (/<\/script|<!--/i.test(out)) throw new Error(`Unsafe inline boot script for ${page}.`);
  return `<script>${out}</script>`;
}

/**
 * Replaces a page's local stylesheet `<link>` tags with its bundled links.
 * @param {string} html Page HTML.
 * @param {{screen: ?Object, print: ?Object}} bundles Built CSS bundles.
 * @return {string} Updated HTML.
 */
function rewriteLinks(html, bundles) {
  let [placedScreen, placedPrint] = [false, false];
  return html.replace(LINK_TAG, (tag) => {
    const { rel, href, media } = parseLink(tag);
    if (rel !== "stylesheet" || !LOCAL_ASSET.test(href)) return tag;
    const isPrint = media === "print";
    const target = isPrint ? bundles.print : bundles.screen;
    if ((isPrint ? placedPrint : placedScreen) || !target) return "";
    if (isPrint) placedPrint = true;
    else placedScreen = true;
    const mediaAttr = isPrint ? ' media="print"' : "";
    return `<link rel="stylesheet" href="${target.published}?v=${target.stamp}"${mediaAttr} />`;
  });
}

/**
 * Injects inline `APP_CONFIG` and the boot prefetcher into `<head>`, drops
 * `config.js`, and collapses all other local scripts into one deferred bundle.
 * @param {string} html Page HTML.
 * @param {{page: string, js: ?Object}} bundles Built JS bundle.
 * @param {{API_URL: string, VERSION: string}} config Page configuration.
 * @return {string} Updated HTML.
 */
function rewriteScripts(html, bundles, config) {
  let placedJs = false;
  const headInject = `${inlineConfigTag(config)}${bootPrefetchTag(bundles.page)}`;
  const withHead = html.replace(/<\/head>/i, () => `${headInject}</head>`);
  return withHead.replace(SCRIPT_TAG, (_whole, src) => {
    if (src === CONFIG_SRC || placedJs || !bundles.js) return "";
    placedJs = true;
    return `<script defer src="${bundles.js.published}?v=${bundles.js.stamp}"></script>`;
  });
}

/**
 * Strips HTML comments and collapses redundant whitespace while keeping
 * `<script>`, `<style>`, `<pre>`, and `<textarea>` blocks verbatim.
 * @param {string} html Built HTML text.
 * @return {string} Minified HTML text.
 */
function minifyHtml(html) {
  const parts = [];
  let [text, pos, prevStruct] = ["", 0, true];
  for (const m of html.matchAll(HTML_TOKEN)) {
    text += html.slice(pos, m.index);
    pos = m.index + m[0].length;
    if (m[0].startsWith("<!--")) continue;
    const curStruct = STRUCT_TAG.test(m[0]);
    const ws = /^\s+$/.test(text);
    if (text && (!ws || (parts.length && (!/[\r\n]/.test(text) || (!prevStruct && !curStruct))))) {
      const collapsed = text.replace(/\s+/g, " ");
      parts.push(parts.length ? collapsed : collapsed.trimStart());
    }
    [text, prevStruct] = ["", curStruct];
    parts.push(m[1] ? m[0] : m[0].replace(TAG_ATTR_OR_WS, (w, q) => q || " ").replace(/ >$/, ">"));
  }
  text += html.slice(pos);
  if (text && !/^\s+$/.test(text)) parts.push(text.replace(/\s+/g, " "));
  return parts.join("");
}

/**
 * Builds and writes the CSS and JS bundles for one page.
 * @param {string} page Page file name such as `index.html`.
 * @param {{output: string, hash: !Function}} opts Build options.
 * @return {{page: string, html: string, screen: ?Object, print: ?Object, js: ?Object}} Bundles.
 */
function bundlePageAssets(page, opts) {
  const [html, name] = [readSource(page), path.basename(page, ".html")];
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
 * Renders the final minified HTML for one bundled page.
 * @param {!Object} bundled Result of `bundlePageAssets`.
 * @param {{output: string, config: !Object, hash: !Function}} opts Render options.
 * @return {string} Built HTML for `_site/`.
 */
function renderPage(bundled, opts) {
  const withScripts = rewriteScripts(rewriteLinks(bundled.html, bundled), bundled, opts.config);
  const stamped = withScripts.replace(
    LOCAL_IMG_HREF,
    (_w, prefix, file) =>
      `${prefix}${file}?v=${opts.hash(fs.readFileSync(path.join(opts.output, file)))}"`,
  );
  return minifyHtml(stamped);
}

module.exports = {
  BUNDLES_DIR,
  bootPrefetchTag,
  bundlePageAssets,
  inlineConfigTag,
  minifyHtml,
  renderPage,
  rewriteCssUrls,
};
