/**
 * Print-ready tabs and their PDF export. The tabs are rebuilt on demand, so
 * they always show the latest data; `PrintReservations` and `PrintTeamList`
 * build them.
 */

var PrintService = (function () {
  /** The status of a PDF export that worked. */
  var HTTP_OK_ = 200;

  /** The Drive folder the PDFs go to. */
  var EXPORTS_FOLDER_ = "Exports";

  /** The PDF layout of a print tab, as export URL parameters. */
  var PDF_OPTIONS_ = [
    "size=A4",
    "fitw=true",
    "gridlines=false",
    "printtitle=false",
    "sheetnames=false",
    "pagenumbers=true",
    "attachment=false",
  ];

  /**
   * Makes the link to the start of a spreadsheet's file.
   *
   * @param {!Object} form The form whose spreadsheet it is.
   * @return {string} The link, without a page.
   */
  function sheetBase_(form) {
    return "https://docs.google.com/spreadsheets/d/" + encodeURIComponent(form.sheetId);
  }

  /**
   * Finds the Drive folder of the PDFs, making it when it is missing.
   *
   * @return {!DriveApp.Folder} The folder.
   */
  function exportsFolder_() {
    var root = RegistryRepository.rootFolder();
    var it = root.getFoldersByName(EXPORTS_FOLDER_);
    return it.hasNext() ? it.next() : root.createFolder(EXPORTS_FOLDER_);
  }

  /**
   * Makes the PDF export link of a print tab.
   *
   * @param {!Object} form The form.
   * @param {{gid: number, landscape: boolean}} printed The tab.
   * @return {string} The link.
   */
  function pdfLink_(form, printed) {
    var params = [
      "format=pdf",
      "gid=" + printed.gid,
      PDF_OPTIONS_[0],
      "portrait=" + (printed.landscape ? "false" : "true"),
    ].concat(PDF_OPTIONS_.slice(1));
    return sheetBase_(form) + "/export?" + params.join("&");
  }

  /**
   * Lists existing files with the exact name in a folder.
   *
   * @param {!DriveApp.Folder} folder The folder to inspect.
   * @param {string} name The exact file name.
   * @return {!Array<!DriveApp.File>} Matching files.
   */
  function existingFiles_(folder, name) {
    var out = [];
    var it = folder.getFilesByName(name);
    while (it.hasNext()) out.push(it.next());
    return out;
  }

  /**
   * Saves a print tab as a form-scoped PDF in Drive, flushing pending sheet
   * writes first and trashing superseded PDFs of the same form only after the
   * replacement file is created.
   *
   * @param {!Object} form The form.
   * @param {{sheetName: string, gid: number, landscape: boolean}} printed
   *     The tab.
   * @return {?string} The link of the PDF, or null when Google refuses.
   */
  function exportPdf_(form, printed) {
    var resp;
    var name;
    var folder;
    var prior;
    var created;
    try {
      SheetStyle.flush();
      resp = Fetch.fetchAuthorized(pdfLink_(form, printed));
      if (resp.getResponseCode() !== HTTP_OK_) return null;
      name = form.slug + " - " + printed.sheetName.replace(/^Print - /, "") + ".pdf";
      folder = exportsFolder_();
      prior = existingFiles_(folder, name);
      created = folder.createFile(resp.getBlob().setName(name));
      prior.forEach(function (f) {
        f.setTrashed(true);
      });
      return created.getUrl();
    } catch (e) {
      Logger.log("PDF export failed: " + e.message);
      return null;
    }
  }

  /**
   * Describes a printed tab with its links, exporting it as a PDF and
   * providing a direct styled Excel (`.xlsx`) export URL.
   *
   * @param {!Object} form The form.
   * @param {{sheetName: string, gid: number, count: number,
   *     landscape: boolean}} printed The tab.
   * @return {{count: number, sheetName: string, sheetUrl: string,
   *     pdfUrl: ?string, xlsxUrl: string}} The result.
   */
  function printResult_(form, printed) {
    var base = sheetBase_(form);
    return {
      count: printed.count,
      sheetName: printed.sheetName,
      sheetUrl: base + "/edit#gid=" + printed.gid,
      pdfUrl: exportPdf_(form, printed),
      xlsxUrl: base + "/export?format=xlsx&gid=" + printed.gid,
    };
  }

  /**
   * Rebuilds the print tab of one day or all days of reservations.
   *
   * @param {!Object} form The form.
   * @param {string} dayId The id of the day, or `"all"`.
   * @param {boolean} includeEmpty Whether free times get an empty row.
   * @param {?Array<string>=} columns Optional selected column ids.
   * @return {!Object} The tab, for `printResult`.
   */
  function printReservations_(form, dayId, includeEmpty, columns) {
    return PrintReservations.printDay(form, dayId, includeEmpty, columns);
  }

  /**
   * Rebuilds the print tab of the team list.
   *
   * @param {!Object} form The form.
   * @param {?Array<string>=} columns Optional selected column ids.
   * @return {!Object} The tab, for `printResult`.
   */
  function printTeamList_(form, columns) {
    return PrintTeamList.printList(form, columns);
  }

  /**
   * Rebuilds the print tab of the marks of every booking.
   *
   * @param {!Object} form The form.
   * @param {?Array<string>=} columns Optional selected column ids.
   * @return {!Object} The tab, for `printResult`.
   */
  function printMarks_(form, columns) {
    return PrintMarks.printMarks(form, columns);
  }

  return {
    exportsFolder: exportsFolder_,
    printMarks: printMarks_,
    printReservations: printReservations_,
    printTeamList: printTeamList_,
    printResult: printResult_,
  };
})();
