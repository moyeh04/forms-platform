/**
 * Chunked, versioned JSON read-through cache over Apps Script's script cache.
 * Values over `MAX_CHUNK_BYTES_` UTF-8 bytes split across `key:0..n-1` with a
 * manifest `{ __sc: 1, v, chunks }` and `v + ":"` chunk prefixes so concurrent
 * writes never splice generations. Revision helpers pair entries with a
 * monotonic `PropertiesService` counter so unlocked reads never resurrect stale
 * rows after a locked mutation.
 */

var SheetCache = (function () {
  /** Default TTL (3 min) and long TTL for trigger-invalidated tables (30 min). */
  var TTL_S_ = 180;
  var LONG_TTL_S_ = 1800;

  /** Maximum UTF-8 bytes per cache entry, well inside Google's 100 KB cap. */
  var MAX_CHUNK_BYTES_ = 85000;

  /** Maximum chunks stored for one logical key. */
  var MAX_CHUNKS_ = 8;

  /** UTF-16 high surrogate code unit bounds. */
  var HIGH_SURROGATE_MIN_ = 0xd800;
  var HIGH_SURROGATE_MAX_ = 0xdbff;

  /** Length of the random generation token attached to chunked payloads. */
  var GEN_LEN_ = 8;

  /**
   * Measures the UTF-8 byte length of a string.
   * @param {string} str The text.
   * @return {number} Its byte length in UTF-8.
   */
  function byteLength_(str) {
    return Utilities.newBlob(str).getBytes().length;
  }

  /**
   * Moves a cut point back by one unit when it lands inside a surrogate pair.
   * @param {string} str The full text.
   * @param {number} start The chunk start index.
   * @param {number} end The candidate exclusive end index.
   * @return {number} A safe exclusive end index.
   */
  function avoidSurrogate_(str, start, end) {
    if (end <= start || end >= str.length) return end;
    var code = str.charCodeAt(end - 1);
    return code >= HIGH_SURROGATE_MIN_ && code <= HIGH_SURROGATE_MAX_ ? end - 1 : end;
  }

  /**
   * Finds the largest end index whose UTF-8 slice fits within `maxBytes`.
   * @param {string} str The full text.
   * @param {number} start The chunk start index.
   * @param {number} maxBytes The per-chunk byte ceiling.
   * @return {number} The exclusive end index.
   */
  function nextCut_(str, start, maxBytes) {
    var hi = Math.min(str.length, start + maxBytes);
    if (byteLength_(str.slice(start, hi)) <= maxBytes) return avoidSurrogate_(str, start, hi);
    var lo = start;
    hi--;
    while (lo < hi) {
      var mid = Math.ceil((lo + hi) / 2);
      if (byteLength_(str.slice(start, mid)) <= maxBytes) lo = mid;
      else hi = mid - 1;
    }
    return avoidSurrogate_(str, start, lo);
  }

  /**
   * Splits text into UTF-8 chunks each fitting within `maxBytes`.
   * @param {string} str The serialized text.
   * @param {number} maxBytes The per-chunk byte budget.
   * @return {?Array<string>} The chunks, or null when over `MAX_CHUNKS_`.
   */
  function splitChunks_(str, maxBytes) {
    var chunks = [];
    var offset = 0;
    while (offset < str.length) {
      if (chunks.length >= MAX_CHUNKS_) return null;
      var end = nextCut_(str, offset, maxBytes);
      if (end <= offset) return null;
      chunks.push(str.slice(offset, end));
      offset = end;
    }
    return chunks;
  }

  /**
   * Says whether a parsed value is a versioned chunk manifest.
   * @param {*} value The parsed value under the base key.
   * @return {boolean} True when it describes two or more versioned chunks.
   */
  function isManifest_(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    if (value.__sc !== 1 || typeof value.v !== "string" || !value.v) return false;
    var n = value.chunks;
    return typeof n === "number" && n >= 2 && n <= MAX_CHUNKS_ && Math.floor(n) === n;
  }

  /**
   * Builds chunk keys from `from` (inclusive) to `to` (exclusive).
   * @param {string} key The base cache key.
   * @param {number} from First chunk index.
   * @param {number} to Exclusive upper chunk index.
   * @return {!Array<string>} The chunk keys.
   */
  function chunkKeysRange_(key, from, to) {
    var keys = [];
    for (var i = from; i < to; i++) keys.push(key + ":" + i);
    return keys;
  }

  /**
   * Reads a cached JSON value, reassembling version-verified chunks.
   * @param {string} key The cache key.
   * @return {*} The parsed value, or null on miss, eviction or mismatch.
   */
  function getJson(key) {
    var cache = CacheService.getScriptCache();
    var raw = cache.get(key);
    if (raw === null || raw === undefined) return null;
    var parsed = Json.parseJson(raw, null);
    if (parsed === null || !isManifest_(parsed)) return parsed;
    var keys = chunkKeysRange_(key, 0, parsed.chunks);
    var got = cache.getAll(keys);
    var prefix = parsed.v + ":";
    var parts = [];
    for (var i = 0; i < keys.length; i++) {
      var part = got[keys[i]];
      if (typeof part !== "string" || part.indexOf(prefix) !== 0) return null;
      parts.push(part.slice(prefix.length));
    }
    return Json.parseJson(parts.join(""), null);
  }

  /**
   * Stores an oversized serialized JSON string across versioned chunks.
   * @param {!CacheService.Cache} cache The script cache.
   * @param {string} key The base cache key.
   * @param {string} str The serialized JSON string.
   * @param {number} seconds The TTL in seconds.
   * @return {boolean} True when stored, false when skipped or failed.
   */
  function putChunked_(cache, key, str, seconds) {
    var gen = Crypto.uuid().replace(/-/g, "").slice(0, GEN_LEN_);
    var prefix = gen + ":";
    var bodyMax = MAX_CHUNK_BYTES_ - prefix.length;
    var chunks = byteLength_(str) <= bodyMax * MAX_CHUNKS_ ? splitChunks_(str, bodyMax) : null;
    if (!chunks) {
      remove(key);
      return false;
    }
    var batch = {};
    batch[key] = JSON.stringify({ __sc: 1, v: gen, chunks: chunks.length });
    for (var i = 0; i < chunks.length; i++) batch[key + ":" + i] = prefix + chunks[i];
    try {
      cache.putAll(batch, seconds);
      if (chunks.length < MAX_CHUNKS_) {
        cache.removeAll(chunkKeysRange_(key, chunks.length, MAX_CHUNKS_));
      }
      return true;
    } catch (e) {
      remove(key);
      return false;
    }
  }

  /**
   * Stores a JSON value, chunking across versioned entries when needed.
   * @param {string} key The cache key.
   * @param {*} value The JSON-serializable value.
   * @param {number=} ttl Optional TTL in seconds; defaults to 180.
   * @return {boolean} True when stored, false when skipped or failed.
   */
  function putJson(key, value, ttl) {
    var seconds = ttl || TTL_S_;
    var str = JSON.stringify(value);
    if (typeof str !== "string") {
      remove(key);
      return false;
    }
    var cache = CacheService.getScriptCache();
    if (byteLength_(str) > MAX_CHUNK_BYTES_) return putChunked_(cache, key, str, seconds);
    try {
      cache.put(key, str, seconds);
      cache.removeAll(chunkKeysRange_(key, 0, MAX_CHUNKS_));
      return true;
    } catch (e) {
      remove(key);
      return false;
    }
  }

  /**
   * Removes a cached entry and all of its chunk keys in one batch call.
   * @param {string} key The cache key.
   */
  function remove(key) {
    CacheService.getScriptCache().removeAll([key].concat(chunkKeysRange_(key, 0, MAX_CHUNKS_)));
  }

  /**
   * Removes several cached entries and all of their chunk keys in one batch.
   * @param {!Array<string>} keys The cache keys to clear.
   */
  function clearAll(keys) {
    if (!keys || !keys.length) return;
    var all = [];
    for (var i = 0; i < keys.length; i++) {
      all = all.concat([keys[i]], chunkKeysRange_(keys[i], 0, MAX_CHUNKS_));
    }
    CacheService.getScriptCache().removeAll(all);
  }

  /**
   * Reads the current monotonic write revision for a cached table.
   * @param {string} propKey The `Constants.PROPS.REV_*` key.
   * @return {string} The current revision string.
   */
  function readRevision(propKey) {
    return Properties.getProp(propKey) || "0";
  }

  /**
   * Reads a revision-stamped entry, returning null on revision mismatch.
   * @param {string} cacheKey The script-cache key.
   * @param {string} rev The expected write revision.
   * @return {*} The cached data when revisions match, or null.
   */
  function getVersioned(cacheKey, rev) {
    var entry = getJson(cacheKey);
    if (!entry || typeof entry !== "object" || entry.__sv !== 1 || entry.r !== rev) return null;
    return entry.d;
  }

  /**
   * Writes a revision-stamped entry (180s TTL) if the live revision matches.
   * @param {string} cacheKey The script-cache key.
   * @param {string} propKey The `Constants.PROPS.REV_*` key.
   * @param {string} rev The revision captured before reading Sheets.
   * @param {*} data The rows to cache.
   * @return {boolean} True when written.
   */
  function putVersioned(cacheKey, propKey, rev, data) {
    var live = PropertiesService.getScriptProperties().getProperty(propKey) || "0";
    return live === rev && putJson(cacheKey, { __sv: 1, r: rev, d: data });
  }

  /**
   * Writes a revision-stamped entry (30m TTL) for trigger-invalidated tables.
   * @param {string} cacheKey The script-cache key.
   * @param {string} propKey The `Constants.PROPS.REV_*` key.
   * @param {string} rev The revision captured before reading Sheets.
   * @param {*} data The rows to cache.
   * @return {boolean} True when written.
   */
  function putLongVersioned(cacheKey, propKey, rev, data) {
    var live = PropertiesService.getScriptProperties().getProperty(propKey) || "0";
    return live === rev && putJson(cacheKey, { __sv: 1, r: rev, d: data }, LONG_TTL_S_);
  }

  /**
   * Bumps a monotonic write revision so older cached entries miss.
   * @param {string} propKey The `Constants.PROPS.REV_*` key.
   */
  function bumpRevision(propKey) {
    var live = PropertiesService.getScriptProperties().getProperty(propKey);
    Properties.setProp(propKey, String((parseInt(live || "0", 10) || 0) + 1));
  }

  /**
   * Bumps a table's write revision and removes its script-cache keys.
   * @param {string} cacheKey The script-cache key.
   * @param {string} propKey The `Constants.PROPS.REV_*` key.
   */
  function invalidate(cacheKey, propKey) {
    bumpRevision(propKey);
    remove(cacheKey);
  }

  return {
    TTL_S: TTL_S_,
    LONG_TTL_S: LONG_TTL_S_,
    MAX_CHUNK_BYTES: MAX_CHUNK_BYTES_,
    MAX_CHUNKS: MAX_CHUNKS_,
    getJson,
    putJson,
    remove,
    clearAll,
    readRevision,
    getVersioned,
    putVersioned,
    putLongVersioned,
    bumpRevision,
    invalidate,
  };
})();
