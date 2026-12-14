/**
 * Admin Responses print document adapter and Unified Print & Export Studio
 * wiring. Maps reservation, team, and WhatsApp responses for shared A4 print
 * and client-side Excel exports.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;
  var Rules = window.Rules;

  /** Team list selectable print columns. */
  var TEAM_COLS = [
    ["team", "Team"],
    ["name", "Name"],
    ["section", "Section"],
    ["code", "Code"],
    ["phone", "Phone"],
    ["email", "Email"],
    ["level", "Level"],
    ["title", "Project"],
    ["link", "Link"],
  ];

  /** Unbooked parent teams selectable print columns. */
  var UNBOOKED_COLS = [
    ["team", "Team"],
    ["name", "Name"],
    ["code", "Code"],
    ["section", "Section"],
    ["phone", "Phone"],
    ["email", "Email"],
    ["title", "Project"],
    ["link", "Link"],
  ];

  /**
   * Builds `{id, label}` column descriptors from `[id, label]` pairs.
   * @param {!Array<!Array<string>>} pairs Column `[id, label]` pairs.
   * @return {!Array<{id: string, label: string}>} Column objects.
   */
  function colList(pairs) {
    return pairs.map((x) => ({ id: x[0], label: x[1] }));
  }

  /**
   * Maps one admin reservation submission into a print-sheet booking record.
   * @param {!Object} g Day group metadata (`id`, `label`, `date`, `overnightTimes`).
   * @param {!Object} s Admin submission record.
   * @return {!Object} Normalized booking item.
   */
  function bookingItem(g, s) {
    var team = s.teamMembers || [];
    var lead = team.find((m) => m.leader) || team[0] || {};
    var data = s.data || {};
    var mates = data.members?.length ? data.members : team.filter((m) => !m.leader);
    return Object.assign({}, s, {
      dayId: g.id,
      dayLabel: g.label,
      date: g.date,
      overnightTimes: g.overnightTimes,
      time: data.slot?.time || "",
      section: data.section || lead.section || "",
      level: data.level || lead.level || "",
      email: s.email || data.email || lead.email || "",
      titleLink: s.link || "",
      members: mates
        .map((m) => m.name)
        .filter(Boolean)
        .join(", "),
      status: A.SUB_LABEL[s.status] || s.status,
      mark: s.marks || null,
    });
  }

  /**
   * Maps admin reservation rows into shared print-sheet booking records.
   * @param {!Object} form Reservation form.
   * @param {!Array<!Object>} rows Filtered bookings.
   * @return {!Object} Columns and flattened booking rows.
   */
  function reservationPrintData(form, rows) {
    var mf = Rules.fieldByRole(form, "members");
    var pairs = [
      ["time", "Time"],
      ["name", "Team leader"],
      ["code", "Code"],
      ["section", "Section"],
      ["phone", "Phone"],
      ["email", "Email"],
      ["level", "Level"],
      ["title", "Project"],
    ];
    if (mf && mf.enabled !== false) pairs.push(["members", "Teammates"]);
    pairs.push(["status", "Status"]);
    if (Rules.marksOn(form)) pairs.push(["mark", "Mark"]);
    var items = [];
    R.dayGroups(form, rows).forEach((g) => {
      g.rows.forEach((s) => items.push(bookingItem(g, s)));
    });
    return { columns: colList(pairs), items };
  }

  /**
   * Maps admin WhatsApp registrations into shared print-sheet inputs.
   * @param {!Object} form Registration form.
   * @param {!Array<!Object>} rows Filtered submissions.
   * @return {!Object} Columns, mapped rows, and review steps.
   */
  function registrationPrintData(form, rows) {
    var steps = form.review?.steps || [];
    var pairs = [
      ["name", "Name"],
      ["code", "Code"],
      ["phone", "Phone"],
      ["group", "Group"],
      ["section", "Section"],
      ["link", "Timetable"],
    ];
    if (steps.length) pairs.push(["review", "Review"]);
    pairs.push(["status", "Status"]);
    var items = R.byGroup(rows).map((s) =>
      Object.assign({}, s, {
        group: s.data.group || "",
        section: s.data.section || "",
        status: A.SUB_LABEL[s.status] || s.status,
      }),
    );
    return { columns: colList(pairs), items, steps };
  }

  /**
   * Says whether the mounted Responses page is showing the Not booked tab.
   * @param {!Object} p Responses page state.
   * @return {boolean} True when viewing unbooked parent teams.
   */
  function isUnbookedTab(p) {
    return !!(p?.parentForm && p.state?.bookingTab === "unbooked");
  }

  /**
   * Maps filtered unbooked parent teams into a shared `kind: "team"` document.
   * @param {!Object} p Responses page state.
   * @return {!Object} Unbooked print document.
   */
  function unbookedPrintDoc(p) {
    var shown = R.filterUnbooked(p.unbooked || [], p.state.q);
    var items = shown.map((t) => {
      var list = (t.members || []).length
        ? t.members.map((m) => ({
            name: m.name || "",
            code: m.code || "",
            section: m.section || t.section || "",
            phone: m.phone || (m.leader ? t.phone : "") || "",
            email: m.leader ? t.email || "" : "",
            leader: !!m.leader,
          }))
        : [
            {
              name: t.name || "",
              code: t.code || "",
              section: t.section || "",
              phone: t.phone || "",
              email: t.email || "",
              leader: true,
            },
          ];
      return {
        number: t.number || 0,
        ref: t.ref || "",
        title: t.title || "",
        link: t.link || "",
        members: list,
      };
    });
    var doc = {
      form: p.form,
      kind: "team",
      viewText: "Not booked",
      query: p.state.q.trim(),
      columns: colList(UNBOOKED_COLS),
      items,
    };
    return App.printSheet ? App.printSheet.applyPrefs(doc, "admin_unbooked") : doc;
  }

  /**
   * Builds a shared print-sheet document from the mounted Responses page `p`.
   * @param {!Object} p Responses page state.
   * @return {?Object} Print document, or null when Responses is unmounted.
   */
  function buildAdminDoc(p) {
    if (!p?.content?.isConnected) return null;
    if (isUnbookedTab(p)) return unbookedPrintDoc(p);
    var form = p.form;
    var rows = p.filtered();
    var viewText = p.state.status === "all" ? "" : A.SUB_LABEL[p.state.status] || p.state.status;
    var base = { form, viewText, query: p.state.q.trim() };
    var doc;
    if (form.type === FormType.RESERVATION) {
      doc = Object.assign(
        base,
        {
          kind: "reservation",
          viewText: viewText || "All days",
          showMarks: Rules.marksOn(form) && App.marks.shown(),
          includeOverview: false,
        },
        reservationPrintData(form, rows),
      );
    } else if (form.type === FormType.WHATSAPP_REGISTRATION) {
      doc = Object.assign(base, { kind: "registration" }, registrationPrintData(form, rows));
    } else {
      var items = rows
        .slice()
        .sort((a, b) => a.number - b.number)
        .map((s) => Object.assign({}, s, { members: Rules.membersOf(form, s.data) }));
      var milestones = Rules.progressOn(form) ? Rules.milestonesOf(form) : null;
      doc = Object.assign(base, { kind: "team", columns: colList(TEAM_COLS), items, milestones });
    }
    return App.printSheet ? App.printSheet.applyPrefs(doc, "admin") : doc;
  }
  R.buildPrintDoc = buildAdminDoc;

  /**
   * Downloads CSV for the currently active Responses tab (booked or unbooked).
   * @param {!Object} p Responses page state.
   */
  R.downloadCurrentCsv = function (p) {
    if (isUnbookedTab(p)) {
      R.downloadUnbookedCsv(p.form, R.filterUnbooked(p.unbooked || [], p.state.q));
      return;
    }
    R.downloadCsv(p.form, p.filtered());
  };

  /**
   * Builds Admin Google Sheet export callbacks for the Unified Print Studio.
   * @param {!Object} form Active form.
   * @return {?Object} Sheets descriptor, or null when form has no sheet tabs.
   */
  function adminSheetsFor(form) {
    var days = form.slots?.days || [];
    var isTeam = form.type === FormType.TEAM_REGISTRATION || form.type === FormType.TASK_SUBMISSION;
    var sheets = {};
    if (form.type === FormType.RESERVATION && days.length) {
      Object.assign(sheets, {
        days,
        allBookings: (columns, beforeShow) =>
          R.runPrintAction(
            "admin.print.reservations",
            form,
            { dayId: "all", includeEmpty: false, columns },
            beforeShow,
          ),
        daySheet: (o, beforeShow) =>
          R.runPrintAction("admin.print.reservations", form, o, beforeShow),
      });
    }
    if (Rules.marksOn(form)) {
      Object.assign(sheets, {
        marks: (columns, beforeShow) =>
          R.runPrintAction("admin.print.marks", form, { columns }, beforeShow),
      });
    }
    if (isTeam) {
      Object.assign(sheets, {
        teamList: (columns, beforeShow) =>
          R.runPrintAction("admin.print.teamList", form, { columns }, beforeShow),
      });
    }
    return Object.keys(sheets).length ? sheets : null;
  }

  /**
   * Opens the Unified Print & Export Studio dialog for the Responses page.
   * @param {!Object} p Responses page state.
   */
  R.openPrintStudio = function (p) {
    var unbooked = isUnbookedTab(p);
    App.printSheet?.openDialog({
      role: unbooked ? "admin_unbooked" : "admin",
      getDoc: () => buildAdminDoc(p),
      onCsv: () => R.downloadCurrentCsv(p),
      adminSheets: unbooked ? null : adminSheetsFor(p.form),
      busy: A.busy,
    });
  };

  /**
   * Registers the mounted Responses page with the shared A4 print engine.
   * @param {!Object} p Responses page state.
   */
  R.bindPrint = function (p) {
    if (App.printSheet) App.printSheet.register(buildAdminDoc.bind(null, p));
    if (Rules.marksOn(p.form) && App.loadChunk) App.loadChunk("marks").catch(() => {});
  };
})(window.App);
