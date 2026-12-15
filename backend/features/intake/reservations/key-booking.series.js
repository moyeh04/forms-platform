/**
 * The weekly series of bookings of a registration form: the bookings so far,
 * and the title and timetable of the next one.
 */

var KeyBookingSeries = (function () {
  var [R, FM, AE] = [Rules, FormMetadata, ApiError];

  /**
   * Lists the reservations that are booked with the keys of a form, oldest
   * first.
   *
   * @param {!Object} source The registration form.
   * @return {!Array<!Object>} The reservations.
   */
  function bookingsOf_(source) {
    return FormsService.listForms()
      .filter(
        (f) =>
          f.type === FormType.RESERVATION &&
          f.keyBooking &&
          f.keyBooking.enabled &&
          f.keyBooking.source === source.id,
      )
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  /**
   * Gives the title of the next booking: "Discussion - Week 3" gives
   * "Discussion - Week 4"; a title with no number gets " 2".
   *
   * @param {*} title The title of the newest booking.
   * @return {string} The next title.
   */
  function nextTitle_(title) {
    var m = /^(.*?)(\d+)(\D*)$/.exec(String(title));
    return m ? m[1] + (parseInt(m[2], 10) + 1) + m[3] : String(title) + " 2";
  }

  /**
   * Names a day `weeks` weeks later: a day named after its date is named
   * after the new date, and a "Week 11" in a typed name advances by `weeks`.
   *
   * @param {!Object} d The day.
   * @param {string} date The new date.
   * @param {number} weeks Number of weeks shifted.
   * @return {string} The new name.
   */
  function nextDayLabel_(d, date, weeks) {
    if (d.label === R.dayLabel(d.date)) return R.dayLabel(date);
    return String(d.label).replace(
      /(week\s*)(\d+)/i,
      (_all, word, n) => word + (parseInt(n, 10) + weeks),
    );
  }

  /**
   * Gives the same timetable shifted forward to the next upcoming week.
   *
   * @param {?Object} slots The timetable.
   * @return {!Object} The new timetable, cleaned.
   */
  function nextWeekSlots_(slots) {
    var s = slots || {};
    var rawDays = s.days || [];
    var dates = rawDays
      .map((d) => d.date)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    var weeks = dates.length ? R.weeksForward(dates[0], Time.todayIso()) : 1;
    var days = rawDays.map((d) => {
      var date = R.shiftDate(d.date, weeks * R.WEEK_DAYS);
      var next = { label: nextDayLabel_(d, date, weeks), date: date, times: d.times.slice() };
      if (d.overnightTimes && d.overnightTimes.length)
        next.overnightTimes = d.overnightTimes.slice();
      if (d.capacities) next.capacities = Object.assign({}, d.capacities);
      if (d.hours) next.hours = Object.assign({}, d.hours);
      return next;
    });
    var nextSlots = { days: days, capacity: s.capacity, pattern: s.pattern, format: "24h" };
    if (s.dayCutoff !== undefined) nextSlots.dayCutoff = s.dayCutoff;
    return SlotsRules.normalizeSlots(nextSlots);
  }

  /**
   * Says whether a live list already holds a booking for a parent registration.
   *
   * @param {!Array<!Object>} live Live bookings on the reservation form.
   * @param {?Object} sourceMeta `{form, ref}` stored in `data._source`.
   * @return {boolean} True when that parent registration already has a booking.
   */
  function hasSourceBooking_(live, sourceMeta) {
    if (!sourceMeta || !sourceMeta.ref) return false;
    return live.some((r) => {
      var src = r.data && r.data._source;
      return !!(src && src.ref === sourceMeta.ref && (!src.form || src.form === sourceMeta.form));
    });
  }

  /**
   * Lists non-archived reservation forms pointing to `source`, including drafts
   * and forms whose `keyBooking.enabled` switch was later turned off.
   *
   * @param {!Object} source The parent registration form.
   * @return {!Array<!Object>} Candidate child reservation forms.
   */
  function linkedReservations_(source) {
    return FormsService.listForms().filter(
      (f) =>
        f.type === FormType.RESERVATION &&
        f.status !== FormStatus.ARCHIVED &&
        f.keyBooking &&
        f.keyBooking.source === source.id,
    );
  }

  /**
   * Says whether a child booking row belongs to the cancelled parent team.
   * Matches `_source.ref`, skips `_manual` bookings, then checks cryptographic
   * `keyHash` before falling back to leader code on unsealed legacy rows.
   *
   * @param {!Object} b The child booking row.
   * @param {!Object} ctx `{source, reg, expectedHash, codeFallback}`.
   * @return {boolean} True when `b` must be cancelled.
   */
  function matchesCancelledParent_(b, ctx) {
    var d = b.data;
    var src = d && d._source;
    if (src && src.ref) {
      return src.ref === ctx.reg.ref && (!src.form || src.form === ctx.source.id);
    }
    if (d && d._manual) return false;
    if (ctx.expectedHash) return !!b.keyHash && b.keyHash === ctx.expectedHash;
    return ctx.codeFallback && b.code === ctx.reg.code;
  }

  /**
   * Cancels live child key-bookings belonging to a cancelled registration and
   * revokes their booking keys. Returns modified child forms so the caller can
   * notify their sheet views after releasing `Lock.withLock`.
   *
   * @param {!Object} source The registration form.
   * @param {!Object} reg The cancelled registration.
   * @param {{parentKey: (string|undefined), sharedCode: (boolean|undefined)}=} opts
   *     Optional unsealed parent key and shared-code flag.
   * @return {!Array<!Object>} Child forms whose bookings were modified.
   */
  function cancelChildBookings_(source, reg, opts) {
    if (source.type === FormType.RESERVATION) return [];
    var o = opts || {};
    var parentKey = o.parentKey || "";
    var sharedCode = !!o.sharedCode;
    var affected = [];
    linkedReservations_(source).forEach((child) => {
      try {
        var ctx = {
          source: source,
          reg: reg,
          expectedHash: parentKey ? KeysService.keyHash(child, parentKey) : "",
          codeFallback:
            !!(child.keyBooking && child.keyBooking.enabled) &&
            !parentKey &&
            !sharedCode &&
            !!reg.code,
        };
        var changed = false;
        ResponsesRepository.readResponses(child).forEach((b) => {
          if (!matchesCancelledParent_(b, ctx)) return;
          b.deleted = true;
          b.keyHash = "";
          b.keySeal = "";
          ResponsesRepository.saveResponse(child, b);
          changed = true;
        });
        if (changed) affected.push(child);
      } catch (e) {
        Logger.log("Child booking cancel skipped for " + child.slug + ": " + e.message);
      }
    });
    return affected;
  }

  /**
   * Creates the next weekly booking form of a registration form: duplicates
   * the newest booking shifted one week forward, or creates the first draft.
   *
   * @param {!Object} source The parent registration form.
   * @param {*} rawTitle Optional title typed by the admin.
   * @return {{form: !Object, copied: boolean, number: number}} Created draft.
   * @throws {ApiError} `bad_key_booking` or `title_required`.
   */
  function createNext_(source, rawTitle) {
    if (!R.issuesKeys(source)) {
      AE.fail("bad_key_booking", "Only a form that gives its students a key can have bookings.");
    }
    var series = bookingsOf_(source);
    var last = series[series.length - 1];
    var title = String(rawTitle || "").trim();
    var form;
    var cat = FM.category(source.category);
    if (last) {
      form = FormsService.duplicateForm(
        last.id,
        { title: title || nextTitle_(last.title), category: cat || FM.category(last.category) },
        (copy) => {
          if (copy.slots && copy.slots.days.length) copy.slots = nextWeekSlots_(copy.slots);
          copy.keyBooking = { enabled: true, source: source.id };
          copy.opensAt = "";
          copy.closesAt = "";
        },
      );
    } else {
      if (!title) AE.fail("title_required", "Give the booking a title.");
      form = FormsService.createForm(
        Object.assign({ type: FormType.RESERVATION, title: title, category: cat }, FM.read(source)),
        (made) => (made.keyBooking = { enabled: true, source: source.id }),
      );
    }
    return { form: form, copied: !!last, number: series.length + 1 };
  }

  return {
    bookingsOf: bookingsOf_,
    nextTitle: nextTitle_,
    nextWeekSlots: nextWeekSlots_,
    hasSourceBooking: hasSourceBooking_,
    cancelChildBookings: cancelChildBookings_,
    createNext: createNext_,
  };
})();
