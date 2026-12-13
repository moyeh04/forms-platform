/** Archive, encoding, blob, and sleep port wrapping Apps Script's Utilities. */

var Zip = (function () {
  /**
   * Packs blobs into a zip archive blob.
   *
   * @param {!Array<!Blob>} blobs The input blobs.
   * @param {string} name The archive file name.
   * @return {!Blob} The zip blob.
   */
  function zip(blobs, name) {
    return Utilities.zip(blobs, name);
  }

  /**
   * Base64-encodes a byte array or string.
   *
   * @param {*} data Bytes or text to encode.
   * @return {string} The base64 text.
   */
  function base64Encode(data) {
    return Utilities.base64Encode(data);
  }

  /**
   * Pauses execution for `ms` milliseconds.
   *
   * @param {number} ms Wait duration in milliseconds.
   */
  function sleep(ms) {
    Utilities.sleep(ms);
  }

  /**
   * Creates a new blob from text or bytes.
   *
   * @param {*} data Blob content.
   * @param {string=} contentType Optional MIME type.
   * @param {string=} name Optional file name.
   * @return {!Blob} The created blob.
   */
  function newBlob(data, contentType, name) {
    return Utilities.newBlob(data, contentType, name);
  }

  return { zip, base64Encode, sleep, newBlob };
})();
