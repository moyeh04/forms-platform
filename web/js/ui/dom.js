/**
 * Builds page elements without a framework: `h` makes an element with its
 * attributes and children, `clear` empties one. Every other part of `App.ui`
 * draws with these.
 */
(function (App) {
  "use strict";

  /** The attributes set as a true or false property, not as text. */
  var FLAGS = ["checked", "disabled", "selected", "hidden", "readOnly"];
  var CONTROL_CHAR_END = 32;
  var DEL_CHAR_CODE = 127;
  var HTTP_SCHEME = /^https?:\/\//i;
  var ALLOWED_HREF_SCHEME = /^(?:https?:\/\/|(?:tel|mailto|blob):)/i;
  var PROTOCOL_REL = /^[/\\]{2}/;
  var HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
  var WHITESPACE = /\s/;
  var CHUNK_URL = /^assets\/bundles\/[a-z0-9-]+\.(?:css|js)(?:\?v=[a-z0-9]+)?$/i;
  var DEFAULT_LINK_ICON = 15;

  /**
   * Says whether an `href` attribute value uses an allowed scheme (`https:`,
   * `http:`, `tel:`, `mailto:`, `blob:`), fragment (`#`), or relative path
   * without control characters.
   *
   * @param {*} raw The candidate `href` value.
   * @return {boolean} True when safe to place on an element.
   */
  function isAllowedHref(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!s) return true;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < CONTROL_CHAR_END || c === DEL_CHAR_CODE) return false;
    }
    if (s.charAt(0) === "#") return true;
    if (ALLOWED_HREF_SCHEME.test(s)) return true;
    if (PROTOCOL_REL.test(s)) return false;
    return !HAS_SCHEME.test(s);
  }

  /**
   * Says whether a value stands for nothing to add.
   *
   * @param {*} v The value.
   * @return {boolean} True for undefined, null and false.
   */
  function isNothing(v) {
    return v === undefined || v === null || v === false;
  }

  /**
   * Sets an attribute that is a property of the element: the class, a
   * style object, data fields or the value.
   *
   * @param {!Element} el The element.
   * @param {string} k The attribute name.
   * @param {*} v The value.
   * @return {boolean} True when it was one of these and is now set.
   */
  function setProperty(el, k, v) {
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k === "value") el.value = v;
    else return false;
    return true;
  }

  /**
   * Sets one attribute of an element: a class, a style object, data
   * fields, an event handler (`onclick`), a value, a flag, or plain text.
   *
   * @param {!Element} el The element.
   * @param {string} k The attribute name.
   * @param {*} v The value; nothing is set for undefined, null or false.
   */
  function setAttr(el, k, v) {
    if (isNothing(v) || setProperty(el, k, v)) return;
    if (k.toLowerCase() === "href") {
      if (isAllowedHref(v)) el.setAttribute("href", v === true ? "" : String(v).trim());
      return;
    }
    if (k.slice(0, 2) === "on" && typeof v === "function") {
      el.addEventListener(k.slice(2), v);
    } else if (FLAGS.indexOf(k) !== -1) {
      if (v) el[k] = true;
    } else el.setAttribute(k, v === true ? "" : v);
  }

  /**
   * Adds children to an element: nodes, text, or arrays of either. Nothing
   * is added for undefined, null or false.
   *
   * @param {!Element} el The element.
   * @param {*} c The child.
   */
  function append(el, c) {
    if (isNothing(c)) return;
    if (Array.isArray(c)) {
      c.forEach(function (x) {
        append(el, x);
      });
    } else if (c.nodeType) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }

  /**
   * Makes an element, as in `h('div', {class: 'x', onclick: fn}, child,
   * 'text', [more])`.
   *
   * @param {string} tag The tag name.
   * @param {?Object} attrs The attributes, or null.
   * @param {...*} children The children.
   * @return {!Element} The element.
   */
  function h(tag, attrs, ...children) {
    var el = document.createElement(tag);
    var a = attrs || {};
    Object.keys(a).forEach(function (k) {
      setAttr(el, k, a[k]);
    });
    append(el, children);
    return el;
  }

  /**
   * Removes every child of an element.
   *
   * @param {!Element} el The element.
   * @return {!Element} The same element, now empty.
   */
  function clear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
    return el;
  }

  /**
   * Wraps text that may be Arabic so it stays isolated from surrounding text.
   *
   * @param {*} text The text to isolate.
   * @return {!Element} A `<bdi lang="ar">` element.
   */
  function bdi(text) {
    return h("bdi", { lang: "ar" }, text == null ? "" : String(text));
  }

  /**
   * Returns a safe HTTP(S) URL with no whitespace or control characters, or "".
   *
   * @param {*} raw Raw URL string.
   * @return {string} Trimmed safe URL, or empty string when unsafe.
   */
  function safeHref(raw) {
    var s = String(raw || "").trim();
    if (!HTTP_SCHEME.test(s) || WHITESPACE.test(s)) return "";
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < CONTROL_CHAR_END || c === DEL_CHAR_CODE) return "";
    }
    return s;
  }

  var chunkPromises = Object.create(null);
  var assetPromises = Object.create(null);

  /**
   * Appends a lazy `<link rel="stylesheet">` or `<script>` element once per URL,
   * caching succeeded assets so retries only re-fetch a failed sibling.
   *
   * @param {string} tag Either `'link'` or `'script'`.
   * @param {string} url Fingerprinted bundle URL.
   * @return {!Promise} Settles when the asset loads.
   */
  function loadChunkAsset(tag, url) {
    if (typeof url !== "string" || !CHUNK_URL.test(url)) {
      return Promise.reject(new Error("Invalid chunk URL: " + url));
    }
    var key = tag + ":" + url;
    if (assetPromises[key]) return assetPromises[key];
    var el = document.createElement(tag);
    if (tag === "link") {
      el.rel = "stylesheet";
      el.href = url;
    } else {
      el.src = url;
      el.async = false;
    }
    var p = new Promise(function (resolve, reject) {
      el.addEventListener("load", resolve, { once: true });
      el.addEventListener(
        "error",
        function () {
          el.remove();
          reject(new Error("Could not load " + url));
        },
        { once: true },
      );
    }).catch(function (err) {
      delete assetPromises[key];
      throw err;
    });
    assetPromises[key] = p;
    document.head.appendChild(el);
    return p;
  }

  /**
   * Lazily loads a named build chunk (`css` and `js`) once per page session.
   * Resolves immediately in unbundled dev/test mode or when already loaded.
   *
   * @param {string} name Chunk name registered on `window.__FP_CHUNKS__`.
   * @return {!Promise} Settles once the chunk is ready.
   */
  App.loadChunk = function (name) {
    var manifest = window.__FP_CHUNKS__;
    var entry =
      manifest && Object.prototype.hasOwnProperty.call(manifest, name) ? manifest[name] : null;
    if (!entry) return Promise.resolve();
    if (!chunkPromises[name]) {
      var jobs = [];
      if (entry.css) jobs.push(loadChunkAsset("link", entry.css));
      if (entry.js) jobs.push(loadChunkAsset("script", entry.js));
      chunkPromises[name] = Promise.all(jobs).catch(function (err) {
        delete chunkPromises[name];
        throw err;
      });
    }
    return chunkPromises[name];
  };

  /**
   * Builds a safe external link (`target="_blank" rel="noopener noreferrer"`),
   * returning null when `rawHref` is not a valid HTTP(S) URL.
   *
   * @param {*} rawHref Raw URL string.
   * @param {string=} label Link text; defaults to `'Open link'`.
   * @param {{iconName: (string|undefined), iconSize: (number|undefined),
   *     iconBefore: (boolean|undefined), cls: (string|undefined),
   *     role: (string|undefined), title: (string|undefined)}=} opts Link options.
   * @return {?Element} Anchor element, or null when unsafe.
   */
  function extLink(rawHref, label, opts) {
    var href = safeHref(rawHref);
    if (!href) return null;
    var o = opts || {};
    var text = label || "Open link";
    var glyph =
      o.iconName && App.ui.icon ? App.ui.icon(o.iconName, o.iconSize || DEFAULT_LINK_ICON) : null;
    var kids = o.iconBefore ? [glyph, text] : [text, glyph];
    return h(
      "a",
      {
        href: href,
        target: "_blank",
        rel: "noopener noreferrer",
        class: o.cls || null,
        role: o.role || null,
        title: o.title || null,
      },
      kids,
    );
  }

  App.ui = App.ui || {};
  App.ui.h = h;
  App.ui.clear = clear;
  App.ui.bdi = bdi;
  App.ui.safeHref = safeHref;
  App.ui.extLink = extLink;
})(window.App);
