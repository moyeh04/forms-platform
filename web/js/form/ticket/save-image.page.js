/**
 * Saves the ticket as an image, with the torn edges the page shows. The
 * drawing library is fetched the first time a student asks.
 */
(function (App) {
  "use strict";

  var T = App.ticket;

  /** The library that draws a part of the page onto a canvas. */
  var HTML2CANVAS_URL =
    "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";

  /** Subresource Integrity digest pinned for html2canvas 1.4.1. */
  var HTML2CANVAS_SRI =
    "sha512-BNaRQnYJYiPSqHHDb58B0yaPfCu+Wgds8Gp/gU33kqBtgNS4t" +
    "SPHuGibyoeqMV/TJlSKda6FXzoEyYGjTe+vXA==";

  /** The image has this many pixels for each pixel of the page. */
  var IMAGE_SCALE = 2;

  /** The zigzag of the torn edges, in page pixels. */
  var TEAR = { TOOTH_PX: 18, DEPTH_PX: 9 };

  /** How long a PNG blob URL is kept before revoking, in milliseconds. */
  var KEEP_URL_MS = 10000;

  /** In-flight html2canvas script load promise, deduplicated across clicks. */
  var loading = null;

  /**
   * Loads a script into the page, deduplicating concurrent calls.
   *
   * @param {string} src Its address.
   * @return {!Promise} Settles when it has loaded or failed.
   */
  function loadScript(src) {
    if (loading) return loading;
    loading = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.crossOrigin = "anonymous";
      s.integrity = HTML2CANVAS_SRI;
      s.referrerPolicy = "no-referrer";
      s.addEventListener("load", function () {
        loading = null;
        if (typeof window.html2canvas === "function") resolve();
        else {
          s.remove();
          reject(new Error("html2canvas failed to load"));
        }
      });
      s.addEventListener("error", function (err) {
        s.remove();
        loading = null;
        reject(err);
      });
      document.head.appendChild(s);
    });
    return loading;
  }

  /**
   * Cuts the zigzag of the ticket's top and bottom edges out of a saved
   * image, as the page shows them.
   *
   * @param {!HTMLCanvasElement} canvas The image.
   * @param {number} scale Its pixels for each pixel of the page.
   */
  function tearEdges(canvas, scale) {
    var g = canvas.getContext("2d");
    var w = canvas.width;
    var tooth = TEAR.TOOTH_PX * scale;
    var deep = TEAR.DEPTH_PX * scale;
    // html2canvas leaves its own scale and page offset on the context; the
    // cut is in canvas pixels.
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "destination-out";
    g.beginPath();
    for (let x = 0; x < w; x += tooth) {
      g.moveTo(x, 0);
      g.lineTo(x + tooth / 2, deep);
      g.lineTo(x + tooth, 0);
      g.moveTo(x, canvas.height);
      g.lineTo(x + tooth / 2, canvas.height - deep);
      g.lineTo(x + tooth, canvas.height);
    }
    g.fill();
    g.globalCompositeOperation = "source-over";
  }

  /**
   * Triggers a file download for a PNG URL.
   *
   * @param {string} href Blob or data URL.
   * @param {string} name The file name, without its extension.
   */
  function triggerDownload(href, name) {
    var a = document.createElement("a");
    a.download = name + ".png";
    a.href = href;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  /**
   * Makes the browser download a canvas as a PNG using async `toBlob` and an
   * object URL when available.
   *
   * @param {!HTMLCanvasElement} canvas The image.
   * @param {string} name The file name, without its extension.
   * @return {!Promise<void>} Settles once the download starts.
   */
  function download(canvas, name) {
    if (typeof canvas.toBlob !== "function") {
      triggerDownload(canvas.toDataURL("image/png"), name);
      return Promise.resolve();
    }
    return new Promise(function (resolve) {
      canvas.toBlob(function (blob) {
        if (!blob) {
          triggerDownload(canvas.toDataURL("image/png"), name);
          resolve();
          return;
        }
        var url = URL.createObjectURL(blob);
        triggerDownload(url, name);
        setTimeout(function () {
          URL.revokeObjectURL(url);
        }, KEEP_URL_MS);
        resolve();
      }, "image/png");
    });
  }

  /**
   * Saves a part of the page as an image.
   *
   * @param {!Element} node The part, the ticket.
   * @param {string=} name The file name; "registration" when absent.
   * @return {!Promise} Settles when the image is saved or fails.
   */
  async function saveImage(node, name) {
    if (!window.html2canvas) await loadScript(HTML2CANVAS_URL);
    var cs = getComputedStyle(document.body);
    var canvas = await window.html2canvas(node, {
      backgroundColor: cs.backgroundColor,
      scale: IMAGE_SCALE,
      useCORS: true,
      onclone: still,
    });
    tearEdges(canvas, IMAGE_SCALE);
    await download(canvas, name || "registration");
  }

  /**
   * Stops the motion in the copy of the page the image is drawn from, so
   * its hands and slice are drawn where they stop.
   *
   * @param {!Document} doc The copy.
   */
  function still(doc) {
    doc.documentElement.classList.add("still");
  }

  T.saveImage = saveImage;
})(window.App);
