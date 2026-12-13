/**
 * The "Forms Platform" menu inside the registry spreadsheet.
 * Everything an owner needs without touching code: first-time setup,
 * the admin PIN, one-click printing, unlocking the admin page, the
 * trusted devices of the admin, and what the admin lock answers.
 */

var MenuService = (function () {
  /** Adds the menu to the spreadsheet when it opens. */
  function onOpen() {
    SheetStyle.ui()
      .createMenu("Forms Platform")
      .addItem("1. First-time setup", "menuSetup")
      .addItem("2. Set admin PIN...", "menuSetPin")
      .addItem("3. Set website address (for emails)...", "menuSetSiteUrl")
      .addSeparator()
      .addItem("Print reservations for a day...", "menuPrintReservations")
      .addItem("Print team list...", "menuPrintTeamList")
      .addItem("Print marks...", "menuPrintMarks")
      .addItem("Rebuild all views", "menuRebuildViews")
      .addSeparator()
      .addItem("Unlock the admin page", "menuUnlockAdmin")
      .addItem("Set trusted device days...", "menuSetDeviceDays")
      .addItem("Forget trusted devices", "menuForgetDevices")
      .addItem("Set lock message...", "menuSetLockMessage")
      .addToUi();
  }

  /**
   * Runs the first-time setup and says what to do next.
   *
   * @return {{registryUrl: string, folderId: ?string}} What setup made.
   */
  function menuSetup() {
    var ui = SheetStyle.ui();
    var r = RegistrySetup.setup();
    ui.alert(
      "Setup finished",
      "The registry is ready. Next, set the admin PIN from the same menu." +
        '\n\nForm files will be saved in your Drive folder "Forms Platform".',
      ui.ButtonSet.OK,
    );
    return r;
  }

  /** Asks for a new admin PIN and saves it. */
  function menuSetPin() {
    var ui = SheetStyle.ui();
    var res = ui.prompt(
      "Admin PIN",
      "Choose a PIN with at least 4 characters. You will type it on the admin page.",
      ui.ButtonSet.OK_CANCEL,
    );
    if (res.getSelectedButton() !== ui.Button.OK) return;
    try {
      AuthService.setAdminPin(res.getResponseText());
      ui.alert("Done", "The admin PIN was saved.", ui.ButtonSet.OK);
    } catch (e) {
      ui.alert("Not saved", e.message, ui.ButtonSet.OK);
    }
  }

  /** Unlocks the admin page after too many wrong PINs. */
  function menuUnlockAdmin() {
    var ui = SheetStyle.ui();
    if (AuthService.unlockAdmin())
      ui.alert(
        "Unlocked",
        "The admin page takes the PIN again. The PIN is the same.",
        ui.ButtonSet.OK,
      );
    else
      ui.alert(
        "Not locked",
        "The admin page was not locked. If the PIN is refused, " +
          'set a new one with "2. Set admin PIN...".',
        ui.ButtonSet.OK,
      );
  }

  /** Asks how many days a trusted device stays trusted, and saves it. */
  function menuSetDeviceDays() {
    var ui = SheetStyle.ui();
    var n;
    var res = ui.prompt(
      "Trusted device days",
      "A browser that signed in with the PIN is trusted for this many days: " +
        "wrong PINs typed elsewhere do not lock it. Now: " +
        AuthDevices.days() +
        " days.",
      ui.ButtonSet.OK_CANCEL,
    );
    if (res.getSelectedButton() !== ui.Button.OK) return;
    try {
      n = AuthDevices.setDays(res.getResponseText());
      ui.alert("Done", "Trusted devices now last " + n + " days.", ui.ButtonSet.OK);
    } catch (e) {
      ui.alert("Not saved", e.message, ui.ButtonSet.OK);
    }
  }

  /** Forgets every trusted device; each needs the PIN again. */
  function menuForgetDevices() {
    var ui = SheetStyle.ui();
    var n = AuthDevices.forgetAll();
    ui.alert(
      "Trusted devices forgotten",
      n +
        " device(s) forgotten. Each one is trusted again after the next " +
        "sign-in with the PIN. The PIN is the same.",
      ui.ButtonSet.OK,
    );
  }

  /** Opens the dialog that sets what the shared admin lock answers. */
  function menuSetLockMessage() {
    LockMessageDialog.show();
  }

  /** Asks for the address of the forms website and saves it. */
  function menuSetSiteUrl() {
    var ui = SheetStyle.ui();
    var res = ui.prompt(
      "Website address",
      "Paste the address of your forms website, for example " +
        "https://name.github.io/forms. Confirmation emails will link to it.",
      ui.ButtonSet.OK_CANCEL,
    );
    if (res.getSelectedButton() !== ui.Button.OK) return;
    Properties.setProp(Constants.PROPS.SITE_URL, String(res.getResponseText()).trim());
  }

  /** Opens the dialog that prints the reservations of a day. */
  function menuPrintReservations() {
    PrintDialog.showPrintDialog("reservations", "Print reservations for a day");
  }

  /** Opens the dialog that prints a team list. */
  function menuPrintTeamList() {
    PrintDialog.showPrintDialog("teams", "Print team list");
  }

  /** Opens the dialog that prints a booking marks sheet. */
  function menuPrintMarks() {
    PrintDialog.showPrintDialog("marks", "Print marks");
  }

  /**
   * Prints a form, as the print dialog asks.
   *
   * @param {string} kind `reservations`, `teams`, or `marks`.
   * @param {string} slug The slug of the form.
   * @param {string} dayId The day to print, for reservations.
   * @param {boolean} includeEmpty True to list the free slots too.
   * @return {!Object} The links of the printed sheet and PDF.
   */
  function menuPrint(kind, slug, dayId, includeEmpty) {
    var form = FormsService.requireForm(slug);
    if (kind === "marks" && !Rules.marksOn(form)) {
      ApiError.fail("wrong_type", "Marks are not enabled on this form.");
    }
    var printed =
      kind === "reservations"
        ? PrintService.printReservations(form, dayId, includeEmpty)
        : kind === "marks"
          ? PrintService.printMarks(form)
          : PrintService.printTeamList(form);
    return PrintService.printResult(form, printed);
  }

  /**
   * Repaints the registry tabs, marks every form dirty, and runs the
   * budgeted view processor (booking a continuation trigger if time runs out).
   */
  function menuRebuildViews() {
    var ui = SheetStyle.ui();
    RegistrySetup.styleRegistryTabs();
    SheetViewsScheduler.markAllDirty();
    var res = SheetViewsScheduler.processDirtyViews();
    var note = res.more
      ? res.rebuilt + " form(s) updated; the rest will finish automatically."
      : res.rebuilt + " form(s) updated. Every data tab has its header, widths and row tints.";
    ui.alert("Views rebuilt", note, ui.ButtonSet.OK);
  }

  return {
    onOpen,
    menuSetup,
    menuSetPin,
    menuSetSiteUrl,
    menuUnlockAdmin,
    menuSetDeviceDays,
    menuForgetDevices,
    menuSetLockMessage,
    menuPrintReservations,
    menuPrintTeamList,
    menuPrintMarks,
    menuRebuildViews,
    menuPrint,
  };
})();
