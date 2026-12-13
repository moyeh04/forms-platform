/**
 * The controls every list of responses shares: an Arabic name, a cell
 * with its label for the narrow layout, the status and review selects and
 * the Details button.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var ui = App.ui;
  var h = ui.h;
  var toast = ui.toast;

  /**
   * Gives a cell the label the narrow layout shows beside it.
   *
   * @param {string} label The label.
   * @param {!Element} td The cell.
   * @return {!Element} The same cell.
   */
  R.labelled = function (label, td) {
    td.dataset.label = label;
    return td;
  };

  /**
   * Draws the select that sets the status of a submission.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {function()=} onChange Optional callback after saving status.
   * @return {!Element} The select.
   */
  R.statusSelect = function (form, s, onChange) {
    var sel = A.select(
      s.status,
      A.SUB_STATUSES.map(function (x) {
        return [x, A.SUB_LABEL[x]];
      }),
      function (v) {
        var prev = s.status;
        A.call("admin.submission.update", {
          slug: form.slug,
          submissionId: s.id,
          patch: { status: v },
        })
          .then(function () {
            s.status = v;
            if (onChange) onChange();
            toast("Status updated", "ok");
          })
          .catch(function (e) {
            sel.value = prev;
            A.fail(e);
          });
      },
    );
    sel.setAttribute("aria-label", "Status of " + s.ref);
    return sel;
  };

  /**
   * Draws the select that sets one review step of a submission.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {!Object} step The review step.
   * @param {function(!Object, string, string)=} onChange Optional callback after saving.
   * @return {!Element} The select.
   */
  R.reviewSelect = function (form, s, step, onChange) {
    var sel = A.select(
      s.review?.[step.id] || "pending",
      A.REVIEW.map(function (x) {
        return [x, A.SUB_LABEL[x]];
      }),
      function (v) {
        var prev = s.review?.[step.id] || "pending";
        var patch = { review: {} };
        patch.review[step.id] = v;
        A.call("admin.submission.update", {
          slug: form.slug,
          submissionId: s.id,
          patch: patch,
        })
          .then(function () {
            s.review[step.id] = v;
            if (onChange) onChange(s, step.id, v);
            toast(step.label.en + ": " + v, "ok");
          })
          .catch(function (e) {
            sel.value = prev;
            A.fail(e);
          });
      },
    );
    sel.setAttribute("aria-label", step.label.en + " for " + s.ref);
    return sel;
  };

  /**
   * Returns domain-accurate cancel action text for a form type.
   *
   * @param {!Object} form The form.
   * @return {{action: string, body: string, toast: string}} Labels and confirmation copy.
   */
  R.cancelCopy = function (form) {
    if (form.type === FormType.RESERVATION) {
      return {
        action: "Cancel booking",
        body:
          "This frees the time slot. For linked teams, the team stays registered" +
          " and moves back to Not booked.",
        toast: "Booking cancelled",
      };
    }
    if (form.type === FormType.TEAM_REGISTRATION || form.type === FormType.TASK_SUBMISSION) {
      return {
        action: "Cancel team",
        body:
          "This cancels the team, frees every member's student code so they can" +
          " register again, and cancels any linked bookings for this team.",
        toast: "Team cancelled",
      };
    }
    return {
      action: "Cancel registration",
      body: "This cancels the registration and frees the student code so they can register again.",
      toast: "Registration cancelled",
    };
  };

  /**
   * Confirms and cancels a submission, patching the Responses page in place.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {(!Object|function())} page Responses page state or reload callback.
   * @return {!Promise<boolean>} True when cancelled.
   */
  R.cancelSubmission = async function (form, s, page) {
    var copy = R.cancelCopy(form);
    var ok = await ui.confirm({
      title: copy.action + " " + s.ref + "?",
      body: copy.body,
      confirmText: copy.action,
      danger: true,
    });
    if (!ok) return false;
    await A.call("admin.submission.delete", { slug: form.slug, submissionId: s.id });
    toast(copy.toast, "ok");
    if (typeof page === "function") page();
    else if (page?.onDelete) page.onDelete(s);
    else if (page?.reload) page.reload();
    return true;
  };

  /**
   * Draws the button that opens the details of a submission.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {(!Object|function())} page Responses page object or reload callback.
   * @return {!Element} The button.
   */
  R.detailsButton = function (form, s, page) {
    return h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet sm",
        name: "details",
        onclick: function () {
          R.details(form, s, page);
        },
      },
      "Details",
    );
  };

  /**
   * Draws a compact Move button for reservation rows with timetable days.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The booking.
   * @param {(!Object|function())} page Responses page object or reload callback.
   * @return {?Element} The button, or null when no timetable days exist.
   */
  R.moveButton = function (form, s, page) {
    if (form.type !== FormType.RESERVATION || !(form.slots?.days || []).length) return null;
    return h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet sm",
        name: "move-slot",
        "aria-label": "Move slot for " + s.ref,
        onclick: function () {
          R.moveSlot(form, s, page);
        },
      },
      "Move",
    );
  };

  /**
   * Draws a quiet danger Cancel button on a booking row or team card header.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @param {(!Object|function())} page Responses page object or reload callback.
   * @return {!Element} The button.
   */
  R.cancelButton = function (form, s, page) {
    return h(
      "button",
      {
        type: "button",
        class: "btn btn-quiet sm danger",
        name: "cancel-submission",
        "aria-label": R.cancelCopy(form).action + " " + s.ref,
        onclick: function () {
          void R.cancelSubmission(form, s, page).catch(A.fail);
        },
      },
      "Cancel",
    );
  };
})(window.App);
