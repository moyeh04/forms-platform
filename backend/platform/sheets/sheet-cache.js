/**
 * Chunked JSON read-through cache over Apps Script's script cache.
 *
 * Values over `MAX_CHUNK_BYTES_` UTF-8 bytes are split across `key:0`,
 * `key:1`, ... with a manifest `{ chunks: n }` at `key`. Values above
 * `MAX_CHUNKS_` chunks or rejected by `CacheService` are skipped cleanly.
 */

var SheetCache = (function () {
  /** Default time to live, in seconds: three minutes. */
  var TTL_S_ = 180;

  /** Maximum UTF-8 bytes per cache entry, well inside Google's 100 KB cap. */
  var MAX_CHUNK_BYTES_ = 85000;

  /** Maximum chunks stored for one logical key. */
  var MAX_CHUNKS_ = 8;

  /** First UTF-16 high surrogate code unit. */
  var HIGH_SURROGATE_MIN_ = 0xd800;

  /** Last UTF-16 high surrogate code unit. */
  var HIGH_SURROGATE_MAX_ = 0xdbff;

  /**
   * Measures the UTF-8 byte length of a string.
   *
   * @param {string} str The text to measure.
   * @return {number} Its byte length in UTF-8.
   */
  function byteLength_(str) {
    return Utilities.newBlob(str).getBytes().length;
  }

  /**
   * Moves a cut point back by one unit when it lands inside a surrogate pair.
   *
   * @param {string} str The full text.
   * @param {number} start The start of the current chunk.
   * @param {number} end The candidate exclusive end index.
   * @return {number} A safe exclusive end index.
   */
  function avoidSurrogate_(str, start, end) {
    if (end <= start + 1 || end >= str.length) return end;
    var code = str.charCodeAt(end - 1);
    return code >= HIGH_SURROGATE_MIN_ && code <= HIGH_SURROGATE_MAX_ ? end - 1 : end;
  }

  /**
   * Finds the largest end index whose UTF-8 slice fits within `maxBytes`.
   *
   * @param {string} str The full text.
   * @param {number} start The chunk start index.
   * @param {number} maxBytes The per-chunk byte ceiling.
   * @return {number} The exclusive end index.
   */
  function nextCut_(str, start, maxBytes) {
    var end = avoidSurrogate_(str, start, Math.min(str.length, start + maxBytes));
    var len = byteLength_(str.slice(start, end));
    while (len > maxBytes && end > start + 1) {
      var ratio = maxBytes / len;
      var shrunk = start + Math.max(1, Math.floor((end - start) * ratio) - 1);
      end = avoidSurrogate_(str, start, Math.min(end - 1, shrunk));
      len = byteLength_(str.slice(start, end));
    }
    return end;
  }

  /**
   * Splits a string into UTF-8 chunks that each fit within `MAX_CHUNK_BYTES_`.
   *
   * @param {string} str The serialized text.
   * @return {?Array<string>} The chunks, or null when they exceed `MAX_CHUNKS_`.
   */
  function splitChunks_(str) {
    var chunks = [];
    var offset = 0;
    while (offset < str.length) {
      if (chunks.length >= MAX_CHUNKS_) return null;
      var end = nextCut_(str, offset, MAX_CHUNK_BYTES_);
      if (end <= offset) return null;
      chunks.push(str.slice(offset, end));
      offset = end;
    }
    return chunks;
  }

  /**
   * Says whether a parsed value is a chunk manifest written by `putJson`.
   *
   * @param {*} value The parsed value stored under the base key.
   * @return {boolean} True when it describes two or more chunks.
   */
  function isManifest_(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    var keys = Object.keys(value);
    if (keys.length !== 1 || keys[0] !== "chunks") return false;
    var n = value.chunks;
    return typeof n === "number" && n >= 2 && n <= MAX_CHUNKS_ && Math.floor(n) === n;
  }

  /**
   * Builds the chunk keys for `count` parts under a base key.
   *
   * @param {string} key The base cache key.
   * @param {number} count How many chunk keys to generate.
   * @return {!Array<string>} The `key:0` .. `key:(count - 1)` keys.
   */
  function chunkKeys_(key, count) {
    var keys = [];
    var i;
    for (i = 0; i < count; i++) keys.push(key + ":" + i);
    return keys;
  }

  /**
   * Lists the base key and every possible chunk key beneath it.
   *
   * @param {string} key The base cache key.
   * @return {!Array<string>} The base key followed by `MAX_CHUNKS_` chunk keys.
   */
  function allKeysFor_(key) {
    return [key].concat(chunkKeys_(key, MAX_CHUNKS_));
  }

  /**
   * Reads a cached JSON value, reassembling chunks when a manifest is stored.
   *
   * @param {string} key The cache key.
   * @return {*} The parsed value, or null on miss or partial eviction.
   */
  function getJson(key) {
    var cache = CacheService.getScriptCache();
    var raw = cache.get(key);
    if (raw === null || raw === undefined) return null;
    var parsed = Json.parseJson(raw, null);
    if (parsed === null) return null;
    if (!isManifest_(parsed)) return parsed;
    var keys = chunkKeys_(key, parsed.chunks);
    var got = cache.getAll(keys);
    var parts = [];
    var i;
    for (i = 0; i < keys.length; i++) {
      if (got[keys[i]] === undefined || got[keys[i]] === null) return null;
      parts.push(got[keys[i]]);
    }
    return Json.parseJson(parts.join(""), null);
  }

  /**
   * Stores a JSON value, chunking across entries when over `MAX_CHUNK_BYTES_`.
   * Skips caching cleanly when the value exceeds `MAX_CHUNKS_` chunks or
   * `CacheService` throws.
   *
   * @param {string} key The cache key.
   * @param {*} value The JSON-serializable value.
   * @param {number=} ttl Optional TTL in seconds; defaults to 180.
   * @return {boolean} True when stored in cache, false when skipped.
   */
  function putJson(key, value, ttl) {
    var seconds = ttl || TTL_S_;
    var str = JSON.stringify(value);
    var bytes = byteLength_(str);
    var cache = CacheService.getScriptCache();
    if (bytes <= MAX_CHUNK_BYTES_) {
      try {
        cache.put(key, str, seconds);
        return true;
      } catch (e) {
        return false;
      }
    }
    if (bytes > MAX_CHUNK_BYTES_ * MAX_CHUNKS_) return false;
    var chunks = splitChunks_(str);
    if (!chunks) return false;
    var batch = {};
    batch[key] = JSON.stringify({ chunks: chunks.length });
    chunks.forEach(function (chunk, i) {
      batch[key + ":" + i] = chunk;
    });
    try {
      cache.putAll(batch, seconds);
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * Removes a cached entry and all of its chunk keys in one batch call.
   *
   * @param {string} key The cache key.
   */
  function remove(key) {
    CacheService.getScriptCache().removeAll(allKeysFor_(key));
  }

  /**
   * Removes several cached entries and all of their chunk keys in one batch call.
   *
   * @param {!Array<string>} keys The cache keys to clear.
   */
  function clearAll(keys) {
    if (!keys || !keys.length) return;
    var all = [];
    keys.forEach(function (k) {
      all = all.concat(allKeysFor_(k));
    });
    CacheService.getScriptCache().removeAll(all);
  }

  return {
    TTL_S: TTL_S_,
    MAX_CHUNK_BYTES: MAX_CHUNK_BYTES_,
    MAX_CHUNKS: MAX_CHUNKS_,
    getJson,
    putJson,
    remove,
    clearAll,
  };
})();
