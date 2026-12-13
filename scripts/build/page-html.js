/**
 * HTML-level build transforms for published pages: inline `APP_CONFIG`,
 * T=0 boot prefetcher script generation, and safe HTML minification.
 */
const esbuild = require("esbuild");

const JS_MIN = { loader: "js", minify: true, target: ["es2020"], charset: "utf8" };
const BOOT_TIMEOUT_MS = 30000;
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

module.exports = { bootPrefetchTag, inlineConfigTag, minifyHtml };
