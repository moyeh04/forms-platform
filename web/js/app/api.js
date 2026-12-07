/**
 * Plain-text JSON POST client for Apps Script with one-shot boot prefetches,
 * timeouts, single read retries, auth-error revocation, and SWR read caching.
 */
(function (App) {
  "use strict";

  var PIN_KEY = "fp_admin_pin";
  var DEVICE_KEY = "fp_admin_device";
  var DEFAULT_TIMEOUT_MS = 30000;
  var LONG_TIMEOUT_MS = 60000;
  var BOOT_TTL_MS = 15000;
  var RETRY_DELAY_MS = 350;
  var TIMEOUT_MSG = "The server took too long to respond. Try again.";
  var NETWORK_MSG = "Could not reach the server. Check your connection and try again.";
  var NOT_CONFIGURED =
    "The website is not connected to the backend yet. Set the GitHub Actions API_URL " +
    "variable and publish through GitHub Actions. For local preview, run pnpm run dev.";
  var LONG_ACTION = /^admin\.(?:print|download)\./;
  var UNCONFIGURED = /^(?:$|PASTE_)/;
  var AUTH_CODES = "bad_pin locked device_locked bad_token revoked link_expired";
  var AUTH_ERRORS = new Set((AUTH_CODES + " key_needed bad_access_key key_locked").split(" "));
  var authListeners = [];

  /**
   * Makes the error a call throws.
   * @param {string} code The error code.
   * @param {string} message The English message.
   * @param {*=} details Optional backend details.
   * @return {!Error} The error, with `code` and `details`.
   */
  function apiError(code, message, details) {
    return Object.assign(new Error(message), { code, details });
  }

  /**
   * Registers an auth-error listener invoked on foreground or background failure.
   * @param {function(!Error, {action: string, background: boolean})} fn Handler.
   * @return {function()} Unsubscribe function.
   */
  function onAuthError(fn) {
    if (typeof fn !== "function") return function () {};
    if (authListeners.indexOf(fn) === -1) authListeners.push(fn);
    return function () {
      var i = authListeners.indexOf(fn);
      if (i !== -1) authListeners.splice(i, 1);
    };
  }

  /**
   * Evicts cached reads and boot prefetches on auth failure and notifies listeners.
   * @param {!Error} e The auth error.
   * @param {string} action The action name.
   * @param {boolean} bg True during background SWR revalidation.
   */
  function notifyAuth(e, action, bg) {
    if (App.readCache) App.readCache.clear();
    clearBoot();
    authListeners.slice().forEach(function (fn) {
      fn(e, { action: action, background: bg });
    });
  }

  /** Aborts and clears all pending one-shot boot prefetch entries. */
  function clearBoot() {
    var list = window.__FP_BOOT__;
    if (!Array.isArray(list)) return;
    for (var i = 0; i < list.length; i++) list[i]?.abort?.();
    list.length = 0;
  }

  /**
   * Checks whether a boot prefetch entry matches a request payload.
   * @param {!Object} e The boot entry.
   * @param {!Object} p The request payload.
   * @return {boolean} True when action, slug, id, token, key, pin and device match.
   */
  function matchesBoot(e, p) {
    var want = [p.action, p.slug, p.id, p.token, p.accessKey, p.admin?.pin, p.admin?.device];
    var got = [e.action, e.slug, e.id, e.token, e.key, e.pin, e.device];
    return want.every(function (v, i) {
      return (v || "") === (got[i] || "");
    });
  }

  /**
   * Consumes a matching, unexpired boot prefetch entry and prunes stale ones.
   * @param {!Object} payload The request payload.
   * @return {?Object} The matching boot entry, or null.
   */
  function takeBoot(payload) {
    var list = window.__FP_BOOT__;
    if (!Array.isArray(list) || !list.length) return null;
    var now = Date.now();
    for (var j = list.length - 1; j >= 0; j--) {
      var at = list[j]?.at;
      if (typeof at !== "number" || !Number.isFinite(at) || now < at || now - at > BOOT_TTL_MS) {
        list[j]?.abort?.();
        list.splice(j, 1);
      }
    }
    var idx = list.findIndex(function (e) {
      return matchesBoot(e, payload);
    });
    return idx === -1 ? null : list.splice(idx, 1)[0];
  }

  /**
   * Starts a fetch request for `payload`, or returns a matched boot promise.
   * @param {!Object} payload The request payload.
   * @param {?Object} boot Matched boot entry, or null.
   * @param {?AbortController} ac Optional abort controller.
   * @return {!Promise<!Response>} The response promise.
   */
  function startReq(payload, boot, ac) {
    if (boot) return boot.promise;
    var url = window.APP_CONFIG?.API_URL || "";
    if (UNCONFIGURED.test(url)) throw apiError("not_configured", NOT_CONFIGURED);
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
      redirect: "follow",
      signal: ac?.signal,
    });
  }

  /**
   * Sends a request with an action timeout and optional boot prefetch reuse.
   * @param {!Object} payload The request.
   * @param {boolean=} useBoot True to allow consuming a boot prefetch.
   * @return {!Promise<!Response>} The raw response.
   */
  async function send(payload, useBoot) {
    var boot = useBoot ? takeBoot(payload) : null;
    var ms = LONG_ACTION.test(payload.action || "") ? LONG_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
    var ac = !boot && typeof AbortController === "function" ? new AbortController() : null;
    var abort = boot ? boot.abort : ac?.abort.bind(ac);
    var timer = null;
    var timedOut = false;
    try {
      var req = startReq(payload, boot, ac);
      if (typeof window.setTimeout !== "function") return await req;
      req.catch(function () {});
      return await Promise.race([
        req,
        new Promise(function (_resolve, reject) {
          timer = window.setTimeout(function () {
            timedOut = true;
            reject(apiError("timeout", TIMEOUT_MSG));
            abort?.();
          }, ms);
        }),
      ]);
    } catch (e) {
      if (e?.code === "not_configured" || e?.code === "timeout") throw e;
      var hitTimeout = timedOut || boot?.timedOut;
      throw apiError(hitTimeout ? "timeout" : "network", hitTimeout ? TIMEOUT_MSG : NETWORK_MSG);
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  }

  /**
   * Parses and validates a backend JSON response.
   * @param {!Response} res The fetch response.
   * @return {!Promise<!Object>} The parsed payload when `ok` is true.
   */
  async function parseResponse(res) {
    var data = await res.json().catch(function () {
      throw apiError("bad_response", "The server sent an unexpected answer.");
    });
    if (data?.ok) return data;
    var er = data?.error || {};
    throw apiError(er.code || "server_error", er.message || "Something went wrong.", er.details);
  }

  /**
   * Runs one attempt, evicting cache on auth errors, retrying reads on network.
   * @param {!Object} payload The request payload.
   * @param {{retry: (boolean|undefined), useBoot: (boolean|undefined),
   *     bg: (boolean|undefined)}=} opts Execution controls.
   * @return {!Promise<!Object>} The answer.
   */
  async function fetchLive(payload, opts = {}) {
    try {
      return await parseResponse(await send(payload, !!opts.useBoot));
    } catch (e) {
      if (AUTH_ERRORS.has(e?.code)) notifyAuth(e, String(payload.action || ""), !!opts.bg);
      if (!opts.retry || e?.code !== "network") throw e;
      await new Promise(function (resolve) {
        setTimeout(resolve, RETRY_DELAY_MS);
      });
      return fetchLive(payload, { retry: false, useBoot: false, bg: !!opts.bg });
    }
  }

  /**
   * Calls the backend, using readCache for reads and scoped invalidation on writes.
   * @param {!Object} payload The request, with its `action`.
   * @param {!Object=} opts Optional cache and boot controls.
   * @return {!Promise<!Object>} The answer, when `ok` is true.
   */
  async function call(payload, opts) {
    var cache = App.readCache;
    if (cache?.isRead(payload.action)) {
      var useBoot = !opts?.force || Boolean(opts?.useBoot);
      return cache.read(
        payload,
        function (bg) {
          return fetchLive(payload, { retry: true, useBoot: bg ? false : useBoot, bg: !!bg });
        },
        opts,
      );
    }
    clearBoot();
    if (cache) (cache.invalidateForWrite || cache.clear)(payload);
    try {
      return await fetchLive(payload, { retry: false, useBoot: false, bg: false });
    } finally {
      clearBoot();
      if (cache) (cache.invalidateForWrite || cache.clear)(payload);
    }
  }

  /**
   * Reads or writes a key in `localStorage` or `sessionStorage`.
   * @param {string} kind Either 'localStorage' or 'sessionStorage'.
   * @param {string} key Storage key.
   * @param {boolean} keepEmpty True to ignore falsy writes instead of removing.
   * @param {string=} val When provided, writes or removes the key.
   * @return {string} Stored value when reading, or ''.
   */
  function stored(kind, key, keepEmpty, val) {
    try {
      var s = window[kind];
      if (!s) return "";
      if (val === undefined) return s.getItem(key) || "";
      if (val) s.setItem(key, val);
      else if (!keepEmpty) s.removeItem(key);
    } catch {
      /* storage off */
    }
    return "";
  }

  var getPin = stored.bind(null, "sessionStorage", PIN_KEY, false, undefined);
  var getDevice = stored.bind(null, "localStorage", DEVICE_KEY, false, undefined);
  var setDevice = stored.bind(null, "localStorage", DEVICE_KEY, true);

  /**
   * Keeps or clears the admin PIN in this tab, clearing read cache and boot.
   * @param {string} p The PIN, or '' to forget it.
   */
  function setPin(p) {
    clearBoot();
    if (App.readCache) App.readCache.clear();
    stored("sessionStorage", PIN_KEY, false, p || "");
  }

  /**
   * Makes an admin call with the tab's PIN and browser device pass.
   * @param {string} action The action.
   * @param {?Object=} extra Request fields.
   * @param {string=} pin Override PIN.
   * @param {!Object=} opts Optional cache controls.
   * @return {!Promise<!Object>} The answer.
   */
  function admin(action, extra, pin, opts) {
    var adm = { pin: pin ?? getPin(), device: getDevice() };
    return call(Object.assign({}, extra || {}, { action: action, admin: adm }), opts);
  }

  /**
   * Makes a call with the private link token of an instructor or client.
   * @param {string} action The action.
   * @param {string} token The token.
   * @param {?Object=} extra Request fields.
   * @param {!Object=} opts Optional cache controls.
   * @return {!Promise<!Object>} The answer.
   */
  function viewer(action, token, extra, opts) {
    return call(Object.assign({}, extra || {}, { action: action, token: token }), opts);
  }

  App.api = {
    call,
    admin,
    viewer,
    getPin,
    setPin,
    getDevice,
    setDevice,
    clearBoot,
    isAuthError: AUTH_ERRORS.has.bind(AUTH_ERRORS),
    onAuthError,
    error: apiError,
  };
})(window.App);
