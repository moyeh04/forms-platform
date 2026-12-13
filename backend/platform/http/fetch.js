/** Authorized HTTP fetch port wrapping UrlFetchApp and ScriptApp OAuth tokens. */

var Fetch = (function () {
  /** Only HTTPS requests to Google Docs / Google APIs may carry the OAuth token. */
  var ALLOWED_URL_ = /^https:\/\/(docs\.google\.com|www\.googleapis\.com)\/[^\s@]*$/;

  /**
   * Performs an authenticated HTTP GET request with the script's OAuth bearer
   * token and muted HTTP exceptions.
   *
   * @param {string} url The target URL.
   * @param {!Object<string, string>=} extraHeaders Optional extra HTTP headers.
   * @return {!HTTPResponse} The HTTP response.
   * @throws {Error} When `url` is not an allowed Google HTTPS endpoint.
   */
  function fetchAuthorized(url, extraHeaders) {
    var target = String(url || "");
    if (!ALLOWED_URL_.test(target)) {
      throw new Error("Disallowed fetch URL.");
    }
    var headers = {};
    Object.keys(extraHeaders || {}).forEach(function (k) {
      if (k.toLowerCase() !== "authorization") headers[k] = extraHeaders[k];
    });
    headers.Authorization = "Bearer " + ScriptApp.getOAuthToken();
    return UrlFetchApp.fetch(target, { headers: headers, muteHttpExceptions: true });
  }

  return { fetchAuthorized };
})();
