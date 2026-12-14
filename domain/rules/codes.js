/**
 * The rules of codes and keys: a student code is digits only, of the length
 * the field asks; a registration key has five digits, and the access key
 * of a private link six.
 */
(function (root) {
  "use strict";

  var node = typeof module === "object" && module.exports;
  var textRules = node ? require("./text.js") : root.RulesText;

  /** The digits of a student code when the field does not say. */
  var CODE_LENGTH = 7;

  /** The digits of the key a student opens a registration with. */
  var EDIT_KEY_DIGITS = 5;

  /** The digits of the access key of a private link. */
  var ACCESS_KEY_DIGITS = 6;

  /** A whole registration key. */
  var EDIT_KEY = new RegExp("^\\d{" + EDIT_KEY_DIGITS + "}$");

  /** The bylaw value with restricted sections and student code prefixes. */
  var BYLAW_2018 = "2018";

  /** A Bylaw 2018 section option such as `4C-T1` (excludes `-TH#`). */
  var BYLAW_2018_SECTION_RE = /-T\d+$/i;

  /** A 7-digit Bylaw 2018 student code (`418xxxx`, `419xxxx`, or `420xxxx`). */
  var BYLAW_2018_CODE_RE = /^4(?:18|19|20)\d{4}$/;

  /**
   * Gives the digits a student code question asks for.
   *
   * @param {?Object} field The question, with its optional `length`.
   * @return {number} The digits.
   */
  function codeLength(field) {
    var f = field || {};
    return f.length || CODE_LENGTH;
  }

  /**
   * Checks a student code, with Arabic digits read as Latin ones and the
   * spaces taken out.
   *
   * @param {*} raw The typed code.
   * @param {{length: (number|undefined)}=} opts The digits it needs.
   * @return {!Object} `{ok: true, value}` or `{ok: false, error, params}`.
   */
  function validateCode(raw, opts) {
    var o = opts || {};
    var len = codeLength(o);
    var v = textRules.latinDigits(raw).replace(/\s+/g, "");
    if (!v) return { ok: false, error: "required" };
    if (!/^\d+$/.test(v) || v.length !== len) {
      return { ok: false, error: "invalid_code", params: { length: len } };
    }
    return { ok: true, value: v };
  }

  /**
   * Gives the digits of a registration key, so the page that asks for it
   * and the backend that makes it agree.
   *
   * @return {number} The digits.
   */
  function editKeyDigits() {
    return EDIT_KEY_DIGITS;
  }

  /**
   * Says whether a text is a whole registration key.
   *
   * @param {*} key The text.
   * @return {boolean} True for five digits.
   */
  function isEditKey(key) {
    return EDIT_KEY.test(key);
  }

  /**
   * Gives the digits of the access key of a private link, so the
   * instructor page that asks for it and the backend that makes it agree.
   *
   * @return {number} The digits.
   */
  function accessKeyDigits() {
    return ACCESS_KEY_DIGITS;
  }

  /**
   * Says whether a curriculum answer is Bylaw 2018.
   *
   * @param {*} value The curriculum value.
   * @return {boolean} True when it is `"2018"`.
   */
  function isBylaw2018(value) {
    return String(value || "").trim() === BYLAW_2018;
  }

  /**
   * Says whether a section choice belongs to a Bylaw 2018 `-T#` section.
   *
   * @param {*} value The section value.
   * @return {boolean} True when it ends with `-T` and digits (not `-TH`).
   */
  function isBylaw2018Section(value) {
    return BYLAW_2018_SECTION_RE.test(String(value || "").trim());
  }

  /**
   * Says whether a 7-digit student code matches Bylaw 2018 (`418`–`420`).
   *
   * @param {*} value The student code.
   * @return {boolean} True when it starts with `418`, `419`, or `420`.
   */
  function isBylaw2018Code(value) {
    return BYLAW_2018_CODE_RE.test(textRules.latinDigits(value).replace(/\s+/g, ""));
  }

  /**
   * Keeps only Bylaw 2018 `-T#` options from a section field's options list.
   *
   * @param {?Array<*>} options Raw options (strings or `{value, label}`).
   * @return {!Array<*>} Matching `-T#` option entries.
   */
  function bylaw2018Sections(options) {
    return (options || []).filter(function (o) {
      var v = o && typeof o === "object" ? o.value : o;
      return isBylaw2018Section(v);
    });
  }

  /**
   * Finds an enabled field in a list matching a predicate.
   *
   * @param {?Array<!Object>} fields Field definitions.
   * @param {function(!Object): boolean} test Predicate on field definitions.
   * @return {?Object} The matching enabled field, or null.
   */
  function enabledIn(fields, test) {
    return (
      (fields || []).find(function (f) {
        return f.enabled !== false && test(f);
      }) || null
    );
  }

  /**
   * Records a nested member validation error when that subfield has none yet.
   *
   * @param {!Object} errors Submission errors map, mutated in place.
   * @param {string} fieldId Members field id.
   * @param {string} key Nested error key (`<i>.<subId>`).
   * @param {string} code Error code.
   */
  function setNestedError(errors, fieldId, key, code) {
    var e = errors[fieldId] || { error: "members_invalid", nested: {} };
    e.nested = e.nested || {};
    if (!e.nested[key]) e.nested[key] = { error: code };
    errors[fieldId] = e;
  }

  /**
   * Applies Bylaw 2018 checks on top-level leader fields.
   *
   * @param {?Object} form The form.
   * @param {!Object} out Cleaned answers so far.
   * @param {!Object} errors Field errors map, mutated in place.
   */
  function applyLeaderBylaw2018(form, out, errors) {
    var fields = form?.fields;
    var curr = enabledIn(fields, (f) => f.id === "curriculum");
    if (!curr || !isBylaw2018(out[curr.id])) return;
    var sec = enabledIn(fields, (f) => f.id === "section");
    if (
      sec &&
      !errors[sec.id] &&
      out[sec.id] &&
      bylaw2018Sections(sec.options).length &&
      !isBylaw2018Section(out[sec.id])
    ) {
      errors[sec.id] = { error: "bylaw_2018_section" };
    }
    var code = enabledIn(fields, (f) => f.role === "code");
    if (
      code &&
      !errors[code.id] &&
      out[code.id] &&
      codeLength(code) === CODE_LENGTH &&
      !isBylaw2018Code(out[code.id])
    ) {
      errors[code.id] = { error: "bylaw_2018_code" };
    }
  }

  /**
   * Applies Bylaw 2018 checks on each teammate entry in the enabled members field.
   *
   * @param {?Object} form The form.
   * @param {!Object} out Cleaned answers so far.
   * @param {!Object} errors Field errors map, mutated in place.
   */
  function applyMembersBylaw2018(form, out, errors) {
    var mf = enabledIn(form?.fields, (f) => f.role === "members");
    if (!mf || !Array.isArray(out[mf.id])) return;
    var currSub = enabledIn(mf.fields, (sf) => sf.id === "curriculum");
    if (!currSub) return;
    var secSub = enabledIn(mf.fields, (sf) => sf.id === "section");
    var hasT = !!(secSub && bylaw2018Sections(secSub.options).length);
    var codeSub = enabledIn(mf.fields, (sf) => sf.role === "code");
    var sevenDigit = !!(codeSub && codeLength(codeSub) === CODE_LENGTH);
    out[mf.id].forEach(function (m, i) {
      if (!m || !isBylaw2018(m[currSub.id])) return;
      if (hasT && m[secSub.id] && !isBylaw2018Section(m[secSub.id])) {
        setNestedError(errors, mf.id, i + "." + secSub.id, "bylaw_2018_section");
      }
      if (sevenDigit && m[codeSub.id] && !isBylaw2018Code(m[codeSub.id])) {
        setNestedError(errors, mf.id, i + "." + codeSub.id, "bylaw_2018_code");
      }
    });
  }

  /**
   * Applies Bylaw 2018 cross-field checks onto `errors` for both leader fields
   * and teammates when `curriculum` is `"2018"`: requires a `-T#` section (when
   * `-T#` options exist) and a `418`/`419`/`420` 7-digit student code.
   *
   * @param {?Object} form The form.
   * @param {!Object} out Cleaned answers so far.
   * @param {!Object} errors Field errors map, mutated in place.
   */
  function applyBylaw2018(form, out, errors) {
    applyLeaderBylaw2018(form, out, errors);
    applyMembersBylaw2018(form, out, errors);
  }

  var api = {
    codeLength: codeLength,
    validateCode: validateCode,
    editKeyDigits: editKeyDigits,
    isEditKey: isEditKey,
    accessKeyDigits: accessKeyDigits,
    isBylaw2018: isBylaw2018,
    isBylaw2018Section: isBylaw2018Section,
    isBylaw2018Code: isBylaw2018Code,
    bylaw2018Sections: bylaw2018Sections,
    applyBylaw2018: applyBylaw2018,
  };
  if (node) module.exports = api;
  root.RulesCodes = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
