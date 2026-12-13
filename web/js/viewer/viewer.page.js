/** Private instructor/client viewer page (read-only; no PIN or Google account). */
(function (App) {
  "use strict";

  var V = App.viewer;
  var S = V.state;
  var ui = App.ui;
  var h = ui.h;
  var toast = ui.toast;

  var MS_PER_SECOND = 1000;
  var TWO_DIGITS = "00";
  var CLOCK_RE = /\d\d:\d\d:\d\d/;
  var lockState = { endMs: 0, template: "", expiredText: "", currentText: "", timer: 0 };

  /**
   * Formats whole seconds as `HH:mm:ss`.
   * @param {number} seconds Remaining seconds.
   * @return {string} Clock text such as `00:10:00`.
   */
  function clockText(seconds) {
    var s = Math.max(0, Math.floor(seconds));
    var m = Math.floor(s / 60);
    return [Math.floor(m / 60), m % 60, s % 60].map((n) => (TWO_DIGITS + n).slice(-2)).join(":");
  }

  /**
   * Stops any active lockout countdown timer and optionally clears lock state.
   * @param {boolean=} reset True to also clear stored deadline and template.
   */
  function stopCountdown(reset) {
    if (lockState.timer) clearTimeout(lockState.timer);
    lockState.timer = 0;
    if (reset)
      Object.assign(lockState, { endMs: 0, template: "", expiredText: "", currentText: "" });
  }

  /**
   * Replaces or appends the live remaining clock text in a lockout message.
   * @param {string} template The base message.
   * @param {number} left Remaining seconds.
   * @return {string} Message with current remaining time.
   */
  function withRemaining(template, left) {
    var clock = clockText(left);
    return CLOCK_RE.test(template)
      ? template.replace(CLOCK_RE, clock)
      : template + " (" + clock + ")";
  }

  /**
   * Writes an error message into viewer state and the mounted alert node.
   * @param {!Element} node The text node to update.
   * @param {string} text The message to show.
   */
  function writeLockText(node, text) {
    if (S.askKey) S.keyError = text;
    else S.error = text;
    node.textContent = text;
  }

  /**
   * Binds a 1-second countdown to an element when a lockout is active.
   * @param {?Element} node The text node to update.
   */
  function bindCountdown(node) {
    stopCountdown(false);
    if (!node || !lockState.endMs || !lockState.template) return;
    if ((S.askKey ? S.keyError : S.error) !== lockState.currentText) {
      stopCountdown(true);
      return;
    }
    /** Updates the countdown text and schedules the next tick while mounted. */
    function tick() {
      var left = Math.max(0, Math.ceil((lockState.endMs - Date.now()) / MS_PER_SECOND));
      if (left === 0) {
        writeLockText(node, lockState.expiredText || "You can try again now.");
        stopCountdown(true);
        return;
      }
      var text = withRemaining(lockState.template, left);
      lockState.currentText = text;
      writeLockText(node, text);
      lockState.timer = node.isConnected ? setTimeout(tick, MS_PER_SECOND) : 0;
    }
    if (lockState.endMs <= Date.now()) tick();
    else lockState.timer = setTimeout(tick, MS_PER_SECOND);
  }

  /**
   * Opens the link in the address.
   * @return {!Promise} Settles once the page is drawn.
   */
  V.start = async function () {
    stopCountdown(true);
    V.clearSession();
    Object.assign(S, { error: "", askKey: false, keyError: "" });
    var p = V.params();
    S.token = p.t;
    S.slug = p.f;
    if (!S.token) {
      S.error = "This link is missing its access code. Ask for a new one.";
      return V.render();
    }
    S.key = V.storedKey();
    await V.open();
  };

  /** Keeps the form in the address when the link shows it, or picks the first. */
  function pickForm() {
    if (!S.me.forms.some((f) => f.slug === S.slug))
      S.slug = S.me.forms[0] ? S.me.forms[0].slug : "";
  }

  /**
   * Says whether an error means the link or access key is no longer allowed.
   * @param {?Error} e The error.
   * @return {boolean} True when access was revoked or forbidden.
   */
  function isRevocation(e) {
    return !!e && (App.api.isAuthError(e.code) || e.code === "forbidden");
  }

  /**
   * Takes a refused open: asks for a key or shows why the link cannot open.
   * @param {!Error} e Why it was refused.
   */
  function refused(e) {
    stopCountdown(true);
    V.clearSession();
    var secs = Number(e?.details?.seconds) || 0;
    var msg = secs > 0 ? withRemaining(e.message, secs) : e.message;
    if (secs > 0) {
      Object.assign(lockState, {
        endMs: Date.now() + secs * MS_PER_SECOND,
        template: msg,
        currentText: msg,
        expiredText:
          e.code === "key_locked"
            ? "Too many wrong keys. You can try again now."
            : "Too many tries. You can try again now.",
      });
    }
    if (V.KEY_ERRORS.indexOf(e.code) === -1) {
      S.error = msg;
      return;
    }
    V.storeKey("");
    Object.assign(S, { key: "", askKey: true, keyError: e.code === "key_needed" ? "" : msg });
  }

  /**
   * Applies the viewer profile once authenticated and picks the active form.
   * @param {!Object} me `{client, forms}`.
   * @param {string=} slug Optional server-selected slug.
   */
  function acceptProfile(me, slug) {
    stopCountdown(true);
    S.me = me;
    S.askKey = false;
    S.keyError = "";
    if (S.key) V.storeKey(S.key);
    if (slug) S.slug = slug;
    else pickForm();
  }

  /**
   * Fallback open path when the backend does not expose `viewer.open`.
   * @param {number} seq The load sequence at open start.
   * @return {!Promise<boolean>} False when superseded by a newer load.
   */
  async function openLegacy(seq) {
    var me = await V.call("viewer.me");
    if (seq !== S.loadSeq) return false;
    acceptProfile(me);
    return S.slug ? V.load(false) : true;
  }

  /**
   * Boots via `viewer.open`, falling back to `viewer.me` + `viewer.data`.
   * @return {!Promise} Settles once the page is drawn.
   */
  V.open = async function () {
    S.loadSeq += 1;
    var seq = S.loadSeq;
    try {
      var opened = await V.call("viewer.open", { slug: S.slug || undefined });
      if (seq !== S.loadSeq) return;
      acceptProfile({ client: opened.client, forms: opened.forms || [] }, opened.slug);
      if (opened.data) V.takeData(S.slug, opened.data);
      else if (S.slug && !(await V.load(false))) return;
    } catch (e) {
      if (e.code === "unknown_action") {
        try {
          if (!(await openLegacy(seq))) return;
        } catch (fallbackErr) {
          refused(fallbackErr);
        }
      } else refused(e);
    }
    V.render();
  };

  /**
   * Loads the open form again (or uses cached data unless `force`) and draws.
   * @param {string=} msg What to say once it is loaded.
   * @param {boolean=} force True to force a network fetch.
   * @return {!Promise} Settles once the page is drawn.
   */
  V.reload = async function (msg, force) {
    try {
      var applied = await V.load(!!force);
      if (!applied) return;
      if (msg) toast(msg, "ok");
    } catch (e) {
      if (isRevocation(e)) refused(e);
      else toast(e.message, "err");
    }
    V.render();
  };

  /**
   * Draws the top bar: form title, metadata, viewer name, and theme switch.
   * @param {?Object} d The data of the open form.
   * @return {!Element} The bar.
   */
  function topBar(d) {
    return h(
      "header",
      { class: "admin-bar" },
      h("h1", null, d ? d.form.title : "Registrations"),
      d &&
        FormMetadata.display(d.form).map((item) =>
          h(
            "span",
            { class: "tag-sm" + (item.variant === "subject" ? " tag-subject" : "") },
            item.value,
          ),
        ),
      h("span", { class: "muted-note" }, "Viewing as " + S.me.client.name),
      ui.themeButton(),
    );
  }

  /** Draws the rows of the open form, by its kind. */
  V.paintBody = function () {
    if (V.resetPrint) V.resetPrint();
    var body = document.getElementById("body");
    var d = S.data;
    if (!body || !d) return;
    ui.clear(body);
    body.appendChild(
      d.kind === "reservation"
        ? V.bookings(d)
        : d.kind === "team"
          ? V.teams(d)
          : V.registrations(d),
    );
  };

  /** Draws the page: the reason the link cannot open, its key, or a form. */
  V.render = function () {
    stopCountdown();
    if (V.resetPrint) V.resetPrint();
    var root = document.getElementById("app");
    var el;
    ui.clear(root);
    if (S.error) {
      var closed = V.closedView(S.error);
      root.appendChild(closed);
      bindCountdown(closed.querySelector("p"));
      return;
    }
    if (S.askKey) {
      root.appendChild(V.keyView());
      bindCountdown(document.getElementById("access-key-err"));
      el = document.getElementById("access-key");
      if (el) el.focus();
      return;
    }
    var d = S.data;
    var page = h("div", { class: "admin-page" }, topBar(d));
    root.appendChild(page);
    if (!d) {
      page.appendChild(h("div", { class: "empty" }, "No forms have been shared with you yet."));
      return;
    }
    page.appendChild(V.toolbar(d));
    page.appendChild(h("div", { id: "body" }));
    V.paintBody();
  };

  if (App.api?.onAuthError) {
    App.api.onAuthError(function (e, info) {
      if (!info?.background) return;
      refused(e);
      V.render();
    });
  }
})(window.App);
