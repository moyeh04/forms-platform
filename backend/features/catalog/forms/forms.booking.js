/**
 * Key-booking catalog queries and settings validation: which registration
 * forms can supply edit keys to a reservation form, and cleaning the setting.
 */

var FormsBooking = (function () {
  var AE = ApiError;

  /**
   * Lists the forms a reservation may take keys from: any other form that
   * gives its students a key.
   *
   * @param {!Object} form The reservation form.
   * @return {!Array<!Object>} The eligible source forms.
   */
  function keyBookingSources_(form) {
    return FormsRepository.readForms().filter((f) => f.id !== form.id && Rules.issuesKeys(f));
  }

  /**
   * Cleans the key booking setting an admin saves.
   *
   * @param {!Object} form The form.
   * @param {?Object} next The setting as saved.
   * @return {{enabled: boolean, source: string}} The cleaned setting.
   * @throws {ApiError} `bad_key_booking` for a form that cannot use it.
   */
  function normalizeKeyBooking_(form, next) {
    var enabled = !!(next && next.enabled);
    var source =
      next && next.source !== undefined
        ? String(next.source || "")
        : String((form.keyBooking && form.keyBooking.source) || "");
    if (!enabled) return { enabled: false, source: source };
    if (form.type !== FormType.RESERVATION) {
      AE.fail("bad_key_booking", "Only a reservation form can be booked with a key.");
    }
    if (!keyBookingSources_(form).some((f) => f.id === source)) {
      AE.fail("bad_key_booking", "Choose the registration form whose keys students book with.");
    }
    return { enabled: true, source: source };
  }

  /**
   * Finds the form whose keys open a reservation.
   *
   * @param {!Object} form The form.
   * @return {?Object} The source form, or null when filled in by hand.
   */
  function keyBookingSource_(form) {
    var kb = form.keyBooking;
    if (form.type !== FormType.RESERVATION || !kb || !kb.enabled || !kb.source) return null;
    var source = FormsRepository.findForm(kb.source);
    return source && source.id !== form.id ? source : null;
  }

  return {
    keyBookingSources: keyBookingSources_,
    normalizeKeyBooking: normalizeKeyBooking_,
    keyBookingSource: keyBookingSource_,
  };
})();
