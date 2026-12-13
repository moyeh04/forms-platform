/** Authorized HTTP fetch port wrapping UrlFetchApp and ScriptApp OAuth tokens. */

var Fetch = (function () {
  /**
   * Performs an authenticated HTTP GET request with the script's OAuth bearer
   * token and muted HTTP exceptions.
   *
   * @param {string} url The target URL.
   * @param {!Object<string, string>=} extraHeaders Optional extra HTTP headers.
   * @return {!HTTPResponse} The HTTP response.
   */
  function fetchAuthorized(url, extraHeaders) {
    var headers = Object.assign(
      { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
      extraHeaders || {},
    );
    return UrlFetchApp.fetch(url, { headers: headers, muteHttpExceptions: true });
  }

  return { fetchAuthorized };
})();
