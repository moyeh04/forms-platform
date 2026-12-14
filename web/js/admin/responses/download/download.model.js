/**
 * The steps of Download all that draw nothing. The backend
 * (features/outputs/downloads) does the work one team at a time; these
 * drive it, report how far it is, and save each zip part from the pieces
 * read through the API.
 */
(function (App) {
  "use strict";

  var A = App.admin;
  var R = A.responses;

  /** Bytes in a kilobyte, and in a megabyte. */
  var KB = 1024;
  var MB = KB * KB;
  /** How long the address of a saved part is kept before it is freed. */
  var KEEP_URL_MS = 10000;

  /**
   * Writes a size in KB, or in MB from one megabyte up.
   *
   * @param {number} bytes The size.
   * @return {string} The size as shown.
   */
  R.sizeText = function (bytes) {
    return bytes < MB
      ? Math.max(1, Math.round(bytes / KB)) + " KB"
      : (bytes / MB).toFixed(1) + " MB";
  };

  /**
   * Turns a base64 piece into bytes, preferring native `Uint8Array.fromBase64`.
   *
   * @param {string} data The piece, in base64.
   * @return {!Uint8Array} The bytes.
   */
  function bytesOf(data) {
    if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(data);
    var bin = atob(data);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  /**
   * Hands bytes to the browser as a file.
   *
   * @param {!Array<!Uint8Array>} pieces The bytes.
   * @param {string} name The name of the file.
   */
  function saveFile(pieces, name) {
    var url = URL.createObjectURL(new Blob(pieces, { type: "application/zip" }));
    var a = App.ui.h("a", { href: url, download: name, hidden: true });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, KEEP_URL_MS);
  }

  /**
   * Reads a packed part piece by piece and hands it to the browser as a
   * file.
   *
   * @param {!Object} form The form.
   * @param {string} job The download job.
   * @param {!Object} part The part: file, name and size.
   * @param {function(number, number)} onProgress Called with the bytes
   *     read and the size.
   * @return {!Promise} Settles once the file is handed over.
   */
  R.savePart = async function (form, job, part, onProgress) {
    var pieces = [];
    var offset = 0;
    var size = part.size;
    var c;
    while (offset !== null) {
      // oxlint-disable-next-line no-await-in-loop -- a chunk starts where the last ended
      c = await A.call("admin.download.chunk", {
        slug: form.slug,
        job: job,
        file: part.file,
        offset: offset,
      });
      pieces.push(bytesOf(c.data));
      size = c.size;
      offset = c.next;
      onProgress(offset === null ? size : offset, size);
    }
    saveFile(pieces, part.name);
  };

  /**
   * Has the backend save every team's files, batching `refs` when supported
   * and falling back to one `ref` per request when `remaining` is absent.
   *
   * @param {!Object} d The download: form, open and progress.
   * @param {!Object} start What the job started with: job and teams.
   * @return {!Promise<boolean>} False when the window was closed.
   */
  async function saveTeams(d, start) {
    var teams = start.teams;
    var byRef = {};
    teams.forEach(function (t) {
      byRef[t.ref] = t;
    });
    var remaining = teams.map(function (t) {
      return t.ref;
    });
    var files = 0;
    var completed = 0;
    var batched = true;
    while (remaining.length) {
      if (!d.open()) return false;
      d.progress.team(byRef[remaining[0]], teams.length, files);
      var req = { slug: d.form.slug, job: start.job, ref: remaining[0] };
      if (batched) req.refs = remaining;
      // oxlint-disable-next-line no-await-in-loop -- sequential batches keep cancel responsive
      var r = await A.call("admin.download.team", req);
      files += r.saved || 0;
      if (Array.isArray(r.remaining)) {
        remaining = r.remaining;
        completed = teams.length - remaining.length;
        d.progress.step(completed);
      } else {
        batched = false;
        if (r.done) {
          remaining.shift();
          completed += 1;
          d.progress.step(completed);
        }
      }
    }
    return true;
  }

  /**
   * Has the backend pack the saved files into zip parts.
   *
   * @param {!Object} d The download: form, open and progress.
   * @param {string} job The download job.
   * @param {number} count How many parts.
   * @return {!Promise<?Array<!Object>>} The parts, or null when the window
   *     was closed.
   */
  async function packParts(d, job, count) {
    var parts = [];
    var p;
    for (p = 0; p < count; p++) {
      if (!d.open()) return null;
      d.progress.pack(p, count);
      parts.push(
        // oxlint-disable-next-line no-await-in-loop -- packs are built in turn: one job
        await A.call("admin.download.pack", {
          slug: d.form.slug,
          job: job,
          part: p,
        }),
      );
    }
    return parts;
  }

  /**
   * Runs a whole download: start the job, save the teams, write
   * Teams.xlsx and pack the parts.
   *
   * @param {!Object} d The download: form, open and progress.
   * @return {!Promise<?Object>} The start, the finish and the parts, or
   *     null when the window was closed.
   */
  R.runDownload = async function (d) {
    var start = await A.call("admin.download.start", { slug: d.form.slug });
    d.progress.begin(start.teams.length);
    if (!(await saveTeams(d, start))) return null;
    d.progress.writing();
    var fin = await A.call("admin.download.finish", {
      slug: d.form.slug,
      job: start.job,
    });
    var parts = await packParts(d, start.job, fin.parts);
    return parts && { start: start, fin: fin, parts: parts };
  };
})(window.App);
