/**
 * Changing a form: which settings a patch may change, how each one is
 * cleaned, and refusing a change made on an old copy.
 */

var FormsPatch = (function () {
  var [FM, AE] = [FormMetadata, ApiError];
  /** Injected lifecycle hooks wired from the composition root (`routes.js`). */
  var hooks_ = { onSlugChanging: null };

  /**
   * Wires cross-feature lifecycle hooks from the composition root.
   *
   * @param {{onSlugChanging: (function()|undefined)}} deps Hook map.
   */
  function configure(deps) {
    if (deps && deps.onSlugChanging) hooks_.onSlugChanging = deps.onSlugChanging;
  }

  /**
   * Returns a required composition-root hook or throws loudly if unwired.
   *
   * @param {string} name Hook name.
   * @return {!Function} Configured callback.
   */
  function requireHook_(name) {
    if (!hooks_[name]) throw new Error("FormsPatch." + name + " not configured");
    return hooks_[name];
  }

  /** The settings a patch may change. */
  var PATCHABLE_ = [
    "title",
    "slug",
    "category",
    "status",
    "opensAt",
    "closesAt",
    "lang",
    "icon",
    "steps",
    "fields",
    "slots",
    "rules",
    "review",
    "matching",
    "editKey",
    "notifications",
    "messages",
    "keyBooking",
    "progress",
    "marks",
  ];

  /**
   * Refuses a status that is not one of the form states.
   *
   * @param {*} status The new status.
   * @throws {ApiError} `bad_status`.
   */
  function checkStatus_(status) {
    if (Object.values(FormStatus).indexOf(status) === -1) {
      AE.fail("bad_status", "Status must be draft, open, closed, or archived.");
    }
  }

  /**
   * Changes the link name of a form, refusing one another form uses.
   *
   * @param {!Object} form The form, changed in place.
   * @param {*} slug The new link name.
   * @throws {ApiError} `slug_taken`.
   */
  function setSlug_(form, slug) {
    var wanted = Text.slugify(slug);
    var clash = FormsRepository.findForm(wanted);
    if (clash && clash.id !== form.id) {
      AE.fail("slug_taken", "Another form already uses that link name.");
    }
    if (wanted !== form.slug) requireHook_("onSlugChanging")();
    form.slug = wanted;
  }

  /**
   * Writes one setting of a patch, cleaned the way that setting needs.
   *
   * @param {!Object} form The form, changed in place.
   * @param {string} k The setting.
   * @param {!Object} patch The patch.
   */
  function applyKey_(form, k, patch) {
    if (k === "status") checkStatus_(patch.status);
    if (k === "rules") form.rules = FormsRules.normalizeRules(form.rules, patch.rules);
    else if (k === "slots") form.slots = SlotsRules.normalizeSlots(patch.slots, form.slots);
    else if (k === "keyBooking") {
      form.keyBooking = FormsBooking.normalizeKeyBooking(form, patch.keyBooking);
    } else if (k === "marks") form.marks = FormsRules.normalizeMarks(form, patch.marks);
    else if (k === "progress") form.progress = FormsRules.normalizeProgress(form, patch.progress);
    else if (k === "category") form.category = FM.category(patch.category);
    else if (k === "slug") setSlug_(form, patch.slug);
    else form[k] = patch[k];
  }

  /**
   * Applies a patch to a form and saves it.
   *
   * @param {!Object} form The form.
   * @param {!Object} patch The settings to change.
   * @param {*} base The `updatedAt` of the copy the page was showing.
   * @param {?function(!Object)=} beforeApply Optional in-lock check on the fresh form.
   * @return {!Object} The saved form.
   * @throws {ApiError} `stale` when the form was saved since `base`.
   */
  function applyFormPatch_(form, patch, base, beforeApply) {
    if (beforeApply) beforeApply(form);
    if (base && String(base) !== form.updatedAt) {
      AE.fail(
        "stale",
        "This form was changed in another window since you opened it. " +
          "Press Discard to load the latest, then make your change again.",
      );
    }
    FM.update(form, patch);
    PATCHABLE_.forEach((k) => {
      if (patch[k] !== undefined) applyKey_(form, k, patch);
    });
    if (form.keyBooking && form.keyBooking.enabled) {
      var codeField = Rules.fieldByRole(form, "code");
      if (codeField && (!form.rules || form.rules.uniqueBy !== codeField.id)) {
        form.rules = Object.assign({}, form.rules || {}, { uniqueBy: codeField.id });
      }
    }
    if (patch.fields !== undefined || patch.steps !== undefined) {
      FormsQuestions.normalizeQuestions(form);
      TemplateFields.normalizeReservationMembers(form);
    }
    form.category = FM.category(form.category);
    return FormsRepository.saveForm(form);
  }

  /**
   * Changes a form. When the form has been saved since the copy the page
   * was showing, the change is refused instead of overwriting the newer
   * one.
   *
   * @param {string} id The id of the form.
   * @param {!Object} patch The settings to change.
   * @param {*} base The `updatedAt` of the copy the page was showing.
   * @param {?function(!Object)=} beforeApply Optional in-lock check on the fresh form.
   * @return {!Object} The saved form.
   */
  function updateForm(id, patch, base, beforeApply) {
    return Lock.withLock(() =>
      applyFormPatch_(
        TemplateFields.normalizeReservationMembers(FormsRepository.requireForm(id)),
        patch,
        base,
        beforeApply,
      ),
    );
  }

  return { configure, updateForm };
})();
