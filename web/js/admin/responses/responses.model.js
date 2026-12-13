/**
 * The rules of the Responses page that draw nothing: what a search looks
 * through, which teams are under the minimum size, how bookings group by
 * day, the order of WhatsApp registrations and the rows of the CSV file.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var Rules = window.Rules;
  var R = {};
  A.responses = R;

  /** Pre-indexed normalized search text per submission object. */
  var searchIndex = new WeakMap();

  /** The columns of the CSV file before the questions the admin added. */
  var CSV_HEAD = [
    "Reference",
    "Sent",
    "Status",
    "Name",
    "Code",
    "Phone",
    "Email",
    "Title",
    "Link",
    "Slot",
    "Members",
  ];

  /**
   * Names a booked slot by its day and time.
   *
   * @param {!Object} form The form.
   * @param {?Object} slot The slot, { day, time }.
   * @return {string} The text, or '' for none.
   */
  R.slotText = function (form, slot) {
    if (!slot) return "";
    var day = (form.slots?.days || []).find(function (d) {
      return d.id === slot.day;
    });
    var timeText = Rules.formatSlotLabel(day || null, slot.time);
    return (day ? day.label : slot.day) + " - " + timeText;
  };

  /**
   * Gives the normalized text a search looks through: reference, contact
   * details, title and every member.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @return {string} Normalized search text.
   */
  function haystack(form, s) {
    var people = Array.isArray(s.teamMembers) ? s.teamMembers : Rules.membersOf(form, s.data);
    var members = people
      .map(function (m) {
        return m.name + " " + m.code + " " + m.phone;
      })
      .join(" ");
    return Rules.normalizeSearch(
      [s.ref, s.parentRef, s.email, s.name, s.code, s.phone, s.title, members].join(" "),
    );
  }

  /**
   * Pre-indexes normalized search text for every submission once on load.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} all Every submission.
   */
  R.indexAll = function (form, all) {
    for (var i = 0; i < all.length; i++) {
      searchIndex.set(all[i], haystack(form, all[i]));
    }
  };

  /**
   * Keeps the submissions that match the search and the status filter using
   * the pre-indexed search text.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} all Every submission.
   * @param {{q: string, status: string}} state The filters.
   * @return {!Array<!Object>} The submissions shown.
   */
  R.filtered = function (form, all, state) {
    var q = Rules.normalizeSearch(state.q.trim());
    return all.filter(function (s) {
      if (state.status !== "all" && s.status !== state.status) return false;
      if (!q) return true;
      var hay = searchIndex.has(s) ? searchIndex.get(s) : haystack(form, s);
      if (!searchIndex.has(s)) searchIndex.set(s, hay);
      return hay.indexOf(q) !== -1;
    });
  };

  /**
   * Whether the form has the WhatsApp matching tab.
   *
   * @param {!Object} form The form.
   * @return {boolean} True when matching is on.
   */
  R.hasMatching = function (form) {
    return !!(
      form.type === FormType.WHATSAPP_REGISTRATION &&
      form.matching &&
      form.matching.enabled
    );
  };

  /**
   * Keeps the teams with fewer members than the minimum team size.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} all Every submission.
   * @param {?Object} sizeField The team size question, or null.
   * @return {!Array<!Object>} The teams under the minimum.
   */
  R.underMin = function (form, all, sizeField) {
    if (!sizeField) return [];
    var min = Rules.teamSizeRange(form).min;
    return all.filter(function (s) {
      return parseInt(s.data[sizeField.id], 10) < min && !s.sizeAccepted;
    });
  };

  /**
   * Groups bookings by the day of their slot, in the order of the
   * timetable. A slot whose day was removed gets a group of its own.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The bookings.
   * @return {!Array<!Object>} The days that hold bookings, each with rows.
   */
  R.dayGroups = function (form, rows) {
    var byId = Object.create(null);
    var groups = (form.slots?.days || []).map(function (d) {
      var g = {
        id: d.id,
        label: d.label,
        date: d.date,
        times: d.times,
        overnightTimes: d.overnightTimes,
        rows: [],
      };
      byId[d.id] = g;
      return g;
    });
    rows.forEach(function (s) {
      var id = s.data.slot ? s.data.slot.day : "";
      var g = byId[id];
      if (!g) {
        g = {
          id: id,
          label: "Slot no longer on the timetable",
          date: "",
          times: [],
          overnightTimes: [],
          rows: [],
        };
        byId[id] = g;
        groups.push(g);
      }
      g.rows.push(s);
    });
    return groups.filter(function (g) {
      g.rows.sort(function (a, b) {
        var ia = g.times.indexOf(a.data?.slot?.time || "");
        var ib = g.times.indexOf(b.data?.slot?.time || "");
        return (ia < 0 ? Infinity : ia) - (ib < 0 ? Infinity : ib);
      });
      return g.rows.length;
    });
  };

  /**
   * Orders WhatsApp registrations by group, then by section number.
   *
   * @param {!Array<!Object>} rows The registrations.
   * @return {!Array<!Object>} A sorted copy.
   */
  R.byGroup = function (rows) {
    return Rules.byGroup(rows);
  };

  /**
   * Names the teammates of a booking for the CSV file, or '' when the
   * form does not ask for them.
   *
   * @param {!Object} form The form.
   * @param {!Object} s The submission.
   * @return {string} The members.
   */
  function membersCell(form, s) {
    if (form.type !== FormType.RESERVATION) return s.members;
    var mf = Rules.fieldByRole(form, "members");
    if (!mf || mf.enabled === false) return "";
    var list = s.data.members?.length
      ? s.data.members
      : (s.teamMembers || []).filter(function (m) {
          return !m.leader;
        });
    return list
      .map(function (member) {
        return member.name + " (" + member.code + ")";
      })
      .join("; ");
  }

  /**
   * Formats per-criterion and total mark CSV cells for one booking row.
   *
   * @param {?Object} view Booking marks view on the submission.
   * @param {!Array<!Object>} criteria Active mark criteria.
   * @return {!Array<string>} Criterion values followed by total summary.
   */
  function markCsvValues(view, criteria) {
    var members = view?.members || [];
    var cols = criteria.map(function (c) {
      if (c.scope === MarkScope.TEAM) {
        var tv = view?.team?.[c.id];
        return tv === null || tv === undefined ? "" : String(tv);
      }
      return members
        .filter((m) => m.values?.[c.id] != null)
        .map((m) => (m.name || m.code || "Member") + ": " + m.values[c.id])
        .join("; ");
    });
    var graded = members.filter((m) => m.total !== null && m.total !== undefined);
    var uniform =
      members.length > 0 &&
      graded.length === members.length &&
      members.every((m) => m.total === members[0].total);
    var total = uniform
      ? String(members[0].total)
      : graded.map((m) => (m.name || m.code || "Member") + ": " + m.total).join("; ");
    cols.push(total);
    return cols;
  }

  /**
   * Gives the rows of the CSV file. Custom questions and active booking mark
   * criteria come after the fixed columns, one column each.
   *
   * @param {!Object} form The form.
   * @param {!Array<!Object>} rows The submissions.
   * @return {!Array<!Array<*>>} The head, then a line for each submission.
   */
  R.csvLines = function (form, rows) {
    var added = (form.fields || []).filter((fd) => fd.custom);
    var criteria = Rules.marksOn(form) ? Rules.marksConfig(form).criteria : [];
    var grandMax = criteria.length
      ? Rules.roundMark(criteria.reduce((sum, c) => sum + c.max, 0))
      : 0;
    var markHead = criteria.length
      ? criteria.map((c) => "Mark: " + c.name + " / " + c.max).concat(["Mark total / " + grandMax])
      : [];
    var head = CSV_HEAD.concat(
      added.map((fd) => fd.label.en),
      markHead,
    );
    return [head].concat(
      rows.map(function (s) {
        var base = [
          s.ref,
          s.created,
          s.status,
          s.name,
          s.code,
          s.phone,
          s.email,
          s.title,
          s.link,
          R.slotText(form, s.data.slot),
          membersCell(form, s),
        ].concat(added.map((fd) => (s.data[fd.id] == null ? "" : String(s.data[fd.id]))));
        return criteria.length ? base.concat(markCsvValues(s.marks, criteria)) : base;
      }),
    );
  };
  /**
   * Serializes an `admin.submissions` payload for SWR diffing, ignoring raw
   * `mark` cell strings already represented by `marks`.
   *
   * @param {!Object} res The `admin.submissions` response.
   * @return {string} Stable comparison snapshot.
   */
  R.responseSnap = function (res) {
    return JSON.stringify(res, function (k, v) {
      return k === "mark" && this && "marks" in this ? undefined : v;
    });
  };
})(window.App);
