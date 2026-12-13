/**
 * The rules that read a form and its responses: a field by its role, the
 * people on a submission, how many people a form holds, and whether it is
 * open.
 */
(function (root) {
  "use strict";

  var node = typeof module === "object" && module.exports;
  var enums = node ? require("../enums.js") : root;

  var FormStatus = enums.FormStatus;
  var FormType = enums.FormType;

  /**
   * The rules that limit a form to some values: `rules.majors` for the Majors
   * list, and `rules.sections` for whichever list of sections the section
   * question reads.
   */
  var LIMITED_LISTS = Object.freeze(["majors", "sections"]);

  /** ASCII space boundary; character codes below this are control characters. */
  var CONTROL_CHAR_END = 32;

  /** ASCII DEL character code. */
  var DEL_CHAR_CODE = 127;

  /**
   * Returns a trimmed HTTP(S) URL with no whitespace or control characters,
   * or "" when invalid.
   *
   * @param {*} raw The raw URL value.
   * @return {string} Safe HTTP(S) URL or empty string.
   */
  function safeHttpUrl(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!/^https?:\/\//i.test(s) || /\s/.test(s)) return "";
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < CONTROL_CHAR_END || c === DEL_CHAR_CODE) return "";
    }
    return s;
  }

  /**
   * Finds the field of a form that has a role.
   *
   * @param {?Object} form The form.
   * @param {string} role The role, such as 'name' or 'members'.
   * @return {?Object} The first field with that role, or null.
   */
  function fieldByRole(form, role) {
    var f = form || {};
    var fields = f.fields || [];
    return (
      fields.find(function (field) {
        return field.role === role;
      }) || null
    );
  }

  /**
   * Reads the answer to the field that has a role.
   *
   * @param {?Object} form The form.
   * @param {?Object} data The answers, by field id.
   * @param {string} role The role.
   * @return {*} The answer, or undefined when there is no such field.
   */
  function valueByRole(form, data, role) {
    var f = fieldByRole(form, role);
    return f && data ? data[f.id] : undefined;
  }

  /**
   * Gives the Drive link of a submission: the answer to the link question,
   * or to the first answered Drive link question when none has that role.
   *
   * @param {?Object} form The form.
   * @param {?Object} data The answers.
   * @return {string} The link, or "" when there is none.
   */
  function driveLinkOf(form, data) {
    var byRole = valueByRole(form, data, "link");
    if (byRole) return safeHttpUrl(byRole);
    var f = (form?.fields || []).find(function (fd) {
      return fd.type === "drive_link" && !!data?.[fd.id];
    });
    return f ? safeHttpUrl(data[f.id]) : "";
  }

  /**
   * Reads the members a submission lists, when the form takes members.
   *
   * @param {?Object} form The form.
   * @param {?Object} data The answers.
   * @return {!Array<!Object>} The members as typed.
   */
  function memberList(form, data) {
    var mf = fieldByRole(form, "members");
    if (!mf || mf.enabled === false || !data) return [];
    return Array.isArray(data[mf.id]) ? data[mf.id] : [];
  }

  /**
   * Lists everyone on a submission: the leader, or the single person,
   * first, then the members.
   *
   * @param {?Object} form The form.
   * @param {?Object} data The answers.
   * @return {!Array<{name: string, code: string, phone: string, email: string,
   *     level: string, section: string, leader: boolean}>} The people.
   */
  function membersOf(form, data) {
    var out = [];
    var answers = data || {};
    var name = valueByRole(form, data, "name");
    if (name) {
      out.push({
        name: name,
        code: valueByRole(form, data, "code") || "",
        phone: valueByRole(form, data, "phone") || "",
        email: valueByRole(form, data, "email") || "",
        level: answers.level || "",
        section: answers.section || "",
        leader: true,
      });
    }
    memberList(form, data).forEach(function (m) {
      out.push({
        name: m.name || "",
        code: m.code || "",
        phone: m.phone || "",
        email: m.email || "",
        level: m.level || "",
        section: m.section || "",
        leader: false,
      });
    });
    return out;
  }

  /**
   * Lists everyone on a submission except the leader.
   *
   * @param {?Object} form The form.
   * @param {?Object} data The answers.
   * @return {!Array<{name: string, code: string, phone: string, email: string,
   *     level: string, section: string, leader: boolean}>} The teammates.
   */
  function teammatesOf(form, data) {
    return membersOf(form, data).filter(function (m) {
      return !m.leader;
    });
  }

  /**
   * Counts the different people the responses of a form hold: leaders and
   * members, a student code counted once however many responses name it.
   * A person without a code counts each time.
   *
   * @param {?Object} form The form.
   * @param {?Array<!Object>} rows The responses, each with its `data`.
   * @return {number} How many people.
   */
  function countPeople(form, rows) {
    var seen = {};
    var n = 0;
    (rows || []).forEach(function (r) {
      var list = Array.isArray(r.teamMembers) ? r.teamMembers : membersOf(form, r.data);
      list.forEach(function (m) {
        var code = String(m.code || "").trim();
        if (code && seen[code]) return;
        if (code) seen[code] = true;
        n++;
      });
    });
    return n;
  }

  /**
   * Gives the state of a form that its status alone decides.
   *
   * @param {*} status The status of the form.
   * @return {string} 'draft', 'archived' or 'closed', or '' when the dates
   *     decide.
   */
  function statusState(status) {
    if (status === FormStatus.DRAFT) return "draft";
    if (status === FormStatus.ARCHIVED) return "archived";
    if (status === FormStatus.CLOSED) return "closed";
    return "";
  }

  /**
   * Gives the state of a form from the dates it opens and closes.
   *
   * @param {!Object} form The form.
   * @param {number} now The time to judge at.
   * @return {string} 'not_yet', 'closed' or 'open'.
   */
  function dateState(form, now) {
    var o = form.opensAt ? Date.parse(form.opensAt) : NaN;
    var c = form.closesAt ? Date.parse(form.closesAt) : NaN;
    if (!Number.isNaN(o) && now < o) return "not_yet";
    if (!Number.isNaN(c) && now > c) return "closed";
    return "open";
  }

  /**
   * Says whether a form takes submissions now, from its status and dates.
   *
   * @param {?Object} form The form.
   * @param {?number=} nowMs The time to judge at; now when missing.
   * @return {string} 'open', 'not_yet', 'closed', 'draft' or 'archived'.
   */
  function formState(form, nowMs) {
    if (!form) return "closed";
    var now = nowMs == null ? Date.now() : nowMs;
    return statusState(form.status) || dateState(form, now);
  }

  /**
   * Says whether a form gathers teams.
   *
   * @param {?Object} form The form.
   * @return {boolean} True for team registrations and task submissions.
   */
  function isTeamForm(form) {
    var type = form && form.type;
    return type === FormType.TEAM_REGISTRATION || type === FormType.TASK_SUBMISSION;
  }

  /**
   * Says whether the keys of a form can book: it issues keys and asks for a
   * code.
   *
   * @param {?Object} form The form.
   * @return {boolean} True when its keys can book.
   */
  function issuesKeys(form) {
    return !!(
      form &&
      form.type !== FormType.RESERVATION &&
      form.editKey &&
      form.editKey.enabled &&
      fieldByRole(form, "code")
    );
  }

  /**
   * Gives what a key may change on a form. A task form stops accepting edits
   * once closed; a booking that may be cancelled may also move its slot; a
   * booking made with a source form's key holds that team's answers so only
   * its slot ever changes.
   *
   * @param {?Object} form The form.
   * @param {boolean=} hasKeySource True when booked with a source form's key.
   * @return {string} `all`, `slot`, or an empty string for nothing.
   */
  function editScope(form, hasKeySource) {
    if (!form) return "";
    if (form.type === FormType.TASK_SUBMISSION && formState(form) !== "open") return "";
    var editKey = form.editKey || {};
    var edit = !!editKey.allowEdit;
    if (form.type !== FormType.RESERVATION) return edit ? "all" : "";
    if (edit && !hasKeySource) return "all";
    return edit || editKey.allowDelete ? "slot" : "";
  }

  var api = {
    LIMITED_LISTS: LIMITED_LISTS,
    safeHttpUrl: safeHttpUrl,
    fieldByRole: fieldByRole,
    valueByRole: valueByRole,
    driveLinkOf: driveLinkOf,
    membersOf: membersOf,
    teammatesOf: teammatesOf,
    countPeople: countPeople,
    formState: formState,
    isTeamForm: isTeamForm,
    issuesKeys: issuesKeys,
    editScope: editScope,
  };
  if (node) module.exports = api;
  root.RulesForm = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
