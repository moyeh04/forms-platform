/** Mail port wrapping Apps Script's MailApp service. */

var Mailer = (function () {
  /**
   * Sends an email message through MailApp.
   *
   * @param {!Object} options Message fields: `to`, `subject`, `body`.
   */
  function send(options) {
    MailApp.sendEmail(options);
  }

  return { send };
})();
