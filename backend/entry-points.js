/**
 * Every function Apps Script calls by name: the sheet menu, its print dialog,
 * the first setup, the PIN commands and the view trigger. Each one hands the
 * call to the feature that does the work.
 */

/**
 * Stores a new admin PIN.
 *
 * @param {string} pin The new PIN.
 * @return {boolean} True once it is stored.
 */
function setAdminPin(pin) {
  return RequestMemo.withScope(function () {
    return AuthService.setAdminPin(pin);
  });
}

/**
 * Forgets the wrong PIN tries, which lifts a lock.
 *
 * @return {boolean} True when the page was locked.
 */
function unlockAdmin() {
  return RequestMemo.withScope(function () {
    return AuthService.unlockAdmin();
  });
}

/**
 * First-time setup of the registry. Safe to run again.
 *
 * @return {!Object} The registry address and the id of its folder.
 */
function setup() {
  return RequestMemo.withScope(function () {
    return RegistrySetup.setup();
  });
}

/**
 * Time trigger: repaints the sheet views marked as out of date.
 */
function processDirtyViews() {
  RequestMemo.withScope(function () {
    SheetViewsScheduler.processDirtyViews();
  });
}

/**
 * Draws the Forms Platform menu when the registry sheet opens.
 */
function onOpen() {
  MenuService.onOpen();
}

/**
 * Invalidates all registry script-cache entries and bumps their write
 * revisions under the script lock so manual spreadsheet edits or row
 * deletions take effect immediately.
 */
function clearRegistryCache_() {
  try {
    RequestMemo.withScope(function () {
      Lock.withLock(function () {
        SheetCache.invalidate(Constants.CACHE.SC_FORMS, Constants.PROPS.REV_FORMS);
        SheetCache.invalidate(Constants.CACHE.SC_LISTS, Constants.PROPS.REV_LISTS);
        SheetCache.invalidate(Constants.CACHE.SC_CLIENTS, Constants.PROPS.REV_CLIENTS);
        SheetCache.bumpRevision(Constants.PROPS.REV_SLOTS);
        SheetCache.bumpRevision(Constants.PROPS.REV_STATS);
      });
    });
  } catch (e) {
    try {
      SheetCache.bumpRevision(Constants.PROPS.REV_FORMS);
      SheetCache.bumpRevision(Constants.PROPS.REV_LISTS);
      SheetCache.bumpRevision(Constants.PROPS.REV_CLIENTS);
      SheetCache.bumpRevision(Constants.PROPS.REV_SLOTS);
      SheetCache.bumpRevision(Constants.PROPS.REV_STATS);
    } catch (err) {
      /* revision stays untouched when properties fail */
    }
    try {
      SheetCache.clearAll([
        Constants.CACHE.SC_FORMS,
        Constants.CACHE.SC_LISTS,
        Constants.CACHE.SC_CLIENTS,
      ]);
    } catch (err) {
      /* revision bumps already invalidated every versioned entry */
    }
  }
}

/**
 * Clears the registry script cache when the owner edits the spreadsheet
 * directly.
 */
function onEdit() {
  clearRegistryCache_();
}

/**
 * Clears the registry script cache on structural spreadsheet changes (such as
 * deleting rows directly in Sheets) when installed as an onChange trigger.
 */
function onChange() {
  clearRegistryCache_();
}

/**
 * Menu item: first-time setup.
 *
 * @return {!Object} What setup returned.
 */
function menuSetup() {
  return RequestMemo.withScope(function () {
    return MenuService.menuSetup();
  });
}

/**
 * Menu item: asks for a new admin PIN and stores it.
 */
function menuSetPin() {
  RequestMemo.withScope(function () {
    MenuService.menuSetPin();
  });
}

/**
 * Menu item: unlocks the admin page after wrong PINs.
 */
function menuUnlockAdmin() {
  RequestMemo.withScope(function () {
    MenuService.menuUnlockAdmin();
  });
}

/**
 * Menu item: asks how many days a trusted device stays trusted.
 */
function menuSetDeviceDays() {
  RequestMemo.withScope(function () {
    MenuService.menuSetDeviceDays();
  });
}

/**
 * Menu item: forgets every trusted device.
 */
function menuForgetDevices() {
  RequestMemo.withScope(function () {
    MenuService.menuForgetDevices();
  });
}

/**
 * Menu item: opens the dialog that sets what the admin lock answers.
 */
function menuSetLockMessage() {
  RequestMemo.withScope(function () {
    MenuService.menuSetLockMessage();
  });
}

/**
 * Called by the lock message dialog: saves the text, or clears it.
 *
 * @param {string} text The message; empty means the plain one.
 * @return {boolean} True when a message of its own is set.
 */
function saveLockMessage(text) {
  return RequestMemo.withScope(function () {
    return AuthService.setLockMessage(text);
  });
}

/**
 * Menu item: asks for the website address used in emails.
 */
function menuSetSiteUrl() {
  RequestMemo.withScope(function () {
    MenuService.menuSetSiteUrl();
  });
}

/**
 * Menu item: opens the dialog that prints the bookings of a day.
 */
function menuPrintReservations() {
  RequestMemo.withScope(function () {
    MenuService.menuPrintReservations();
  });
}

/**
 * Menu item: opens the dialog that prints a team list.
 */
function menuPrintTeamList() {
  RequestMemo.withScope(function () {
    MenuService.menuPrintTeamList();
  });
}

/**
 * Called by the print dialog: prints one form.
 *
 * @param {string} kind What to print: reservations or teams.
 * @param {string} slug The link name of the form.
 * @param {string} dayId The day to print, for reservations.
 * @param {boolean} includeEmpty True to print empty slots too.
 * @return {!Object} The printed sheet and its PDF.
 */
function menuPrint(kind, slug, dayId, includeEmpty) {
  return RequestMemo.withScope(function () {
    return MenuService.menuPrint(kind, slug, dayId, includeEmpty);
  });
}

/**
 * Menu item: rebuilds the sheet views of every form.
 */
function menuRebuildViews() {
  RequestMemo.withScope(function () {
    MenuService.menuRebuildViews();
  });
}

/**
 * The forms, with their days, a print dialog can offer.
 *
 * @param {string} kind What to print: reservations or teams.
 * @return {!Array<!Object>} One entry for each form.
 */
function menuPrintOptions(kind) {
  return RequestMemo.withScope(function () {
    return PrintDialog.menuPrintOptions(kind);
  });
}
