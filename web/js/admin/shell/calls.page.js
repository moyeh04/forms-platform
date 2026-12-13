/**
 * The dashboard's calls to the backend and what it tells the admin when one
 * fails.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var HOVER_PREFETCH_MS = 120;
  var prefetchBusy = false;
  var prefetchPaused = false;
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
    var entry = window.__FP_CHUNKS__?.[name];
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
   * Builds an admin read payload without allowing `extra` to shadow `action`
   * or `admin`.
   *
   * @param {string} action The action name.
   * @param {?Object=} extra Optional request fields.
   * @return {?Object} Payload with active PIN and device, or null signed out.
   */
  function adminPayload(action, extra) {
    var pin = App.api.getPin();
    if (!pin) return null;
    var adm = { pin: pin, device: App.api.getDevice() };
    return Object.assign({}, extra || {}, { action: action, admin: adm });
  }

  /**
   * Seeds the in-memory read cache for an admin action using the active PIN.
   *
   * @param {string} action The action name.
   * @param {?Object} extra Request fields, or null.
   * @param {?Object} data The response snapshot to cache.
   * @param {number=} at Optional source fetch timestamp in ms.
   */
  A.seed = function (action, extra, data, at) {
    var payload = adminPayload(action, extra);
    if (!payload || !data || !App.readCache?.seed) return;
    if (at === undefined) prefetchPaused = false;
    App.readCache.seed(payload, data, at);
  };

  /**
   * Returns the cached fetch timestamp of an admin read in ms, or 0 if absent.
   *
   * @param {string} action The action name.
   * @param {?Object=} extra Request fields.
   * @return {number} Cached timestamp in ms, or 0.
   */
  A.fetchedAt = function (action, extra) {
    var payload = adminPayload(action, extra);
    return payload && App.readCache?.fetchedAt ? App.readCache.fetchedAt(payload) : 0;
  };

  /**
   * Warms the in-memory read cache for one admin read at a time when it is
   * neither fresh nor in flight, pausing automatically after auth failures.
   *
   * @param {string} action The action name.
   * @param {?Object=} extra Request fields.
   */
  A.prefetch = function (action, extra) {
    if (A.unsaved || prefetchBusy || prefetchPaused || !App.readCache?.isRead(action)) return;
    var payload = adminPayload(action, extra);
    if (!payload || App.readCache.isFresh(payload)) return;
    prefetchBusy = true;
    void A.call(action, extra, { waitRefresh: true })
      .catch(function () {})
      .finally(function () {
        prefetchBusy = false;
      });
  };

  /**
   * Attaches debounced pointer-hover intent prefetching to a navigation link.
   *
   * @param {!Element} el The link element.
   * @param {string} action The admin action to warm.
   * @param {?Object=} extra Optional request fields.
   * @return {!Element} The same element.
   */
  A.bindPrefetch = function (el, action, extra) {
    var timer = 0;

    /** Cancels a queued hover prefetch when the pointer leaves or clicks. */
    function cancel() {
      if (!timer) return;
      window.clearTimeout(timer);
      timer = 0;
    }

    el.addEventListener("pointerenter", function (e) {
      if (e.pointerType && e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      cancel();
      if (typeof window.setTimeout !== "function") return;
      timer = window.setTimeout(function () {
        timer = 0;
        if (el.isConnected) A.prefetch(action, extra);
      }, HOVER_PREFETCH_MS);
    });
    el.addEventListener("pointerleave", cancel);
    el.addEventListener("pointerdown", cancel);
    return el;
  };

  /**
   * Calls an admin action. A wrong PIN signs this window out. A lock is
   * passing: the PIN is kept and the message says to wait.
   *
   * @param {string} action The action.
   * @param {!Object=} extra What it is given.
   * @param {!Object=} opts Optional cache controls.
   * @return {!Promise<!Object>} Its answer.
   */
  A.call = async function (action, extra, opts) {
    try {
      var res = await App.api.admin(action, extra, undefined, opts);
      prefetchPaused = false;
      return res;
    } catch (e) {
      if (e.code === "bad_pin") {
        prefetchPaused = true;
        App.api.setPin("");
        A.start();
      } else if (e.code === "locked" || e.code === "device_locked") {
        prefetchPaused = true;
        if (App.readCache) App.readCache.clear();
        if (App.api.clearBoot) App.api.clearBoot();
      }
      throw e;
    }
  };

  if (App.api?.onAuthError) {
    App.api.onAuthError(function (e, info) {
      if (!info?.background) return;
      if (e.code === "bad_pin" && App.api.getPin()) {
        prefetchPaused = true;
        App.api.setPin("");
        A.start();
      } else if (e.code === "locked" || e.code === "device_locked") {
        prefetchPaused = true;
        if (App.readCache) App.readCache.clear();
        A.fail(e);
      }
    });
  }

  /**
   * Says what to tell the admin about a failed call.
   *
   * @param {?Object} e The error.
   * @return {string} The message, with the names of the fields refused.
   */
  A.message = function (e) {
    var msg = e?.message || "Something went wrong.";
    if (e && e.code === "invalid" && e.details) {
      msg += " (" + Object.keys(e.details).join(", ") + ")";
    }
    return msg;
  };

  /**
   * Tells the admin a call failed.
   *
   * @param {?Object} e The error.
   */
  A.fail = function (e) {
    App.ui.toast(A.message(e), "err");
  };

  /**
   * Runs a button action: disables the button, reports errors, always
   * enables it again.
   *
   * @param {?Element} btn The button.
   * @param {function(): !Promise} fn The action.
   * @return {!Promise} Its answer, or undefined when it failed.
   */
  A.busy = async function (btn, fn) {
    if (btn) btn.disabled = true;
    try {
      return await fn();
    } catch (e) {
      A.fail(e);
    } finally {
      if (btn) btn.disabled = false;
    }
  };
})(window.App);
