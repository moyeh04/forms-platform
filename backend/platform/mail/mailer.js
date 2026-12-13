/** Mail port wrapping Apps Script's MailApp service. */

var Mailer = (function () {
  /**
   * Sends an email message through MailApp.
   *
   * @param {!Object} options Message fields: `to`, `subject`, `body`.
   */
  function send(options) {
    var clean = Object.assign({}, options);
    if (clean.subject !== undefined) {
      clean.subject = String(clean.subject).replace(/[\r\n]+/g, " ");
    }
    MailApp.sendEmail(clean);
  }

  return { send };
})();
