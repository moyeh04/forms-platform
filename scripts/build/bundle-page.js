/**
 * Bundles and minifies each page's local CSS and JS into `_site/assets/bundles/`,
 * fingerprints CSS `url(...)` and static links, inlines `APP_CONFIG` plus a T=0
 * boot prefetcher, and minifies the final HTML without touching script/style blocks.
 */
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const { bootPrefetchTag, inlineConfigTag, minifyHtml } = require("./page-html.js");
const { sourceOf } = require("./site-map.js");

const ROOT = path.resolve(__dirname, "..", "..");
const BUNDLES_DIR = "assets/bundles";
const CONFIG_SRC = "assets/js/config.js";
const JS_MIN = { loader: "js", minify: true, target: ["es2020"], charset: "utf8" };
const CSS_MIN = { loader: "css", minify: true, charset: "utf8" };

const LINK_TAG = /<link\b[^>]*>/g;
const SCRIPT_TAG = /<script\b[^>]*\bsrc="((?:assets|shared)\/[^"?#]+)"[^>]*><\/script>/g;
const CHUNK_ATTR = /\bdata-chunk="([a-z0-9-]+)"/;
const LOCAL_ASSET = /^(?:assets|shared)\/[^?#]+$/;
const LOCAL_IMG_HREF = /(<link\b[^>]*\bhref=")(assets\/img\/[^"?#]+)"/g;
const CSS_COMMENT_OR_URL = /\/\*[\s\S]*?\*\/|url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const EXTERNAL_URL = /^(?:data:|https?:|\/\/|#)/i;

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
 * Reads `rel`, `href`, `media`, and `data-chunk` attributes from a `<link>` tag.
 * @param {string} tag The `<link>` tag text.
 * @return {{rel: string, href: string, media: string, chunk: string}} Parsed attributes.
 */
function parseLink(tag) {
  return {
    rel: /\brel="([^"]+)"/.exec(tag)?.[1] || "",
    href: /\bhref="([^"]+)"/.exec(tag)?.[1] || "",
    media: /\bmedia="([^"]+)"/.exec(tag)?.[1] || "",
    chunk: CHUNK_ATTR.exec(tag)?.[1] || "",
  };
}

/**
 * Collects a page's local stylesheets, scripts, and lazy `data-chunk` assets.
 * @param {string} html Source page HTML.
 * @return {{screenCss: !Array<string>, printCss: !Array<string>,
 *     scripts: !Array<string>, chunks: !Object<string, {css: !Array<string>, js: !Array<string>}>}}
 *     Collected asset lists.
 */
