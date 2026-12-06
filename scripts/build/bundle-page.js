/**
 * Bundles and minifies one HTML page's local stylesheets and scripts into
 * `_site/assets/bundles/`, rewrites relative CSS `url(...)` paths with
 * content fingerprints, inlines `APP_CONFIG`, and stamps static image links.
 */
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const { sourceOf } = require("./site-map.js");

const ROOT = path.resolve(__dirname, "..", "..");
const BUNDLES_DIR = "assets/bundles";
const CONFIG_SRC = "assets/js/config.js";
const JS_TARGET = ["es2020"];

const LINK_LINE = /([ \t]*)(<link\b[^>]*>)(\r?\n?)/g;
const SCRIPT_LINE =
  /([ \t]*)<script\b[^>]*\bsrc="((?:assets|shared)\/[^"?#]+)"[^>]*><\/script>(\r?\n?)/g;
const REL_ATTR = /\brel="([^"]+)"/;
const HREF_ATTR = /\bhref="([^"]+)"/;
const MEDIA_ATTR = /\bmedia="([^"]+)"/;
const LOCAL_ASSET = /^(?:assets|shared)\/[^?#]+$/;
const LOCAL_IMG_HREF = /(<link\b[^>]*\bhref=")(assets\/img\/[^"?#]+)"/g;
const CSS_COMMENT_OR_URL = /\/\*[\s\S]*?\*\/|url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const EXTERNAL_URL = /^(?:data:|https?:|\/\/|#)/i;
const URL_PARTS = /^([^?#]*)(.*)$/;

/**
 * Reads the source text of a published site asset.
 *
 * @param {string} publishedPath Published path such as `assets/css/theme.css`.
 * @return {string} The UTF-8 source text.
 */
function readSource(publishedPath) {
  const src = sourceOf(publishedPath);
  if (!src) throw new Error(`Unknown site asset: ${publishedPath}`);
  return fs.readFileSync(path.join(ROOT, src), "utf8");
}

/**
 * Reads `rel`, `href`, and `media` attributes from a `<link>` tag.
 *
 * @param {string} tag The `<link>` element text.
 * @return {{rel: string, href: string, media: string}} The parsed attributes.
 */
function parseLink(tag) {
  return {
    rel: REL_ATTR.exec(tag)?.[1] || "",
    href: HREF_ATTR.exec(tag)?.[1] || "",
    media: MEDIA_ATTR.exec(tag)?.[1] || "",
  };
}

/**
 * Collects a page's local stylesheets (screen and print) and scripts in
 * exact document order, excluding `assets/js/config.js`.
 *
 * @param {string} html The source page HTML.
 * @return {{screenCss: !Array<string>, printCss: !Array<string>,
 *     scripts: !Array<string>}} The asset paths to bundle.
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
 * Rewrites local `url(...)` paths in one stylesheet to resolve from the
 * bundle folder and stamps each target with its content fingerprint.
 *
 * @param {string} css The stylesheet text.
 * @param {{cssPath: string, output: string,
 *     hash: function(...(string|!Buffer)): string}} opts Rewriting context.
 * @return {string} The stylesheet with rewritten, fingerprinted URLs.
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
    const stamp = opts.hash(fs.readFileSync(target));
    return `url("${rel}?v=${stamp}${fragment}")`;
  });
}

/**
 * Concatenates, URL-rewrites, minifies, and writes one CSS bundle.
 *
 * @param {!Array<string>} files Published CSS paths in cascade order.
 * @param {{output: string, name: string,
 *     hash: function(...(string|!Buffer)): string}} opts Bundle options.
 * @return {?{published: string, stamp: string}} The written bundle, or null
 *     when `files` is empty.
 */
function buildCssBundle(files, opts) {
  if (!files.length) return null;
  const joined = files
    .map((cssPath) => rewriteCssUrls(readSource(cssPath), { cssPath, ...opts }))
    .join("\n");
  const { code } = esbuild.transformSync(joined, { loader: "css", minify: true });
  const published = `${BUNDLES_DIR}/${opts.name}`;
  fs.writeFileSync(path.join(opts.output, published), code);
  return { published, stamp: opts.hash(code) };
}

/**
 * Concatenates, minifies, and writes one classic-script JS bundle.
 *
 * @param {!Array<string>} files Published JS paths in execution order.
 * @param {{output: string, name: string,
 *     hash: function(...(string|!Buffer)): string}} opts Bundle options.
 * @return {?{published: string, stamp: string}} The written bundle, or null
 *     when `files` is empty.
 */
function buildJsBundle(files, opts) {
  if (!files.length) return null;
  const joined = files.map(readSource).join("\n;\n");
  const { code } = esbuild.transformSync(joined, {
    loader: "js",
    minify: true,
    target: JS_TARGET,
  });
  const published = `${BUNDLES_DIR}/${opts.name}`;
  fs.writeFileSync(path.join(opts.output, published), code);
  return { published, stamp: opts.hash(code) };
}

/**
 * Builds the inline configuration script tag for a built page, escaping `<`
 * so the JSON payload can never close the surrounding `<script>` tag.
 *
 * @param {{API_URL: string, VERSION: string}} config The page configuration.
 * @return {string} The inline `<script>` element.
 */
function inlineConfigTag(config) {
  const json = JSON.stringify(config).replace(/</g, "\\u003c");
  return `<script>window.APP_CONFIG=${json};window.App=window.App||{};</script>`;
}

/**
 * Replaces a page's local stylesheet `<link>` tags with its bundled links.
 *
 * @param {string} html The page HTML.
 * @param {{screen: ?{published: string, stamp: string},
 *     print: ?{published: string, stamp: string}}} bundles Built CSS bundles.
 * @return {string} The HTML with bundled stylesheet links.
 */
function rewriteLinks(html, bundles) {
  let placedScreen = false;
  let placedPrint = false;
  return html.replace(LINK_LINE, (whole, indent, tag, eol) => {
    const { rel, href, media } = parseLink(tag);
    if (rel !== "stylesheet" || !LOCAL_ASSET.test(href)) return whole;
    if (media === "print") {
      if (placedPrint || !bundles.print) return "";
      placedPrint = true;
      const addr = `${bundles.print.published}?v=${bundles.print.stamp}`;
      return `${indent}<link rel="stylesheet" href="${addr}" media="print" />${eol}`;
    }
    if (placedScreen || !bundles.screen) return "";
    placedScreen = true;
    const addr = `${bundles.screen.published}?v=${bundles.screen.stamp}`;
    return `${indent}<link rel="stylesheet" href="${addr}" />${eol}`;
  });
}

/**
 * Replaces `config.js` with an inline config script and collapses all other
 * local `<script>` tags into one deferred bundle tag.
 *
 * @param {string} html The page HTML.
 * @param {{js: ?{published: string, stamp: string}}} bundles Built JS bundle.
 * @param {{API_URL: string, VERSION: string}} config The page configuration.
 * @return {string} The HTML with inlined config and one deferred script.
 */
function rewriteScripts(html, bundles, config) {
  let placedJs = false;
  return html.replace(SCRIPT_LINE, (_whole, indent, src, eol) => {
    if (src === CONFIG_SRC) return `${indent}${inlineConfigTag(config)}${eol}`;
    if (placedJs || !bundles.js) return "";
    placedJs = true;
    const addr = `${bundles.js.published}?v=${bundles.js.stamp}`;
    return `${indent}<script defer src="${addr}"></script>${eol}`;
  });
}

/**
 * Stamps local static image and manifest `<link>` hrefs with `?v=`.
 *
 * @param {string} html The page HTML.
 * @param {string} output The package folder.
 * @param {function(...(string|!Buffer)): string} hash Content fingerprinter.
 * @return {string} The HTML with stamped static links.
 */
function stampStaticLinks(html, output, hash) {
  return html.replace(LOCAL_IMG_HREF, (_whole, prefix, file) => {
    const stamp = hash(fs.readFileSync(path.join(output, file)));
    return `${prefix}${file}?v=${stamp}"`;
  });
}

/**
 * Builds and writes the CSS and JS bundles for one page.
 *
 * @param {string} page The page file name, such as `index.html`.
 * @param {{output: string, hash: function(...(string|!Buffer)): string}} opts
 *     Build output folder and fingerprinter.
 * @return {{page: string, html: string, screen: ?Object, print: ?Object,
 *     js: ?Object}} The source page and metadata for its built bundles.
 */
function bundlePageAssets(page, opts) {
  const html = readSource(page);
  const name = path.basename(page, ".html");
  const assets = collectAssets(html);
  fs.mkdirSync(path.join(opts.output, BUNDLES_DIR), { recursive: true });
  return {
    page,
    html,
    screen: buildCssBundle(assets.screenCss, { ...opts, name: `${name}.css` }),
    print: buildCssBundle(assets.printCss, { ...opts, name: `${name}-print.css` }),
    js: buildJsBundle(assets.scripts, { ...opts, name: `${name}.js` }),
  };
}

/**
 * Renders the final built HTML for one bundled page.
 *
 * @param {{html: string, screen: ?Object, print: ?Object, js: ?Object}} bundled
 *     Result of `bundlePageAssets`.
 * @param {{output: string, config: {API_URL: string, VERSION: string},
 *     hash: function(...(string|!Buffer)): string}} opts Render options.
 * @return {string} The built HTML ready to write into `_site/`.
 */
function renderPage(bundled, opts) {
  const withLinks = rewriteLinks(bundled.html, bundled);
  const withScripts = rewriteScripts(withLinks, bundled, opts.config);
  return stampStaticLinks(withScripts, opts.output, opts.hash);
}

module.exports = {
  BUNDLES_DIR,
  bundlePageAssets,
  inlineConfigTag,
  renderPage,
  rewriteCssUrls,
};
