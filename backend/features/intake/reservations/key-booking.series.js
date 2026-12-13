/**
 * The weekly series of bookings of a registration form: the bookings so far,
 * and the title and timetable of the next one.
 */

var KeyBookingSeries = (function () {
  /**
   * Lists the reservations that are booked with the keys of a form, oldest
   * first.
   *
   * @param {!Object} source The registration form.
   * @return {!Array<!Object>} The reservations.
   */
  function bookingsOf_(source) {
    return FormsRepository.readForms()
      .filter(function (f) {
        return (
          f.type === FormType.RESERVATION &&
          !!f.keyBooking?.enabled &&
          f.keyBooking.source === source.id
        );
      })
      .sort(function (a, b) {
        return String(a.createdAt).localeCompare(String(b.createdAt));
      });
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
    if (d.label === Rules.dayLabel(d.date)) return Rules.dayLabel(date);
    return String(d.label).replace(/(week\s*)(\d+)/i, function (_all, word, n) {
      return word + (parseInt(n, 10) + weeks);
    });
  }

  /**
   * Gives the same timetable shifted forward to the next upcoming week.
   *
   * @param {?Object} slots The timetable.
   * @return {!Object} The new timetable, cleaned.
   */
  function nextWeekSlots_(slots) {
    var rawDays = slots?.days || [];
    var dates = rawDays
      .map(function (d) {
        return d.date;
      })
      .filter(Boolean)
      .sort(function (a, b) {
        return a.localeCompare(b);
      });
    var weeks = dates.length ? Rules.weeksForward(dates[0], Time.todayIso()) : 1;
    var days = rawDays.map(function (d) {
      var date = Rules.shiftDate(d.date, weeks * Rules.WEEK_DAYS);
      var next = {
        label: nextDayLabel_(d, date, weeks),
        date: date,
        times: d.times.slice(),
      };
      if (d.overnightTimes?.length) next.overnightTimes = d.overnightTimes.slice();
      if (d.hours) next.hours = Object.assign({}, d.hours);
      return next;
    });
    var nextSlots = {
      days: days,
      capacity: slots?.capacity,
      pattern: slots?.pattern,
      format: "24h",
    };
    if (slots?.dayCutoff !== undefined) nextSlots.dayCutoff = slots.dayCutoff;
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
    if (!sourceMeta?.ref) return false;
    return live.some(function (r) {
      var src = r.data?._source;
      return src?.ref === sourceMeta.ref && (!src.form || src.form === sourceMeta.form);
    });
  }

  /**
   * Cancels live child key-bookings belonging to a cancelled registration and
   * revokes their booking keys so a deleted team keeps no ghost slot.
   *
   * @param {!Object} source The registration form.
   * @param {!Object} reg The cancelled registration.
   */
  function cancelChildBookings_(source, reg) {
    if (source.type === FormType.RESERVATION || !KeyBookingService.issuesKeys(source)) return;
    bookingsOf_(source).forEach(function (child) {
      var changed = false;
      ResponsesRepository.readResponses(child).forEach(function (b) {
        var src = b.data?._source;
        var match = src?.ref
          ? src.ref === reg.ref && (!src.form || src.form === source.id)
          : !!reg.code && b.code === reg.code;
        if (!match) return;
        b.deleted = true;
        b.keyHash = "";
        b.keySeal = "";
        ResponsesRepository.saveResponse(child, b);
        changed = true;
      });
      if (changed) ResponsesNotify.afterChange(child);
    });
  }

  return {
    bookingsOf: bookingsOf_,
    nextTitle: nextTitle_,
    nextWeekSlots: nextWeekSlots_,
    hasSourceBooking: hasSourceBooking_,
    cancelChildBookings: cancelChildBookings_,
  };
})();