function collectAssets(html) {
  const [screenCss, printCss, scripts, chunks] = [[], [], [], {}];
  /**
   * Returns or creates the asset bucket for a named lazy chunk.
   * @param {string} name Chunk name.
   * @return {{css: !Array<string>, js: !Array<string>}} Chunk bucket.
   */
  function bucket(name) {
    if (!chunks[name]) chunks[name] = { css: [], js: [] };
    return chunks[name];
  }
  for (const match of html.matchAll(LINK_TAG)) {
    const { rel, href, media, chunk } = parseLink(match[0]);
    if (rel !== "stylesheet" || !LOCAL_ASSET.test(href)) continue;
    if (chunk) {
      if (media && media !== "all" && media !== "screen") {
        throw new Error(`Unsupported stylesheet media "${media}" on chunk "${chunk}" (${href}).`);
      }
      bucket(chunk).css.push(href);
    } else if (media === "print") printCss.push(href);
    else if (!media || media === "all" || media === "screen") screenCss.push(href);
    else throw new Error(`Unsupported stylesheet media "${media}" on ${href}.`);
  }
  for (const match of html.matchAll(SCRIPT_TAG)) {
    if (match[1] === CONFIG_SRC) continue;
    const chunk = CHUNK_ATTR.exec(match[0])?.[1] || "";
    if (chunk) bucket(chunk).js.push(match[1]);
    else scripts.push(match[1]);
  }
  return { screenCss, printCss, scripts, chunks };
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
 * @param {{output: string, name: string, loader: string, hash: !Function,
 *     banner: (string|undefined)}} opts Bundle options.
 * @return {?{published: string, stamp: string}} Bundle metadata, or null.
 */
function buildBundle(files, opts) {
  if (!files.length) return null;
  const body =
    opts.loader === "css"
      ? files.map((cssPath) => rewriteCssUrls(readSource(cssPath), { cssPath, ...opts })).join("\n")
      : files.map(readSource).join("\n;\n");
  const joined = opts.banner ? `${opts.banner}\n${body}` : body;
  const { code } = esbuild.transformSync(joined, opts.loader === "js" ? JS_MIN : CSS_MIN);
  const published = `${BUNDLES_DIR}/${opts.name}`;
  fs.writeFileSync(path.join(opts.output, published), code);
  return { published, stamp: opts.hash(code) };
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
    const { rel, href, media, chunk } = parseLink(tag);
    if (rel !== "stylesheet" || !LOCAL_ASSET.test(href)) return tag;
    if (chunk) return "";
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
 * `config.js` and lazy chunks, and collapses initial scripts into one bundle.
 * @param {string} html Page HTML.
 * @param {{page: string, js: ?Object}} bundles Built JS bundle.
 * @param {{API_URL: string, VERSION: string}} config Page configuration.
 * @return {string} Updated HTML.
 */
function rewriteScripts(html, bundles, config) {
  let placedJs = false;
  const headInject = `${inlineConfigTag(config)}${bootPrefetchTag(bundles.page)}`;
  const withHead = html.replace(/<\/head>/i, () => `${headInject}</head>`);
  return withHead.replace(SCRIPT_TAG, (whole, src) => {
    if (src === CONFIG_SRC || CHUNK_ATTR.test(whole) || placedJs || !bundles.js) return "";
    placedJs = true;
    return `<script defer src="${bundles.js.published}?v=${bundles.js.stamp}"></script>`;
  });
}

/**
 * Builds fingerprinted CSS/JS bundles for every `data-chunk` group on a page.
 * @param {string} pageName Base page name (e.g. `'admin'`).
 * @param {!Object<string, {css: !Array<string>, js: !Array<string>}>} chunks Chunk file map.
 * @param {{output: string, hash: !Function}} opts Build options.
 * @return {!Object<string, {css: (string|undefined), js: (string|undefined)}>} Chunk URL manifest.
 */
function buildChunks(pageName, chunks, opts) {
  const manifest = {};
  for (const [chunkName, entry] of Object.entries(chunks)) {
    const css = buildBundle(entry.css, {
      ...opts,
      name: `${pageName}-${chunkName}.css`,
      loader: "css",
    });
    const js = buildBundle(entry.js, {
      ...opts,
      name: `${pageName}-${chunkName}.js`,
      loader: "js",
    });
    const item = {};
    if (css) item.css = `${css.published}?v=${css.stamp}`;
    if (js) item.js = `${js.published}?v=${js.stamp}`;
    if (item.css || item.js) manifest[chunkName] = item;
  }
  return manifest;
}

/**
 * Serializes the page's lazy chunk manifest as a deeply frozen global banner.
 * @param {!Object<string, {css: (string|undefined), js: (string|undefined)}>} chunks Chunk map.
 * @return {string} Frozen `window.__FP_CHUNKS__` banner, or ''.
 */
function chunksBanner(chunks) {
  const entries = Object.entries(chunks);
  if (!entries.length) return "";
  const pairs = entries.map(([k, v]) => `${JSON.stringify(k)}:Object.freeze(${JSON.stringify(v)})`);
  return `window.__FP_CHUNKS__=Object.freeze({${pairs.join(",")}});`;
}

/**
 * Builds and writes the CSS, JS, and lazy chunk bundles for one page.
 * @param {string} page Page file name such as `index.html`.
 * @param {{output: string, hash: !Function}} opts Build options.
 * @return {{page: string, html: string, screen: ?Object, print: ?Object,
 *     js: ?Object, chunks: !Object}} Bundles.
 */
function bundlePageAssets(page, opts) {
  const [html, name] = [readSource(page), path.basename(page, ".html")];
  const assets = collectAssets(html);
  fs.mkdirSync(path.join(opts.output, BUNDLES_DIR), { recursive: true });
  const chunks = buildChunks(name, assets.chunks, opts);
  const banner = chunksBanner(chunks);
  return {
    page,
    html,
    screen: buildBundle(assets.screenCss, { ...opts, name: `${name}.css`, loader: "css" }),
    print: buildBundle(assets.printCss, { ...opts, name: `${name}-print.css`, loader: "css" }),
    js: buildBundle(assets.scripts, { ...opts, name: `${name}.js`, loader: "js", banner }),
    chunks,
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
