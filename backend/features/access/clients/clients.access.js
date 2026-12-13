/**
 * Who may use a link: its token, its key, its end date and the lock-out after
 * wrong keys.
 */

var ClientsAccess = (function () {
  /** How many wrong keys a link takes before it waits. */
  var CLIENT_KEY_TRIES_ = 5;

  /** How many unknown tokens the script takes before every link waits. */
  var TOKEN_TRIES_ = 30;

  /** How long the count of unknown tokens lasts, in seconds. */
  var TOKEN_WINDOW_S_ = 60;

  /** How long the count of wrong keys of a link lasts, in seconds. */
  var KEY_WINDOW_S_ = 600;

  /** The length of a date at the start of an ISO instant: `yyyy-MM-dd`. */
  var ISO_DATE_LENGTH_ = 10;

  /**
   * Reads the shared count of unknown tokens and refuses once full.
   *
   * @return {number} The current count of unknown tokens.
   * @throws {ApiError} `too_many_attempts`.
   */
  function readBadTokens_() {
    var fails = RateLimit.read(Constants.CACHE.BAD_TOKENS);
    if (fails.count >= TOKEN_TRIES_) {
      var details = RateLimit.details(fails.untilMs);
      ApiError.fail(
        "too_many_attempts",
        "Too many tries. Try again in " + Time.clockText(details.seconds) + ".",
        details,
      );
    }
    return fails.count;
  }

  /**
   * Looks up a link by its token hash.
   *
   * @param {string} token The token of the link.
   * @return {?Object} The matching link, or null.
   */
  function findClient_(token) {
    var h = token ? ClientsService.clientToken(token) : "";
    if (!h) return null;
    return (
      ClientsRepository.readClients().find(function (c) {
        return c.tokenHash === h;
      }) || null
    );
  }

  /**
   * Checks the access key of a link that asks for one. Wrong keys lock the
   * link for a while.
   *
   * @param {!Object} link The link.
   * @param {*} accessKey The key as sent.
   * @throws {ApiError} `key_locked`, `key_needed` or `bad_access_key`.
   */
  function checkAccessKey_(link, accessKey) {
    var tag = Constants.CACHE.CLIENT_KEY_PREFIX + link.id;
    var wrong = RateLimit.read(tag);
    if (wrong.count >= CLIENT_KEY_TRIES_) {
      var details = RateLimit.details(wrong.untilMs);
      ApiError.fail(
        "key_locked",
        "Too many wrong keys. Try again in " + Time.clockText(details.seconds) + ".",
        details,
      );
    }
    var key = String(accessKey || "").replace(/\D/g, "");
    if (!key) ApiError.fail("key_needed", "This link needs its access key.");
    if (ClientsService.clientKeyHash(link, key) !== link.keyHash) {
      RateLimit.record(tag, wrong.count + 1, KEY_WINDOW_S_);
      ApiError.fail("bad_access_key", "That access key is not right.");
    }
  }

  /**
   * Resolves the token of a request to an active link. Fast-fails an active
   * bad-token lockout before acquiring the lock, then checks the live client
   * record and counters atomically under the lock.
   *
   * @param {?Object} req The request body, with `token` and `accessKey`.
   * @return {!Object} The link.
   * @throws {ApiError} When the link is unknown, off, ended or locked, or
   *     its key is wrong.
   */
  function requireClient_(req) {
    readBadTokens_();
    return Lock.withLock(function () {
      return checkClient_(req);
    });
  }

  /**
   * Checks the token and key of one request against their counts of wrong
   * tries and the current Clients sheet. Call it inside Lock.withLock.
   *
   * @param {?Object} req The request body, with `token` and `accessKey`.
   * @return {!Object} The link.
   * @throws {ApiError} As requireClient_.
   */
  function checkClient_(req) {
    var fails = readBadTokens_();
    var hit = findClient_(String(req?.token || ""));
    if (!hit) {
      RateLimit.record(Constants.CACHE.BAD_TOKENS, fails + 1, TOKEN_WINDOW_S_);
      ApiError.fail("bad_token", "This link is not valid.");
    }
    if (!hit.active) ApiError.fail("revoked", "This link was turned off.");
    if (ClientsService.clientExpired(hit))
      ApiError.fail(
        "link_expired",
        "This link ended on " +
          hit.expires.slice(0, ISO_DATE_LENGTH_) +
          ". Ask whoever sent it to extend it.",
      );
    if (hit.keyHash) checkAccessKey_(hit, req?.accessKey);
    return hit;
  }

  /**
   * Says whether a link may see a form.
   *
   * @param {!Object} client The link.
   * @param {!Object} form The form.
   * @return {boolean} True when the link names the form or every form.
   */
  function clientAllows_(client, form) {
    return client.forms.indexOf("*") !== -1 || client.forms.indexOf(form.id) !== -1;
  }

  return { requireClient: requireClient_, clientAllows: clientAllows_ };
})();
