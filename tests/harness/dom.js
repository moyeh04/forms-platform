/**
 * Opens one of the real HTML pages in jsdom and wires its fetch() straight
 * to the in-memory Apps Script world, so browser code and backend code are
 * tested together exactly as a student would use them.
 */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM } = require("jsdom");
const { sourceOf } = require("../../scripts/build/site-map.js");

const root = path.resolve(__dirname, "..", "..");
const pageCache = new Map();

function scriptsOf(html) {
  return [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*><\/script>/g)].map((m) => m[1]);
}

function loadPageAssets(file) {
  let cached = pageCache.get(file);
  if (!cached) {
    const html = fs.readFileSync(path.join(root, sourceOf(file)), "utf8");
    const scripts = scriptsOf(html).map((src) => {
      const source = fs.readFileSync(path.join(root, sourceOf(src)), "utf8");
      return new vm.Script(source, { filename: src });
    });
    cached = { html, scripts };
    pageCache.set(file, cached);
  }
  return cached;
}

async function openPage(file, world, { query = "", hash = "", lang } = {}) {
  const { html, scripts } = loadPageAssets(file);
  const dom = new JSDOM(html, {
    url: `http://localhost/${file}${query}${hash}`,
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });
  const { window } = dom;
  window.__FORM_NO_AUTOSTART__ = true;
  window.__PAGE_NO_AUTOSTART__ = true;
  window.scrollTo = () => {};
  window.Element.prototype.scrollIntoView = () => {};
  if (window.HTMLDialogElement && !window.HTMLDialogElement.prototype.showModal) {
    window.HTMLDialogElement.prototype.showModal = function showModal() {
      this.open = true;
      this.setAttribute("open", "");
      if (this.returnValue === undefined) this.returnValue = "";
    };
    window.HTMLDialogElement.prototype.close = function close(value) {
      if (value !== undefined) this.returnValue = String(value);
      this.open = false;
      this.removeAttribute("open");
      this.dispatchEvent(new window.Event("close"));
    };
  }
  window.matchMedia =
    window.matchMedia ||
    (() => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }));
  window.fetch = async (_url, opts) => ({
    json: async () => world.api(JSON.parse(opts.body)),
  });
  window.print = () => {
    window.__printed = true;
  };
  if (lang) window.localStorage.setItem("fp_lang", lang);

  const vmCtx = dom.getInternalVMContext();
  for (const script of scripts) script.runInContext(vmCtx);
  window.APP_CONFIG.API_URL = "http://api.test/exec";
  return dom;
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const nextTurn = () => new Promise((r) => setImmediate(r));
async function settle(n = 6) {
  const half = Math.floor(n / 2);
  for (let i = 0; i < half; i++) await nextTurn();
  await tick(0);
  for (let i = half; i < n; i++) await nextTurn();
}

function helpers(window) {
  const doc = window.document;
  const $ = (s, el = doc) => el.querySelector(s);
  const $$ = (s, el = doc) => [...el.querySelectorAll(s)];
  const fire = (el, type) =>
    el.dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }));
  return {
    $,
    $$,
    fire,
    type(sel, value) {
      const el = typeof sel === "string" ? $(sel) : sel;
      if (!el) throw new Error("No element for " + sel);
      el.value = value;
      fire(el, "input");
      fire(el, "change");
      fire(el, "blur");
      return el;
    },
    pick(field, value) {
      const radio = $(`input[type=radio][name="${field}"][value="${value}"]`);
      if (radio) {
        radio.checked = true;
        fire(radio, "change");
        return radio;
      }
      const sel = $(`select[name="${field}"]`);
      if (!sel) throw new Error("No choice field " + field);
      sel.value = value;
      fire(sel, "change");
      return sel;
    },
    click(el) {
      if (typeof el === "string") el = $(el);
      if (!el) throw new Error("Nothing to click");
      el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    },
    clickText(text, scope = doc) {
      const el = $$("button, a", scope).find((b) => b.textContent.trim().includes(text));
      if (!el)
        throw new Error(
          "No button with text: " +
            text +
            " | have: " +
            $$("button", scope)
              .map((b) => b.textContent.trim())
              .join(" / "),
        );
      el.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true }));
    },
    submitForm() {
      const f = $("form");
      f.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    },
    text: () => doc.body.textContent.replace(/\s+/g, " ").trim(),
  };
}

module.exports = { openPage, helpers, settle, tick };
