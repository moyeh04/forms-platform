/**
 * The actions of the instructor page: who the link is, its data and its
 * reviews.
 */

var ViewerController = (function () {
  /**
   * Answers the `viewer.me` action.
   *
   * @param {!Object} _req The request body, which holds nothing else.
   * @param {!Object} client The private link, checked by the router.
   * @return {*} The answer, sent back as JSON.
   */
  function me(_req, client) {
    return {
      client: { name: client.name, canReview: client.canReview },
      forms: ViewerRules.viewerForms(client).map(function (f) {
        return Object.assign(ViewerRules.viewFormMetadata(f), { icon: f.icon });
      }),
    };
  }

  /**
   * Resolves the requested reservation mode, handling `"auto"` by picking
   * `"today"` when today matches a scheduled day (including overnight spillover
   * from yesterday) and `"all"` otherwise.
   *
   * @param {!Object} req The request body.
   * @param {string} kind The view kind (`reservation`, `team` or `whatsapp`).
   * @param {!Object} form The form.
   * @param {string} today Today's date as `yyyy-MM-dd`.
   * @return {string} One of `today`, `day` or `all`.
   */
  function resolveMode_(req, kind, form, today) {
    if (req.mode === "today" || req.mode === "day") return req.mode;
    if (req.mode === "auto" && kind === "reservation") {
      var slots = form.slots || {};
      var hasToday = (slots.days || []).some(function (d) {
        if (d.date === today) return true;
        if (!d.date || Rules.shiftDate(d.date, 1) !== today) return false;
        return (d.times || []).some(function (tm) {
          return Rules.isOvernightSlot(d, tm);
        });
      });
      return hasToday ? "today" : "all";
    }
    return "all";
  }

  /**
   * Answers the `viewer.data` action.
   *
   * @param {!Object} req The request body.
   * @param {!Object} client The private link, checked by the router.
   * @return {*} The answer, sent back as JSON.
   */
  function data(req, client) {
    var form = ViewerService.requireClientForm(client, req.slug);
    var kind = ViewerRules.viewKind(form);
    var days = form.slots?.days || [];
    var today = kind === "reservation" ? Time.todayIso() : "";
    var mode = resolveMode_(req, kind, form, today);
    var out = {
      form: ViewerRules.viewFormMetadata(form),
      kind: kind,
      columns: ViewerRules.visibleColumns(client, form),
      canReview: client.canReview,
      steps: form.review?.steps || [],
      generatedAt: Time.nowIso(),
    };
    if (req.mode === "auto" || kind === "reservation") out.resolvedMode = mode;
    if (kind === "reservation") {
      out.today = today;
      out.slotFormat = "24h";
      out.markScale = Rules.marksScale(form);
      out.days = days.map(function (d) {
        return { id: d.id, label: d.label, date: d.date };
      });
      out.rows = ViewerService.reservationRows(form, client, mode, String(req.dayId || ""));
    } else if (kind === "team") {
      out.groups = ViewerService.teamGroups(form, client);
      out.sizeAlerts = ViewerService.viewerSizeAlerts(form, client);
      Object.assign(out, ViewerService.progressOf(form, client));
    } else {
      out.rows = ViewerService.whatsappRows(form, client);
    }
    return out;
  }

  /**
   * Answers the `viewer.open` action: combines `viewer.me` with the initial
   * form's `viewer.data` payload in one request.
   *
   * @param {!Object} req The request body, with optional `slug` and `mode`.
   * @param {!Object} client The private link, checked by the router.
   * @return {*} The answer, sent back as JSON.
   */
  function open(req, client) {
    var info = me(req, client);
    var targetSlug = String(req.slug || "") || (info.forms[0] ? info.forms[0].slug : "");
    var viewData = targetSlug
      ? data({ slug: targetSlug, mode: req.mode || "all", dayId: req.dayId }, client)
      : null;
    return {
      client: info.client,
      forms: info.forms,
      slug: viewData ? viewData.form.slug : "",
      data: viewData,
    };
  }

  /**
   * Answers the `viewer.review` action.
   *
   * @param {!Object} req The request body.
   * @param {!Object} client The private link, checked by the router.
   * @return {*} The answer, sent back as JSON.
   */
  function review(req, client) {
    var form = ViewerService.requireClientForm(client, req.slug);
    if (!client.canReview) ApiError.fail("forbidden", "This link is read-only.");
    ViewerService.reviewSubmission(form, req.submissionId, String(req.stepId), String(req.status));
    ResponsesNotify.afterChange(form);
    return { updated: true };
  }

  return { me, open, data, review };
})();
