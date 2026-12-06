/**
 * Drafts: the answers are kept in the tab's session storage, so a reload does
 * not wipe a half-filled form.
 */
(function (App) {
  "use strict";

  var P = App.formPage;
  var S = P.S;

  /** Debounce delay before writing draft answers to session storage. */
  var DRAFT_DEBOUNCE_MS = 250;

  var timer = null;
  var dirty = false;
  var listening = false;

  /**
   * Gives the session storage key of this form's draft.
   *
   * @return {string} The key.
   */
  function draftKey() {
    return "fp_draft_" + S.slug;
  }

  /**
   * Finds the session storage, which a locked-down browser may refuse.
   *
   * @return {?Storage} The storage, or null.
   */
  function sess() {
    try {
      return window.sessionStorage;
    } catch {
      return null;
    }
  }

  /** Cancels any pending debounced draft write. */
  function cancelTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  /** Writes the current draft to session storage right away. */
  function flushDraft() {
    cancelTimer();
    dirty = false;
    var s = sess();
    if (!s || S.mode !== "new") return;
    try {
      s.setItem(draftKey(), JSON.stringify({ data: S.data, step: S.stepIndex }));
    } catch {
      /* quota exceeded or storage locked */
    }
  }

  /** Writes a pending debounced draft, if any, without writing a clean form. */
  function flushPending() {
    if (dirty) flushDraft();
  }

  /** Flushes any pending draft when the tab is hidden. */
  function onVisibility() {
    if (document.hidden) flushPending();
  }

  /** Attaches bfcache-safe lifecycle flush listeners once. */
  function ensureListeners() {
    if (listening) return;
    listening = true;
    window.addEventListener("pagehide", flushPending);
    document.addEventListener("visibilitychange", onVisibility);
  }

  /** Schedules a debounced write of the draft answers and step. */
  function saveDraft() {
    if (S.mode !== "new") return;
    ensureListeners();
    dirty = true;
    cancelTimer();
    timer = setTimeout(flushDraft, DRAFT_DEBOUNCE_MS);
  }

  /**
   * Brings back a kept draft. The team of a key booking is asked for again
   * after a reload: the key is never kept in the browser. A broken draft
   * is ignored.
   */
  function restoreDraft() {
    var s = sess();
    if (!s) return;
    var last = Math.max(0, S.steps.length - 1);
    try {
      var raw = s.getItem(draftKey());
      if (!raw) return;
      var d = JSON.parse(raw);
      S.data = d.data || {};
      S.stepIndex = P.keyMode() ? 0 : Math.max(0, Math.min(d.step || 0, last));
    } catch {
      /* ignore a broken draft or blocked storage */
    }
  }

  /** Forgets the draft and cancels any pending save. */
  function clearDraft() {
    cancelTimer();
    dirty = false;
    var s = sess();
    if (!s) return;
    try {
      s.removeItem(draftKey());
    } catch {
      /* storage locked */
    }
  }

  P.restoreDraft = restoreDraft;
  P.saveDraft = saveDraft;
  P.flushDraft = flushDraft;
  P.flushPending = flushPending;
  P.clearDraft = clearDraft;
})(window.App);
