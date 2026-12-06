/**
 * Talks to the Apps Script web app as plain-text JSON POSTs (no CORS
 * preflight). Integrates one-shot boot prefetches, timeouts, single read
 * retries, and in-memory read caching.
 */
(function (App) {
  "use strict";

  var PIN_KEY = "fp_admin_pin";
  var DEVICE_KEY = "fp_admin_device";
  var DEFAULT_TIMEOUT_MS = 30000;
  var LONG_TIMEOUT_MS = 60000;
  var RETRY_DELAY_MS = 350;
  var NOT_CONFIGURED =
    "The website is not connected to the backend yet. Set the GitHub " +
    "Actions API_URL variable and publish through GitHub Actions. For " +
    "local preview, run pnpm run dev.";

  /**
   * Makes the error a call throws.
   *
   * @param {string} code The error code.
   * @param {string} message The English message.
   * @param {*=} details Optional backend details.
   * @return {!Error} The error, with `code` and `details`.
   */
  function apiError(code, message, details) {
    var e = new Error(message);
    e.code = code;
    e.details = details;
    return e;
  }

  /**
   * Reads the backend URL the site was published with.
   *
   * @return {string} The URL.
   */
  function endpoint() {
    var url = window.APP_CONFIG?.API_URL || "";
    if (!url || url.indexOf("PASTE_") === 0) throw apiError("not_configured", NOT_CONFIGURED);
    return url;
  }

  /**
   * Picks the timeout for an API action.
   *
   * @param {string} action The action name.
   * @return {number} Timeout in milliseconds.
   */
  function timeoutFor(action) {
    return action.indexOf("admin.print.") === 0 || action.indexOf("admin.download.") === 0
      ? LONG_TIMEOUT_MS
      : DEFAULT_TIMEOUT_MS;
  }

  /**
   * Consumes a matching one-shot boot prefetch promise when available.
   *
   * @param {!Object} payload The request payload.
   * @return {?Promise<!Response>} The prefetched response promise, or null.
   */
  function takeBoot(payload) {
    var list = window.__FP_BOOT__;
    if (!Array.isArray(list) || !list.length) return null;
    var slug = payload.slug || "";
    var token = payload.token || "";
    var key = payload.accessKey || "";
    var pin = payload.admin?.pin || "";
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (
        e.action === payload.action &&
        (e.slug || "") === slug &&
        (e.token || "") === token &&
        (e.key || "") === key &&
        (e.pin || "") === pin
      ) {
        return list.splice(i, 1)[0].promise;
      }
    }
    return null;
  }

  /**
   * Sends a request to the backend with an AbortController timeout.
   *
   * @param {!Object} payload The request.
   * @param {boolean=} useBoot True to allow consuming a boot prefetch.
   * @return {!Promise<!Response>} The raw response.
   */
  async function send(payload, useBoot) {
    var prefetched = useBoot ? takeBoot(payload) : null;
    var url = prefetched ? "" : endpoint();
    var ac = !prefetched && typeof AbortController === "function" ? new AbortController() : null;
    var timer = ac
      ? setTimeout(
          function () {
            ac.abort();
          },
          timeoutFor(String(payload.action || "")),
        )
      : null;
    try {
      if (prefetched) return await prefetched;
      var opts = {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload),
        redirect: "follow",
      };
      if (ac) opts.signal = ac.signal;
      return await fetch(url, opts);
    } catch (e) {
      if (e?.code) throw e;
      throw apiError("network", "Could not reach the server. Check your connection and try again.");
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  /**
   * Parses and validates a backend JSON response.
   *
   * @param {!Response} res The fetch response.
   * @return {!Promise<!Object>} The parsed payload when `ok` is true.
   */
  async function parseResponse(res) {
    var data;
    try {
      data = await res.json();
    } catch {
      throw apiError("bad_response", "The server sent an unexpected answer.");
    }
    if (data?.ok) return data;
    var er = data?.error || {};
    throw apiError(
      er.code || "server_error",
      er.message || "Something went wrong. Try again.",
      er.details,
    );
  }

  /**
   * Executes a live call, retrying once on transient network failure for reads.
   *
   * @param {!Object} payload The request payload.
   * @param {boolean} canRetry True when a single network retry is safe.
   * @param {boolean} useBoot True when a boot prefetch may be consumed.
   * @return {!Promise<!Object>} The answer.
   */
  async function fetchLive(payload, canRetry, useBoot) {
    try {
      return await parseResponse(await send(payload, useBoot));
    } catch (e) {
      if (!canRetry || e?.code !== "network") throw e;
      await new Promise(function (resolve) {
        setTimeout(resolve, RETRY_DELAY_MS);
      });
      return await parseResponse(await send(payload, false));
    }
  }

  /**
   * Calls the backend, using the in-memory read cache for read actions and
   * invalidating it on non-read actions.
   *
   * @param {!Object} payload The request, with its `action`.
   * @param {!Object=} opts Optional cache controls.
   * @return {!Promise<!Object>} The answer, when `ok` is true.
   */
  async function call(payload, opts) {
    var cache = App.readCache;
    if (cache?.isRead(payload.action)) {
      return cache.read(
        payload,
        function () {
          return fetchLive(payload, true, true);
        },
        opts,
      );
    }
    if (cache) cache.clear();
    var out = await fetchLive(payload, false, false);
    if (cache) cache.clear();
    return out;
  }

  /**
   * Finds session storage, or null when blocked.
   *
   * @return {?Storage} The storage, or null.
   */
  function store() {
    try {
      return window.sessionStorage;
    } catch {
      return null;
    }
  }

  /**
   * Reads the trusted-device pass of this browser.
   *
   * @return {string} The pass, or ''.
   */
  function getDevice() {
    try {
      return window.localStorage.getItem(DEVICE_KEY) || "";
    } catch {
      return "";
    }
  }

  /**
   * Keeps the trusted-device pass the backend gave this browser.
   *
   * @param {string} pass The pass.
   */
  function setDevice(pass) {
    try {
      if (pass) window.localStorage.setItem(DEVICE_KEY, pass);
    } catch {
      /* storage off */
    }
  }

  /**
   * Reads the admin PIN kept in this tab.
   *
   * @return {string} The PIN, or ''.
   */
  function getPin() {
    var s = store();
    return s ? s.getItem(PIN_KEY) || "" : "";
  }

  /**
   * Keeps the admin PIN in this tab, or forgets it and clears cached reads.
   *
   * @param {string} p The PIN, or '' to forget it.
   */
  function setPin(p) {
    if (App.readCache) App.readCache.clear();
    var s = store();
    if (!s) return;
    if (p) s.setItem(PIN_KEY, p);
    else s.removeItem(PIN_KEY);
  }

  /**
   * Makes an admin call with the tab's PIN and browser device pass.
   *
   * @param {string} action The action.
   * @param {?Object=} extra Request fields.
   * @param {string=} pin Override PIN.
   * @param {!Object=} opts Optional cache controls.
   * @return {!Promise<!Object>} The answer.
   */
  function admin(action, extra, pin, opts) {
    var base = { action: action, admin: { pin: pin ?? getPin(), device: getDevice() } };
    return call(Object.assign(base, extra || {}), opts);
  }

  /**
   * Makes a call with the private link token of an instructor or client.
   *
   * @param {string} action The action.
   * @param {string} token The token.
   * @param {?Object=} extra Request fields.
   * @param {!Object=} opts Optional cache controls.
   * @return {!Promise<!Object>} The answer.
   */
  function viewer(action, token, extra, opts) {
    return call(Object.assign({ action: action, token: token }, extra || {}), opts);
  }

  App.api = {
    call: call,
    admin: admin,
    viewer: viewer,
    getPin: getPin,
    setPin: setPin,
    getDevice: getDevice,
    setDevice: setDevice,
    error: apiError,
  };
})(window.App);
