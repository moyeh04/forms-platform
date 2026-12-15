/** Creating, reading, copying and deleting forms with their sheets. */

var FormsService = (function () {
  var [FM, AE] = [FormMetadata, ApiError];
  /** The number the second form with the same link name gets. */
  var FIRST_SUFFIX_ = 2;

  /** Injected cross-feature hooks wired from the composition root (`routes.js`). */
  var hooks_ = { onDeleted: null, slotAvailability: null, formStats: null };

  /**
   * Wires cross-feature lifecycle and read hooks from the composition root.
   *
   * @param {!Object} deps Optional `onDeleted`, `slotAvailability`, `formStats`.
   */
  function configure(deps) {
    if (!deps) return;
    if (deps.onDeleted) hooks_.onDeleted = deps.onDeleted;
    if (deps.slotAvailability) hooks_.slotAvailability = deps.slotAvailability;
    if (deps.formStats) hooks_.formStats = deps.formStats;
  }

  /**
   * Returns a required composition-root hook or throws loudly if unwired.
   *
   * @param {string} name Hook name.
   * @return {!Function} Configured callback.
   */
  function requireHook_(name) {
    if (!hooks_[name]) throw new Error("FormsService." + name + " not configured");
    return hooks_[name];
  }

  /**
   * Finds a link name no form uses, adding -2, -3 and on when it is taken.
   *
   * @param {*} wanted The name the link should have.
   * @return {string} The link name.
   */
  function uniqueSlug_(wanted) {
    var taken = Object.create(null);
    FormsRepository.readForms().forEach((f) => (taken[f.slug] = true));
    var base = Text.slugify(wanted);
    var slug = base;
    var n = FIRST_SUFFIX_;
    while (taken[slug]) slug = base + "-" + n++;
    return slug;
  }

  /**
   * Creates the form's own spreadsheet inside the platform folder.
   *
   * @param {!Object} form The form; its `sheetId` and `sheetUrl` are set.
   */
  function attachSheet_(form) {
    var cols = Constants.RESPONSE_COLS;
    var metadata = FM.sheet(form);
    var ss = SheetStyle.createSpreadsheet(form.title + (metadata ? " - " + metadata : ""));
    var first = ss.getSheets()[0];
    first.setName("Responses");
    first.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight("bold");
    first.getRange(1, 1, first.getMaxRows(), cols.length).setNumberFormat("@");
    first.setFrozenRows(1);
    SheetStyle.styleDataTab(first, cols);
    Drive.moveFileTo(ss.getId(), RegistryRepository.rootFolder());
    form.sheetId = ss.getId();
    form.sheetUrl = ss.getUrl();
  }

  /**
   * Gives a new form its sheet and its row. The sheet is made first,
   * outside the lock, because Google takes seconds to create one; the link
   * name is chosen and the row written inside it.
   *
   * @param {!Object} form The new form.
   * @param {*} wantedSlug The link name asked for, or nothing.
   * @param {?function(!Object)=} adjust Changes the form before it is
   *     saved.
   * @return {!Object} The saved form.
   */
  function addForm_(form, wantedSlug, adjust) {
    form.id = Crypto.shortId("f_");
    form.status = FormStatus.DRAFT;
    form.createdAt = Time.nowIso();
    attachSheet_(form);
    return Lock.withLock(function () {
      form.slug = uniqueSlug_(wantedSlug || form.title + " " + FM.slug(form));
      if (adjust) adjust(form);
      return FormsRepository.saveForm(form);
    });
  }

  /**
   * Creates a form from the template of its type.
   *
   * @param {!Object} o The request: `type`, `title`, the `slug` asked for
   *     and the metadata of the type.
   * @param {?function(!Object)=} adjust Changes the form before it is
   *     saved.
   * @return {!Object} The saved form.
   * @throws {ApiError} `unknown_type` or `title_required`.
   */
  function createForm(o, adjust) {
    if (Object.values(FormType).indexOf(o.type) === -1) {
      AE.fail("unknown_type", "Unknown form type.");
    }
    var title = String(o.title || "").trim();
    if (!title) AE.fail("title_required", "Give the form a title.");
    var form = TemplatesService.templateFor(o.type);
    form.type = o.type;
    form.title = title;
    form.category = FM.category(o.category);
    Object.assign(form, FM.create(form.type, o));
    form.opensAt = "";
    form.closesAt = "";
    return addForm_(form, o.slug, adjust);
  }

  /**
   * Copies a form, with a new sheet and no responses.
   *
   * @param {string} id The id of the form.
   * @param {?Object} o The request: a new `title`, `slug` and metadata.
   * @param {?function(!Object)=} adjust Changes the copy before it is
   *     saved.
   * @return {!Object} The saved copy.
   */
  function duplicateForm(id, o, adjust) {
    var src = requireForm(id);
    var copy = Json.clone(src);
    copy.title = (o && o.title) || src.title;
    copy.category = FM.category(o && o.category !== undefined ? o.category : src.category);
    var metadata = FM.duplicate(src, o || {});
    FM.legacyFields(src.type).forEach((key) => delete copy[key]);
    Object.assign(copy, metadata);
    return addForm_(copy, o && o.slug, adjust);
  }

  /**
   * Moves a form's spreadsheet to the Drive trash.
   *
   * @param {!Object} form The form.
   * @return {boolean} True when it was trashed.
   */
  function trashSheet_(form) {
    if (!form.sheetId) return false;
    try {
      Drive.trashFile(form.sheetId);
      return true;
    } catch (e) {
      Logger.log("Sheet not trashed: " + e.message);
      return false;
    }
  }

  /**
   * Takes a deleted form out of its out-of-date mark and its client links.
   *
   * @param {!Object} form The form.
   */
  function forgetForm_(form) {
    try {
      Properties.deleteProp(Constants.PROPS.DIRTY_PREFIX + form.id);
    } catch (_e) {
      /* nothing to clean */
    }
    if (form.type === FormType.RESERVATION) {
      SheetCache.invalidate(Constants.CACHE.SC_SLOTS_PREFIX + form.id, Constants.PROPS.REV_SLOTS);
    }
    requireHook_("onDeleted")(form);
  }

  /**
   * Deletes a form: its registry row goes, its spreadsheet moves to the
   * Drive trash (restorable for 30 days), and private links stop listing
   * it.
   *
   * @param {string} id The id of the form.
   * @return {{deleted: boolean, sheetTrashed: boolean, title: string}} What
   *     was done.
   */
  function deleteForm(id) {
    return Lock.withLock(function () {
      var form = FormsRepository.requireForm(id);
      FormsRepository.deleteForm(form.id);
      var trashed = trashSheet_(form);
      forgetForm_(form);
      return { deleted: true, sheetTrashed: trashed, title: form.title };
    });
  }

  /**
   * Deletes a form when the request names its link name as well.
   *
   * @param {string} id The id of the form.
   * @param {*} confirm The link name the page sent back.
   * @return {{deleted: boolean, sheetTrashed: boolean, title: string}} Result.
   * @throws {ApiError} `confirm_required` when the name does not match.
   */
  function deleteConfirmed(id, confirm) {
    var form = FormsRepository.requireForm(id);
    if (String(confirm || "") !== form.slug) {
      AE.fail("confirm_required", "Confirm by sending the form link name.");
    }
    return deleteForm(form.id);
  }

  /**
   * Normalizes a loaded form (teammate metadata and optional category).
   * @param {!Object} form The form.
   * @return {!Object} The normalized form.
   */
  function normalizeForm_(form) {
    var out = TemplateFields.normalizeReservationMembers(form);
    out.category = FM.category(out.category);
    return out;
  }

  /**
   * Lists distinct non-empty categories across all forms, sorted alphabetically.
   * @return {!Array<string>} Category names.
   */
  function categoriesOf_() {
    var seen = Object.create(null);
    FormsRepository.readForms().forEach((f) => {
      var c = FM.category(f.category);
      if (c) seen[c] = true;
    });
    return Object.keys(seen).sort((a, b) => a.localeCompare(b));
  }

  /**
   * Reads every form.
   * @return {!Array<!Object>} The forms.
   */
  function listForms() {
    return FormsRepository.readForms().map(normalizeForm_);
  }

  /**
   * Reads a form by its slug or id, for the controllers of every feature.
   * @param {*} slugOrId The slug or id of the form.
   * @return {!Object} The form.
   * @throws {ApiError} `form_not_found` when there is no such form.
   */
  function requireForm(slugOrId) {
    return normalizeForm_(FormsRepository.requireForm(slugOrId));
  }

  /**
   * Reads a form as stored now, for a check inside `Lock.withLock`.
   * @param {*} slugOrId The slug or id of the form.
   * @return {!Object} The form, shaped as `requireForm` shapes it.
   */
  function requireStoredForm(slugOrId) {
    return normalizeForm_(FormsRepository.requireStoredForm(slugOrId));
  }

  /**
   * Shows a form to the admin editor with lists, slots, key sources, and stats.
   * @param {string} id The id of the form.
   * @return {!Object} The form and what its editor needs.
   */
  function adminForm(id) {
    var form = requireForm(id);
    var out = {
      form: form,
      lists: ListsRepository.readLists(),
      listInfo: ListsRepository.readListInfo(),
      categories: categoriesOf_(),
    };
    var reservation = form.type === FormType.RESERVATION;
    if (reservation) {
      out.taken = requireHook_("slotAvailability")(form);
      out.today = Time.todayIso();
      out.clockNow = Time.clockNow();
      out.keySources = FormsBooking.keyBookingSources(form).map((s) => ({
        id: s.id,
        slug: s.slug,
        title: s.title,
        term: FM.slug(s),
      }));
    }
    return Object.assign(out, requireHook_("formStats")(form));
  }

  return {
    configure,
    createForm,
    duplicateForm,
    deleteForm,
    deleteConfirmed,
    listForms,
    requireForm,
    requireStoredForm,
    adminForm,
  };
})();
