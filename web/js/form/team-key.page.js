/**
 * The first step of a key booking: the registration key, then the team it opens
 * for the student to confirm.
 */
(function (App) {
  "use strict";

  var P = App.formPage;
  var h = App.ui.h;
  var t = P.t;
  var S = P.S;

  /** Milliseconds per second for lockout countdown ticks. */
  var MS_PER_SECOND = 1000;

  /** Active lockout countdown state for the key-booking team lookup step. */
  var lockState = { code: "", endMs: 0, timer: 0 };

  /**
   * Stops any running lockout countdown timer and optionally clears lock state.
   *
   * @param {boolean=} reset True to also clear stored code and deadline.
   */
  function stopLockCountdown(reset) {
    if (lockState.timer) clearTimeout(lockState.timer);
    lockState.timer = 0;
    if (reset) {
      lockState.code = "";
      lockState.endMs = 0;
    }
  }

  /**
   * Starts updating the team-key alert node every second until a lockout expires.
   *
   * @param {!Element} node The error element.
   */
  function bindLockCountdown(node) {
    stopLockCountdown(false);
    if (!lockState.code || !lockState.endMs) return;
    /** Recomputes remaining seconds and schedules the next tick. */
    function tick() {
      var left = Math.max(0, Math.ceil((lockState.endMs - Date.now()) / MS_PER_SECOND));
      var text = App.i18n.err({ error: lockState.code, details: { seconds: left } });
      S.teamError = text;
      node.textContent = text;
      if (left > 0 && node.isConnected) lockState.timer = setTimeout(tick, MS_PER_SECOND);
      else stopLockCountdown(true);
    }
    if (lockState.endMs <= Date.now()) tick();
    else lockState.timer = setTimeout(tick, MS_PER_SECOND);
  }

  /**
   * Draws the note that the team has a booking already. The key that found
   * the team usually opens its booking too; when it does not, the key
   * screen says so.
   *
   * @return {?Element} The note, or null when the team has none.
   */
  function bookedNote() {
    if (!S.teamBooked) return null;
    var text = S.teamSlot
      ? t("teamBookedAt", { when: P.displayValue(P.slotField(), S.teamSlot) })
      : t("teamBooked");
    return h("div", { class: "banner info", role: "status", name: "team-booked" }, text);
  }

  /**
   * Draws the team a key found, for the student to confirm.
   *
   * @return {!Array<?Element>} The parts of the step.
   */
  function foundTeam() {
    return [
      h("p", { class: "step-help" }, t("teamIs") + " (" + S.team.ref + ")"),
      P.teamSummary(),
      bookedNote(),
      h(
        "p",
        { class: "foot" },
        h(
          "button",
          {
            type: "button",
            class: "link-btn",
            name: "other-key",
            onclick: function () {
              forgetTeam();
              P.render();
            },
          },
          t("otherKey"),
        ),
      ),
    ];
  }

  /**
   * Draws the first step of a key booking: the key, then the team it opens
   * for the student to confirm.
   *
   * @return {!Array<?Element>} The parts of the step.
   */
  function teamBody() {
    if (S.team) return foundTeam();
    var input = P.keyInput(
      { id: "team-key", autocomplete: "off", value: S.teamKey },
      function (key) {
        S.teamKey = key;
      },
    );
    var error = h("p", { class: "error", role: "alert", hidden: !S.teamError }, S.teamError);
    bindLockCountdown(error);
    return [
      h("p", { class: "step-help" }, t("teamHelp", { form: S.form.keyBooking.title })),
      h(
        "div",
        { class: "field" + (S.teamError ? " has-error" : "") },
        h("label", { class: "label", for: "team-key" }, t("keyLabel")),
        input,
        error,
      ),
    ];
  }

  /** Forgets the team and its key. */
  function forgetTeam() {
    stopLockCountdown(true);
    S.team = null;
    S.teamBooked = false;
    S.teamSlot = null;
    S.teamCanMove = false;
    S.sourceKey = "";
    S.teamKey = "";
    S.teamError = "";
  }

  /**
   * Takes in the team a key found and moves the focus to the step title.
   *
   * @param {!Object} res The answer of bookingTeam.
   */
  function takeTeam(res) {
    S.team = res.team;
    S.teamBooked = !!res.booked;
    S.teamSlot = res.slot || null;
    S.teamCanMove = !!res.canMove;
    S.sourceKey = S.teamKey;
    S.busy = false;
    P.render();
    var title = document.getElementById("step-title");
    if (title?.focus) title.focus({ preventScroll: true });
  }

  /**
   * Finds the team of the typed key.
   *
   * @return {!Promise<void>} Settles when the page is drawn.
   */
  async function findTeam() {
    if (!P.isKey(S.teamKey)) {
      stopLockCountdown(true);
      S.teamError = t("errors.bad_key");
      P.render();
      return P.focusFirstError();
    }
    stopLockCountdown(true);
    S.busy = true;
    S.teamError = "";
    P.render();
    var res;
    try {
      res = await App.api.call({
        action: "bookingTeam",
        slug: S.slug,
        key: S.teamKey,
      });
    } catch (e) {
      S.busy = false;
      var secs = Number(e?.details?.seconds) || 0;
      lockState.code = secs > 0 ? e.code : "";
      lockState.endMs = secs > 0 ? Date.now() + secs * MS_PER_SECOND : 0;
      S.teamError = App.i18n.err(e) || e.message;
      P.render();
      return P.focusFirstError();
    }
    takeTeam(res);
  }

  P.teamBody = teamBody;
  P.findTeam = findTeam;
  P.forgetTeam = forgetTeam;
})(window.App);
