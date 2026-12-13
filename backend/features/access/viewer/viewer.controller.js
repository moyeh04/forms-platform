/**
 * The actions of the instructor page: who the link is, its data, reviews,
 * progress marks, and booking marks.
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
      forms: ViewerService.viewerForms(client).map(function (f) {
        return Object.assign(ViewerRules.viewFormMetadata(f), { icon: f.icon });
      }),
    };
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
    var days = (form.slots && form.slots.days) || [];
    var today = kind === "reservation" ? Time.todayIso() : "";
    var mode = ViewerRules.resolveMode(req, kind, form, today);
    var out = {
      form: ViewerRules.viewFormMetadata(form),
      kind: kind,
      columns: ViewerRules.visibleColumns(client, form),
      canReview: client.canReview,
      steps: (form.review && form.review.steps) || [],
      generatedAt: Time.nowIso(),
    };
    if (req.mode === "auto" || kind === "reservation") out.resolvedMode = mode;
    if (kind === "reservation") {
      out.today = today;
      out.slotFormat = "24h";
      if (client.hiddenColumns.indexOf("mark") === -1) {
        out.markScale = Rules.marksScale(form);
        out.marks = Rules.marksConfig(form);
      }
      out.days = days.map((d) => ({ id: d.id, label: d.label, date: d.date }));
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
    return { updated: true };
  }

  /**
   * Answers the `viewer.progress.mark` action. Only a link that may mark
   * does; it gets the marks back as a link sees them.
   *
   * @param {!Object} req The request body.
   * @param {!Object} client The private link, checked by the router.
   * @return {*} The answer, sent back as JSON.
   */
  function markProgress(req, client) {
    var form = ViewerService.requireClientForm(client, req.slug);
    if (client.progress !== ProgressAccess.MARK) {
      ApiError.fail("forbidden", "This link cannot mark progress.");
    }
    return {
      progress: ProgressService.mark(
        form,
        req,
        "c:" + client.id,
        Rules.linkProgress.bind(null, form),
      ),
    };
  }

  /**
   * Answers the `viewer.marks.save` action. Only a link that may review and
   * does not hide the Mark column changes marks.
   *
   * @param {!Object} req The request body.
   * @param {!Object} client The private link, checked by the router.
   * @return {*} The answer, sent back as JSON.
   */
  function saveMarks(req, client) {
    var form = ViewerService.requireClientForm(client, req.slug);
    if (!client.canReview || client.hiddenColumns.indexOf("mark") !== -1) {
      ApiError.fail("forbidden", "This link cannot change marks.");
    }
    var hidden = ViewerService.effectiveMarkHidden(form, client);
    return {
      marks: BookingMarksService.save(form, req, {
        hidden: hidden,
        submissionId: String(req.submissionId || ""),
        clientId: client.id,
      }),
    };
  }

  return { me, open, data, review, markProgress, saveMarks };
})();
