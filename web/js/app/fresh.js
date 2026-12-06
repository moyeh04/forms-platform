/**
 * Keeps an open page on the version of the site that is published.
 *
 * GitHub Pages lets a browser keep a file for ten minutes and a tab can
 * stay open for days, so a page can be older than the site. The build
 * writes the version of the site into config.js and into version.json.
 * This file compares the two when the page opens, when its tab is looked
 * at again, and every few minutes. An older page reloads itself when
 * nothing would be lost; when something was typed or a dialog is open, it
 * offers a Reload button instead. A preview has no version, so nothing
 * happens there.
 */
(function (App) {
  "use strict";

  /** Check interval while the tab is shown (5 minutes), in milliseconds. */
  var EVERY_MS = 300000;

  /** Minimum interval between non-forced checks (30 seconds), in milliseconds. */
  var GAP_MS = 30000;

  /** The session storage key of the version this tab reloaded for. */
  var TRIED = "fp_fresh_tried";

  /** The local storage key holding the last cross-tab version check time. */
  var CHECKED_AT = "fp_fresh_checked_at";

  /** The BroadcastChannel name shared by open tabs for version updates. */
  var CHANNEL_NAME = "fp_fresh";

  var mine = "";
  var touched = false;
  var checking = false;
  var last = 0;
  var bar = null;
  var published = "";
  var channel = null;

  /**
   * Reads a key from Web Storage, or '' when blocked or unavailable.
   *
   * @param {string} name Either 'sessionStorage' or 'localStorage'.
   * @param {string} key Storage key.
   * @return {string} The stored value, or ''.
   */
  function getStored(name, key) {
    try {
      return window[name]?.getItem(key) || "";
    } catch {
      return "";
    }
  }

  /**
   * Writes a key to Web Storage, ignoring storage errors.
   *
   * @param {string} name Either 'sessionStorage' or 'localStorage'.
   * @param {string} key Storage key.
   * @param {string} value Value to store.
   */
  function setStored(name, key, value) {
    try {
      window[name]?.setItem(key, value);
    } catch {
      /* storage off */
    }
  }

  /**
   * Reads the version that is published now at low fetch priority.
   *
   * @return {!Promise<string>} The version, or '' when it cannot be read.
   */
  function read() {
    return window
      .fetch("version.json", { cache: "no-store", priority: "low" })
      .then(function (r) {
        return r.ok ? r.json() : {};
      })
      .then(function (j) {
        return String(j?.version || "");
      })
      .catch(function () {
        return "";
      });
  }

  /** Loads the page again. */
  function reload() {
    window.location.reload();
  }

  /**
   * Gives the words of the bar. A page in another language gives its own.
   *
   * @return {{text: string, action: string}} The message and the button.
   */
  function words() {
    return { text: "A newer version of this page is ready.", action: "Reload" };
  }

  /**
   * Says whether reloading now would lose edits or close an open dialog.
   *
   * @return {boolean} True when the page is in use.
   */
  function inUse() {
    return touched || !!document.querySelector(".overlay, dialog[open]");
  }

  /**
   * Makes the bar with its Reload button, at the top of the page.
   *
   * @return {!Element} The bar.
   */
  function makeBar() {
    var button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-primary sm";
    button.name = "fresh-reload";
    button.addEventListener("click", go);
    var made = document.createElement("div");
    made.className = "fresh-bar";
    made.setAttribute("role", "status");
    made.append(document.createElement("span"), button);
    document.body.insertBefore(made, document.body.firstChild);
    return made;
  }

  /** Shows the bar with current localized copy. */
  function show() {
    if (!bar) bar = makeBar();
    var w = F.words();
    bar.firstChild.textContent = w.text;
    bar.lastChild.textContent = w.action;
  }

  /** Reloads for the published version and marks it tried in sessionStorage. */
  function go() {
    setStored("sessionStorage", TRIED, published);
    F.reload();
  }

  /** Removes the bar. */
  function hide() {
    if (bar) bar.remove();
    bar = null;
  }

  /**
   * Compares a published version against this page's version and either
   * reloads, shows the bar, or hides it. Transient empty reads do nothing.
   *
   * @param {string} version The published version, or ''.
   */
  function compare(version) {
    if (!version) return;
    if (version === mine) {
      hide();
      return;
    }
    published = version;
    var tried = getStored("sessionStorage", TRIED) === version;
    if (tried || inUse()) show();
    else go();
  }

  /**
   * Says whether this tab or another open tab checked within `GAP_MS`.
   *
   * @return {boolean} True when a non-forced check should skip fetching.
   */
  function recentlyChecked() {
    var now = Date.now();
    if (now >= last && now - last < GAP_MS) return true;
    var shared = Number(getStored("localStorage", CHECKED_AT) || 0);
    return shared > 0 && shared <= now && now - shared < GAP_MS;
  }

  /** Records the current check timestamp locally and across tabs. */
  function stampChecked() {
    last = Date.now();
    setStored("localStorage", CHECKED_AT, String(last));
  }

  /** Opens the cross-tab BroadcastChannel when available. */
  function openChannel() {
    if (channel || typeof window.BroadcastChannel !== "function") return;
    try {
      channel = new window.BroadcastChannel(CHANNEL_NAME);
      channel.addEventListener("message", function (e) {
        if (!e.data?.version) return;
        last = Date.now();
        compare(String(e.data.version));
      });
    } catch {
      channel = null;
    }
  }

  /** Closes the BroadcastChannel on pagehide so bfcache stays clean. */
  function closeChannel() {
    if (!channel) return;
    try {
      channel.close();
    } catch {
      /* already closed */
    }
    channel = null;
  }

  /**
   * Compares this page with the published site and broadcasts updates.
   *
   * @param {boolean=} now True to skip the wait between two checks.
   * @return {!Promise<void>} Settles when the check is done.
   */
  function check(now) {
    if (!mine || checking || (!now && recentlyChecked())) return Promise.resolve();
    checking = true;
    stampChecked();
    return F.read()
      .then(function (version) {
        if (version && channel) {
          try {
            // oxlint-disable-next-line unicorn/require-post-message-target-origin -- channel
            channel.postMessage({ version: version });
          } catch {
            /* channel closed */
          }
        }
        compare(version);
      })
      .finally(function () {
        checking = false;
      });
  }

  /** Notes that the visitor typed or chose something. */
  function touch() {
    touched = true;
  }

  /** Checks when the tab is shown, unless the wait is not over. */
  function checkIfShown() {
    if (!document.hidden) void check();
  }

  /** Listens for tab visibility, bfcache restore, timer, and language changes. */
  function listen() {
    openChannel();
    document.addEventListener("input", touch, true);
    document.addEventListener("change", touch, true);
    document.addEventListener("visibilitychange", checkIfShown);
    window.addEventListener("pagehide", closeChannel);
    window.addEventListener("pageshow", function (e) {
      openChannel();
      if (e.persisted) void check(true);
    });
    window.setInterval(checkIfShown, EVERY_MS);
    new window.MutationObserver(function () {
      if (bar) show();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  }

  /**
   * Starts watching for a newer site version once the DOM is ready.
   *
   * @param {*} version The version of this page.
   * @return {!Promise<void>} Settles when the first check is done.
   */
  function start(version) {
    if (mine || !version) return Promise.resolve();
    mine = String(version);
    listen();
    if (document.readyState !== "loading") return check(true);
    return new Promise(function (done) {
      document.addEventListener("DOMContentLoaded", function () {
        void check(true).then(done);
      });
    });
  }

  var F = { read: read, reload: reload, words: words, check: check, start: start };
  App.fresh = F;
  void start((window.APP_CONFIG || {}).VERSION);
})(window.App);
