/**
 * Minimal zero-dependency store-mode ZIP writer (`App.xlsxZip`) with IEEE
 * 802.3 CRC-32 and UTF-8 filename flags, used by client-side `.xlsx` export.
 */
(function (App) {
  "use strict";

  var ZIP = {
    localSig: 0x04034b50,
    centralSig: 0x02014b50,
    eocdSig: 0x06054b50,
    ver: 20,
    utf8: 0x0800,
    localLen: 30,
    centralLen: 46,
    eocdLen: 22,
    verOff: 4,
    lfFlags: 6,
    lfCrc: 14,
    lfComp: 18,
    lfUncomp: 22,
    lfName: 26,
    cdVerNeed: 6,
    cdFlags: 8,
    cdCrc: 16,
    cdComp: 20,
    cdUncomp: 24,
    cdName: 28,
    cdLocal: 42,
    ecDisk: 8,
    ecTotal: 10,
    ecSize: 12,
    ecOff: 16,
  };
  var CRC = { poly: 0xedb88320, bits: 8, size: 256, init: 0xffffffff, mask: 0xff };
  var crcTable = null;
  var encoder = typeof TextEncoder === "function" ? new TextEncoder() : null;

  /**
   * Encodes a UTF-8 string into bytes.
   *
   * @param {string} str Input string.
   * @return {!Uint8Array} UTF-8 bytes.
   */
  function utf8(str) {
    if (encoder) return encoder.encode(str);
    var out = [];
    for (var i = 0; i < str.length; i++) out.push(str.charCodeAt(i) & CRC.mask);
    return new Uint8Array(out);
  }

  /**
   * Computes IEEE 802.3 CRC-32 for a byte buffer.
   *
   * @param {!Uint8Array} bytes Input bytes.
   * @return {number} Unsigned 32-bit CRC.
   */
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(CRC.size);
      for (var n = 0; n < CRC.size; n++) {
        var c = n;
        for (var k = 0; k < CRC.bits; k++) c = c & 1 ? CRC.poly ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
    }
    var crc = CRC.init;
    for (var i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & CRC.mask] ^ (crc >>> CRC.bits);
    }
    return (crc ^ CRC.init) >>> 0;
  }

  /**
   * Builds local and central directory headers for one ZIP entry.
   *
   * @param {!Uint8Array} name UTF-8 entry path bytes.
   * @param {!Uint8Array} data UTF-8 entry payload bytes.
   * @param {number} offset Byte offset of the local header.
   * @return {{lh: !Uint8Array, ch: !Uint8Array}} Header buffers.
   */
  function entryHeaders(name, data, offset) {
    var sum = crc32(data);
    var lh = new Uint8Array(ZIP.localLen);
    var ch = new Uint8Array(ZIP.centralLen);
    var lv = new DataView(lh.buffer);
    var cv = new DataView(ch.buffer);
    lv.setUint32(0, ZIP.localSig, true);
    lv.setUint16(ZIP.verOff, ZIP.ver, true);
    lv.setUint16(ZIP.lfFlags, ZIP.utf8, true);
    lv.setUint32(ZIP.lfCrc, sum, true);
    lv.setUint32(ZIP.lfComp, data.length, true);
    lv.setUint32(ZIP.lfUncomp, data.length, true);
    lv.setUint16(ZIP.lfName, name.length, true);
    cv.setUint32(0, ZIP.centralSig, true);
    cv.setUint16(ZIP.verOff, ZIP.ver, true);
    cv.setUint16(ZIP.cdVerNeed, ZIP.ver, true);
    cv.setUint16(ZIP.cdFlags, ZIP.utf8, true);
    cv.setUint32(ZIP.cdCrc, sum, true);
    cv.setUint32(ZIP.cdComp, data.length, true);
    cv.setUint32(ZIP.cdUncomp, data.length, true);
    cv.setUint16(ZIP.cdName, name.length, true);
    cv.setUint32(ZIP.cdLocal, offset, true);
    return { lh, ch };
  }

  /**
   * Packages `{path, text}` XML parts into a store-mode ZIP `Uint8Array`.
   *
   * @param {!Array<{path: string, text: string}>} files Entries to archive.
   * @return {!Uint8Array} Complete ZIP bytes.
   */
  function pack(files) {
    var [parts, centrals, offset] = [[], [], 0];
    files.forEach((f) => {
      var [name, data] = [utf8(f.path), utf8(f.text)];
      var hdr = entryHeaders(name, data, offset);
      parts.push(hdr.lh, name, data);
      centrals.push(hdr.ch, name);
      offset += ZIP.localLen + name.length + data.length;
    });
    var cdSize = centrals.reduce((s, p) => s + p.length, 0);
    var eocd = new Uint8Array(ZIP.eocdLen);
    var ev = new DataView(eocd.buffer);
    ev.setUint32(0, ZIP.eocdSig, true);
    ev.setUint16(ZIP.ecDisk, files.length, true);
    ev.setUint16(ZIP.ecTotal, files.length, true);
    ev.setUint32(ZIP.ecSize, cdSize, true);
    ev.setUint32(ZIP.ecOff, offset, true);
    var out = new Uint8Array(offset + cdSize + ZIP.eocdLen);
    var pos = 0;
    parts.concat(centrals, [eocd]).forEach((chunk) => {
      out.set(chunk, pos);
      pos += chunk.length;
    });
    return out;
  }

  App.xlsxZip = { pack, crc32 };
})(window.App);
