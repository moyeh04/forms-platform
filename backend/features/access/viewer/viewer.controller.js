/**
 * The actions of the instructor page: who the link is, its data, reviews,
 * progress marks, and booking marks.
 */

var ViewerController = (function () {
  var fail = ApiError.fail;

  /**
   * Resolves the requested form and checks client access.
   *
   * @param {!Object} client The authenticated private link.
   * @param {!Object} req Request body carrying `slug`.
   * @return {!Object} The form definition.
   */
  function formOf(client, req) {
    return ViewerService.requireClientForm(client, req.slug);
  }

  /**
   * Says whether the Mark column is hidden on `client`.
   *
   * @param {!Object} client The authenticated private link.
   * @return {boolean} True when `"mark"` is hidden.
   */
  function markHidden(client) {
    return client.hiddenColumns.indexOf("mark") !== -1;
  }

  /**
   * Answers the `viewer.me` action.
   *
   * @param {!Object} _req The request body, which holds nothing else.
   * @param {!Object} client The private link, checked by the router.
   * @return {*} The answer, sent back as JSON.
   */
  function me(_req, client) {
    return {
      client: {
        name: client.name,
        canReview: client.canReview,
        canConfigureMarks: !!client.canConfigureMarks,
        canAcceptSmallTeams: !!client.canAcceptSmallTeams,
      },
      forms: ViewerService.viewerForms(client).map((f) =>
        Object.assign(ViewerRules.viewFormMetadata(f), { icon: f.icon }),
      ),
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
    var form = formOf(client, req);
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
      out.days = days.map((d) => ({ id: d.id, label: d.label, date: d.date }));
      out.rows = ViewerService.reservationRows(form, client, mode, String(req.dayId || ""));
      if (!markHidden(client)) {
        out.markScale = Rules.marksScale(form);
        out.marks = Rules.marksConfig(form);
        if (client.canConfigureMarks && Rules.marksOn(form)) {
          out.canConfigureMarks = true;
          out.marksConfig = out.marks;
          out.marksBase = form.updatedAt;
          out.marksUsage = ViewerActions.marksUsage(form);
        }
      }
    } else if (kind === "team") {
      out.groups = ViewerService.teamGroups(form, client);
      out.sizeAlerts = ViewerService.viewerSizeAlerts(form, client);
      if (client.showSizeAlerts) out.canAcceptSmallTeams = !!client.canAcceptSmallTeams;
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
    var form = formOf(client, req);
    if (!client.canReview) fail("forbidden", "This link is read-only.");
    ViewerActions.reviewSubmission(form, req.submissionId, String(req.stepId), String(req.status));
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
    var form = formOf(client, req);
    if (client.progress !== ProgressAccess.MARK) {
      fail("forbidden", "This link cannot mark progress.");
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
    var form = formOf(client, req);
    if (!client.canReview || markHidden(client)) {
      fail("forbidden", "This link cannot change marks.");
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

  /**
   * Answers the `viewer.marks.config` action. Only an active link with
   * `canConfigureMarks` and a visible Mark column updates criteria on a
   * reservation form with marks enabled.
   *
   * @param {!Object} req The request body.
   * @param {!Object} client The private link, checked by the router.
   * @return {*} The answer, sent back as JSON.
   */
  function configMarks(req, client) {
    var form = formOf(client, req);
    if (!client.canConfigureMarks || markHidden(client)) {
      fail("forbidden", "This link cannot configure marks.");
    }
    if (form.type !== FormType.RESERVATION || !Rules.marksOn(form)) {
      fail("wrong_type", "Marks are not enabled on this form.");
    }
    return ViewerActions.configureMarks(form, req);
  }

  /**
   * Answers the `viewer.team.acceptSize` action. Only a link with
   * `canAcceptSmallTeams` and visible small-team alerts accepts a small team
   * on a team form whose size alerts are enabled.
   *
   * @param {!Object} req The request body.
   * @param {!Object} client The private link, checked by the router.
   * @return {*} The answer, sent back as JSON.
   */
  function acceptSize(req, client) {
    var form = formOf(client, req);
    if (!client.canAcceptSmallTeams || !client.showSizeAlerts) {
      fail("forbidden", "This link cannot accept small teams.");
    }
    if (
      ViewerRules.viewKind(form) !== "team" ||
      !Rules.sizeAlertLevels(Rules.sizeAlerts(form)).length
    ) {
      fail("wrong_type", "Small-team alerts are off on this form.");
    }
    return TeamsService.acceptSmallTeam(form, req.submissionId, !!req.accepted, client.name);
  }

  return { me, open, data, review, markProgress, saveMarks, configMarks, acceptSize };
})();
