/**
 * The name of the app, the registry tab names, and the names of the script
 * properties and cache keys.
 */

var Constants = (function () {
  var APP = { name: "Forms Platform", version: "1.0.0" };

  var TABS = { forms: "Forms", clients: "Clients", lists: "Lists" };

  /** The columns of every form's Responses tab, in sheet order. */
  var RESPONSE_COLS = Object.freeze(
    (
      "id,ref,created,updated,status,review,email,name,code,phone,title," +
      "link,slot,members,data,keyHash,keyExpires,deleted,keySeal,number,progress,mark"
    ).split(","),
  );

  /** The names of the script properties. A prefix is followed by an id. */
  var PROPS = Object.freeze({
    ADMIN_PIN_HASH: "ADMIN_PIN_HASH",
    PEPPER: "PEPPER",
    REGISTRY_ID: "REGISTRY_ID",
    ROOT_FOLDER_ID: "ROOT_FOLDER_ID",
    SITE_URL: "SITE_URL",
    /** Followed by the hash of a pass: a device the admin signed in on. */
    ADMIN_DEVICE_PREFIX: "admin_device:",
    /** How many days a trusted-device pass lasts; unset means 30. */
    ADMIN_DEVICE_DAYS: "ADMIN_DEVICE_DAYS",
    /** What the shared admin lock answers; unset means a plain message. */
    LOCKED_MESSAGE: "LOCKED_MESSAGE",
    /** Followed by a form id: when the form's sheet views went out of date. */
    DIRTY_PREFIX: "dirty:",
    /** Monotonic write revisions for registry, slot, and form-stats caches. */
    REV_FORMS: "REV_FORMS",
    REV_LISTS: "REV_LISTS",
    REV_CLIENTS: "REV_CLIENTS",
    REV_SLOTS: "REV_SLOTS",
    REV_STATS: "REV_STATS",
  });

  /** The keys of the script cache. A prefix is followed by an id. */
  var CACHE = Object.freeze({
    ADMIN_FAILS: "admin_fails",
    /** Followed by the hash of a pass: the wrong PINs of that device. */
    ADMIN_DEVICE_FAILS_PREFIX: "admin_device_fails:",
    BAD_TOKENS: "bad_tokens",
    VIEWS_BOOKED: "views_booked",
    VIEWS_RUNNING: "views_running",
    /** Script-cache read-through keys for registry tabs and reservation slots. */
    SC_FORMS: "sc:forms",
    SC_LISTS: "sc:lists",
    SC_CLIENTS: "sc:clients",
    /** Followed by a form id: cached reservation slot counts. */
    SC_SLOTS_PREFIX: "sc:slots:",
    /** Followed by a form id: cached non-PII admin form summary counts. */
    SC_STATS_PREFIX: "sc:stats:",
    /** Followed by a link id: the wrong access keys of the link. */
    CLIENT_KEY_PREFIX: "client_key:",
    /** Followed by a form id: the wrong edit keys of the form. */
    BAD_KEY_PREFIX: "badkey:",
    /** Followed by a job id: the saved state of a download. */
    DL_JOB_PREFIX: "dl_job:",
  });

  return { APP, TABS, RESPONSE_COLS, PROPS, CACHE };
})();
