/**
 * The Details dialog of a submission: every answer, the edit key, the
 * review steps, and the buttons that reset the key or delete it.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var ui = App.ui;
  var h = ui.h;

  /** Where the key rows go: after the reference and the date sent. */
  var KEY_ROWS_AT = 4;

  /**
   * Draws an answer the way its question needs.
   *
   * @param {!Object} form The form.
   * @param {!Object} f The question.
   * @param {*} v The answer.
   * @return {*} The answer as shown.
   */
  function answerNode(form, f, v) {
    if (f.type === "members") {
      return h(
        "div",
        null,
        v.map(function (m) {
          return h(
            "div",
            null,
            ui.bdi(m.name),
            " ",
            h("span", { class: "mono" }, m.code),
            " ",
            h("span", { class: "mono" }, m.phone),
          );
        }),
      );
    }
    if (f.type === "slot") return R.slotText(form, v);
    if (f.type === "drive_link") {
      var href = ui.safeHref(v);
      return href
        ? h("a", { href: href, target: "_blank", rel: "noopener noreferrer" }, "Open link")
        : String(v || "");
    }
    if (f.type === "arabic_name") return ui.bdi(v);
    return String(v);
  }

  /**
   * Whether an answer is left out: an empty one, or the teammates of a
   * booking when the form does not ask for them.
   *
   * @param {!Object} form The form.
   * @param {!Object} f The question.
   * @param {*} v The answer.
   * @return {boolean} True to leave it out.
   */
  function skipped(form, f, v) {
    if (form.type === FormType.RESERVATION && f.role === "members" && f.enabled === false) {
      return true;
    }
    return v === undefined || v === "" || (Array.isArray(v) && !v.length);
  }

  /**
   * Draws inherited parent registration details (reference, Drive link, and
   * teammates) that are not already shown by the booking form's own questions.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {!Array<!Element>} rows Output definition-list nodes, mutated.
   */
  function inheritedRows(form, s, rows) {
    if (s.parentRef) {
      rows.push(h("dt", null, "Parent registration"), h("dd", { class: "mono" }, s.parentRef));
    }
    var hasLinkField = (form.fields || []).some(function (f) {
      return f.type === "drive_link" && !!s.data[f.id];
    });
    var extHref = ui.safeHref(s.link);
    if (extHref && !hasLinkField) {
      rows.push(
        h("dt", null, "Project link"),
        h(
          "dd",
          null,
          h("a", { href: extHref, target: "_blank", rel: "noopener noreferrer" }, "Open link"),
        ),
      );
    }
    var mates = (s.teamMembers || []).filter(function (m) {
      return !m.leader;
    });
    var showedMembers = (form.fields || []).some(function (f) {
      return f.type === "members" && !skipped(form, f, s.data[f.id]);
    });
    if (mates.length && !showedMembers) {
      rows.push(
        h("dt", null, "Team members"),
        h("dd", null, answerNode(form, { type: "members" }, mates)),
      );
    }
  }

  /**
   * Draws the reference, the date sent and every answer as rows.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @return {!Array<!Element>} The rows.
   */
  function answerRows(form, s) {
    var rows = [
      h("dt", null, "Reference"),
      h("dd", null, s.ref),
      h("dt", null, "Sent"),
      h("dd", null, A.fmtDate(s.created)),
    ];
    (form.fields || []).forEach(function (f) {
      var v = s.data[f.id];
      if (skipped(form, f, v)) return;
      rows.push(h("dt", null, f.label.en), h("dd", null, answerNode(form, f, v)));
    });
    inheritedRows(form, s, rows);
    return rows;
  }

  /**
   * Makes a new key and shows it once.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {?Object} key The key rows, or null when the form has none.
   * @return {!Promise<boolean>} False to keep the dialog open.
   */
  async function resetKey(form, s, key) {
    var r = await A.call("admin.submission.resetKey", {
      slug: form.slug,
      submissionId: s.id,
    });
    s.keyKnown = true;
    s.keyExpires = r.keyExpires;
    if (key) key.paintUntil();
    A.reveal(
      "New key for " + r.ref,
      "Give this key to the student. They open the form link and choose" +
        ' "Edit or cancel with your key". It works until ' +
        A.fmtDate(r.keyExpires) +
        ". The old key stops working. You can see it again any time under" +
        " Details.",
      r.key,
      true,
    );
    return false;
  }

  /**
   * Cancels the submission after a domain-specific confirmation.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @param {function()} close Closes the dialog.
   * @return {!Promise<boolean>} False, as the dialog is already closed.
   */
  async function remove(form, s, page, close) {
    close();
    await R.cancelSubmission(form, s, page);
    return false;
  }

  /**
   * Closes Details and opens the Move slot dialog for a booking.
   *
   * @param {!Object} form Reservation form.
   * @param {!Object} s Booking submission.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @param {function()} close Closes the Details dialog.
   * @return {boolean} False, as Details is already closed.
   */
  function openMove(form, s, page, close) {
    close();
    R.moveSlot(form, s, page);
    return false;
  }

  /**
   * Opens the Details dialog of a submission.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {(!Object|function())} page Responses page state or reload callback.
   */
  R.details = function (form, s, page) {
    var rows = answerRows(form, s);
    var key = form.editKey?.enabled ? R.keyRows(form, s) : null;
    if (key) rows.splice(KEY_ROWS_AT, 0, ...key.rows);
    var steps = (form.review?.steps || []).map(function (st) {
      var cb = typeof page === "object" ? page?.onReviewChange : undefined;
      return h("div", { class: "row" }, A.field(st.label.en, R.reviewSelect(form, s, st, cb)));
    });
    var body = h("div", { class: "detail" }, h("dl", null, rows), steps);
    var actions = [
      {
        text: "Reset key",
        kind: "quiet",
        lead: true,
        onclick: resetKey.bind(null, form, s, key),
      },
    ];
    if (form.type === FormType.RESERVATION && (form.slots?.days || []).length) {
      actions.push({
        text: "Move slot",
        kind: "quiet",
        lead: true,
        name: "move-slot",
        onclick: openMove.bind(null, form, s, page),
      });
    }
    actions.push(
      {
        text: R.cancelCopy(form).action,
        kind: "danger",
        lead: true,
        name: "cancel-submission",
        onclick: remove.bind(null, form, s, page),
      },
      { text: "Close", kind: "quiet" },
    );
    A.modal("Registration " + s.ref, body, actions, { size: "md" });
  };
})(window.App);
