/**
 * In-memory Apps Script world for tests.
 *
 * Loads the real bundled backend into a vm context next to fake versions of
 * SpreadsheetApp, DriveApp, LockService, CacheService, PropertiesService,
 * MailApp, Utilities and friends, so the whole platform can be exercised
 * (create form, submit, edit with key, book slots, print views) without Google.
 */
const vm = require("node:vm");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { bundleSource, rawBundleSource } = require("../../scripts/build/bundle-backend.js");

let cachedRawBackend = null;
let cachedMinBackend = null;
function compiledBackend(minified) {
  if (minified) {
    if (!cachedMinBackend) {
      cachedMinBackend = new vm.Script(bundleSource().code, { filename: "Code.min.gs" });
    }
    return cachedMinBackend;
  }
  if (!cachedRawBackend) {
    cachedRawBackend = new vm.Script(rawBundleSource().code, { filename: "Code.gs" });
  }
  return cachedRawBackend;
}

/* ── Spreadsheet ─────────────────────────────────────────────── */

const RANGE_FORMAT_METHODS = new Set([
  "setBackground",
  "setBackgrounds",
  "setFontWeight",
  "setFontColor",
  "setFontFamily",
  "setFontSize",
  "setVerticalAlignment",
  "setHorizontalAlignment",
  "setWrapStrategy",
  "setNumberFormat",
  "setBorder",
  "applyRowBanding",
  "merge",
  "breakApart",
]);

const SHEET_FORMAT_METHODS = new Set([
  "setFrozenRows",
  "setColumnWidth",
  "setRowHeight",
  "setRowHeights",
]);

const CACHE_MAX_KEY_CHARS = 250;
const CACHE_MAX_VALUE_BYTES = 100 * 1024;
const CACHE_MAX_TTL_SECONDS = 21600;
const CACHE_DEFAULT_TTL_SECONDS = 600;
const PROP_MAX_VALUE_BYTES = 9 * 1024;
const PROP_MAX_TOTAL_BYTES = 500 * 1024;

function createMetrics() {
  return {
    openById: 0,
    getValues: 0,
    setValues: 0,
    setValue: 0,
    setFormula: 0,
    setFormulas: 0,
    formatOps: 0,
    deleteRow: 0,
    deleteRows: 0,
    lockWait: 0,
    lockHoldOps: 0,
    propsGet: 0,
    propsGetAll: 0,
    cacheGet: 0,
    cachePut: 0,
    cacheRemove: 0,
    tzGet: 0,
    triggersGet: 0,
  };
}

function shiftCellMap(map, startRow, howMany) {
  const endRow = startRow + howMany - 1;
  const next = new Map();
  for (const [k, v] of map) {
    const [r, c] = k.split(",").map(Number);
    if (r >= startRow && r <= endRow) continue;
    next.set(`${r > endRow ? r - howMany : r},${c}`, v);
  }
  return next;
}

function colFromLetters(letters) {
  let col = 0;
  for (const ch of letters.toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return col;
}

function parseA1Range(a1) {
  const text = String(a1 || "").trim();
  const body = text.includes("!") ? text.slice(text.lastIndexOf("!") + 1) : text;
  const m = /^\$?([A-Za-z]+)\$?(\d+)(?::\$?([A-Za-z]+)\$?(\d+))?$/.exec(body);
  if (!m) throw new Error(`Invalid A1 range: "${a1}"`);
  const c1 = colFromLetters(m[1]);
  const r1 = Number(m[2]);
  const c2 = m[3] ? colFromLetters(m[3]) : c1;
  const r2 = m[4] ? Number(m[4]) : r1;
  if (r1 < 1 || r2 < 1 || c1 < 1 || c2 < 1) throw new Error(`Invalid A1 range: "${a1}"`);
  const r = Math.min(r1, r2);
  const c = Math.min(c1, c2);
  return { r, c, nr: Math.abs(r2 - r1) + 1, nc: Math.abs(c2 - c1) + 1 };
}

class MockRange {
  constructor(sheet, r, c, nr, nc) {
    this.sheet = sheet;
    this.r = r;
    this.c = c;
    this.nr = nr;
    this.nc = nc;
    this.proxy = new Proxy(this, {
      get: (t, p) => {
        if (p in t) return typeof t[p] === "function" ? t[p].bind(t) : t[p];
        return (..._a) => {
          if (RANGE_FORMAT_METHODS.has(p)) t.sheet.ss.world.bumpMetric("formatOps");
          return t.proxy;
        };
      },
    });
  }
  readGrid() {
    const out = [];
    for (let i = 0; i < this.nr; i++) {
      const row = [];
      for (let j = 0; j < this.nc; j++) row.push(this.sheet.get(this.r + i, this.c + j));
      out.push(row);
    }
    return out;
  }
  getValues() {
    this.sheet.ss.world.bumpMetric("getValues");
    return this.readGrid();
  }
  getDisplayValues() {
    this.sheet.ss.world.bumpMetric("getValues");
    return this.readGrid();
  }
  getValue() {
    this.sheet.ss.world.bumpMetric("getValues");
    return this.sheet.get(this.r, this.c);
  }
  setValues(vals) {
    this.sheet.ss.world.bumpMetric("setValues");
    for (let i = 0; i < vals.length; i++)
      for (let j = 0; j < vals[i].length; j++) this.sheet.set(this.r + i, this.c + j, vals[i][j]);
    return this.proxy;
  }
  setValue(v) {
    this.sheet.ss.world.bumpMetric("setValue");
    for (let i = 0; i < this.nr; i++)
      for (let j = 0; j < this.nc; j++) this.sheet.set(this.r + i, this.c + j, v);
    return this.proxy;
  }
  setFormula(f) {
    this.sheet.ss.world.bumpMetric("setFormula");
    for (let i = 0; i < this.nr; i++)
      for (let j = 0; j < this.nc; j++) this.sheet.set(this.r + i, this.c + j, f);
    return this.proxy;
  }
  setFormulas(arr) {
    this.sheet.ss.world.bumpMetric("setFormulas");
    for (let i = 0; i < arr.length; i++)
      for (let j = 0; j < arr[i].length; j++) this.sheet.set(this.r + i, this.c + j, arr[i][j]);
    return this.proxy;
  }
  setBackground(color) {
    this.sheet.ss.world.bumpMetric("formatOps");
    for (let i = 0; i < this.nr; i++)
      for (let j = 0; j < this.nc; j++)
        this.sheet.backgrounds.set(`${this.r + i},${this.c + j}`, color);
    return this.proxy;
  }
  setBackgrounds(arr) {
    this.sheet.ss.world.bumpMetric("formatOps");
    for (let i = 0; i < arr.length; i++)
      for (let j = 0; j < arr[i].length; j++)
        this.sheet.backgrounds.set(`${this.r + i},${this.c + j}`, arr[i][j]);
    return this.proxy;
  }
  getBackground() {
    return this.sheet.backgrounds.get(`${this.r},${this.c}`) || "#ffffff";
  }
  /**
   * Alternating colours over this range. The colours are kept so a test can
   * read them.
   */
  applyRowBanding() {
    this.sheet.ss.world.bumpMetric("formatOps");
    const sheet = this.sheet,
      range = this.proxy;
    const band = {
      getRange: () => range,
      remove: () => {
        sheet.bandings = sheet.bandings.filter((b) => b !== band);
      },
    };
    for (const part of ["HeaderRow", "FirstRow", "SecondRow"])
      band["set" + part + "Color"] = (color) => {
        band[part] = color;
        return band;
      };
    sheet.bandings.push(band);
    return band;
  }
  setNumberFormat(f) {
    this.sheet.ss.world.bumpMetric("formatOps");
    for (let i = 0; i < this.nr; i++)
      for (let j = 0; j < this.nc; j++) this.sheet.formats.set(`${this.r + i},${this.c + j}`, f);
    return this.proxy;
  }
  recordBorder(top, left, bottom, right, vertical, horizontal, color, style) {
    this.sheet.borders.push({
      r: this.r,
      c: this.c,
      nr: this.nr,
      nc: this.nc,
      top,
      left,
      bottom,
      right,
      vertical,
      horizontal,
      color,
      style,
    });
  }
  setBorder(top, left, bottom, right, vertical, horizontal, color, style) {
    this.sheet.ss.world.bumpMetric("formatOps");
    this.recordBorder(top, left, bottom, right, vertical, horizontal, color, style);
    return this.proxy;
  }
  clear() {
    return this.clearContent();
  }
  clearContent() {
    this.sheet.invalidateRegistryCache();
    for (let i = 0; i < this.nr; i++)
      for (let j = 0; j < this.nc; j++) this.sheet.cells.delete(`${this.r + i},${this.c + j}`);
    return this.proxy;
  }
  getRow() {
    return this.r;
  }
  getColumn() {
    return this.c;
  }
  getNumRows() {
    return this.nr;
  }
  getNumColumns() {
    return this.nc;
  }
  getSheet() {
    return this.sheet.proxy;
  }
}

class MockRangeList {
  constructor(sheet, a1Notations) {
    if (!Array.isArray(a1Notations) || !a1Notations.length) {
      throw new Error("The range list cannot be empty.");
    }
    this.sheet = sheet;
    this.a1Notations = a1Notations.map(String);
    this.ranges = this.a1Notations.map((a1) => {
      const { r, c, nr, nc } = parseA1Range(a1);
      return new MockRange(sheet, r, c, nr, nc);
    });
    this.proxy = new Proxy(this, {
      get: (t, p) => {
        if (p in t) return typeof t[p] === "function" ? t[p].bind(t) : t[p];
        return (..._a) => {
          if (RANGE_FORMAT_METHODS.has(p)) t.sheet.ss.world.bumpMetric("formatOps");
          return t.proxy;
        };
      },
    });
  }
  getRanges() {
    return this.ranges.map((r) => r.proxy);
  }
  setBorder(top, left, bottom, right, vertical, horizontal, color, style) {
    this.sheet.ss.world.bumpMetric("formatOps");
    for (const range of this.ranges) {
      range.recordBorder(top, left, bottom, right, vertical, horizontal, color, style);
    }
    return this.proxy;
  }
}

class MockSheet {
  constructor(ss, name, id) {
    this.ss = ss;
    this.name = name;
    this.id = id;
    this.cells = new Map();
    this.formats = new Map();
    this.hidden = false;
    this.backgrounds = new Map();
    this.widths = new Map();
    this.bandings = [];
    this.borders = [];
    this.frozenRows = 0;
    this.proxy = new Proxy(this, {
      get: (t, p) => {
        if (p in t) return typeof t[p] === "function" ? t[p].bind(t) : t[p];
        return (..._a) => {
          if (SHEET_FORMAT_METHODS.has(p)) t.ss.world.bumpMetric("formatOps");
          return t.proxy;
        };
      },
    });
  }
  get(r, c) {
    const v = this.cells.get(`${r},${c}`);
    return v === undefined ? "" : v;
  }
  set(r, c, v) {
    this.noteWrite();
    this.invalidateRegistryCache();
    if (v === "" || v === null || v === undefined) this.cells.delete(`${r},${c}`);
    else this.cells.set(`${r},${c}`, v);
  }
  /**
   * Mirrors the Apps Script `onEdit` trigger: direct edits to the registry
   * spreadsheet outside backend calls clear `sc:*` script-cache entries.
   */
  invalidateRegistryCache() {
    const w = this.ss.world;
    if (this.ss !== w.registry || w.inScript) return;
    for (const key of w.cache.keys()) {
      if (key.startsWith("sc:")) w.cache.delete(key);
    }
  }
  /**
   * A write to the registry while no request holds the lock is recorded, so a
   * test can require there are none.
   */
  noteWrite() {
    const w = this.ss.world;
    if (w.watchLocks && this.ss === w.registry && !w.lock.held) w.unlockedWrites.push(this.name);
  }
  getBandings() {
    return this.bandings.slice();
  }
  setColumnWidth(c, w) {
    this.ss.world.bumpMetric("formatOps");
    this.widths.set(c, w);
    return this.proxy;
  }
  setFrozenRows(n) {
    this.ss.world.bumpMetric("formatOps");
    this.frozenRows = n;
    return this.proxy;
  }
  getName() {
    return this.name;
  }
  setName(n) {
    this.name = n;
    return this.proxy;
  }
  getSheetId() {
    return this.id;
  }
  getParent() {
    return this.ss.proxy;
  }
  getLastRow() {
    let m = 0;
    for (const k of this.cells.keys()) m = Math.max(m, +k.split(",")[0]);
    return m;
  }
  getLastColumn() {
    let m = 0;
    for (const k of this.cells.keys()) m = Math.max(m, +k.split(",")[1]);
    return m;
  }
  getMaxRows() {
    return Math.max(1000, this.getLastRow());
  }
  getMaxColumns() {
    return Math.max(26, this.getLastColumn());
  }
  getRange(r, c, nr, nc) {
    return new MockRange(this, r, c, nr || 1, nc || 1).proxy;
  }
  getRangeList(a1Notations) {
    return new MockRangeList(this, a1Notations).proxy;
  }
  getDataRange() {
    return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn()));
  }
  appendRow(arr) {
    const r = this.getLastRow() + 1;
    arr.forEach((v, j) => {
      this.set(r, j + 1, v);
    });
    return this.proxy;
  }
  deleteRow(n) {
    this.noteWrite();
    this.invalidateRegistryCache();
    this.ss.world.bumpMetric("deleteRow");
    this.cells = shiftCellMap(this.cells, n, 1);
    this.formats = shiftCellMap(this.formats, n, 1);
    this.backgrounds = shiftCellMap(this.backgrounds, n, 1);
    return this.proxy;
  }
  deleteRows(rowPosition, howMany) {
    if (!(rowPosition >= 1)) throw new Error("Starting row is out of bounds.");
    if (!(howMany >= 1)) throw new Error("The number of rows in the range must be at least 1.");
    this.noteWrite();
    this.invalidateRegistryCache();
    this.ss.world.bumpMetric("deleteRows");
    this.cells = shiftCellMap(this.cells, rowPosition, howMany);
    this.formats = shiftCellMap(this.formats, rowPosition, howMany);
    this.backgrounds = shiftCellMap(this.backgrounds, rowPosition, howMany);
    return this.proxy;
  }
  clear() {
    this.invalidateRegistryCache();
    this.cells.clear();
    this.borders = [];
    return this.proxy;
  }
  clearContents() {
    this.invalidateRegistryCache();
    this.cells.clear();
    return this.proxy;
  }
  hideSheet() {
    this.hidden = true;
    return this.proxy;
  }
  rows() {
    const out = [];
    const lastCol = this.getLastColumn();
    for (let r = 1; r <= this.getLastRow(); r++) {
      const row = [];
      for (let c = 1; c <= lastCol; c++) row.push(this.get(r, c));
      out.push(row);
    }
    return out;
  }
}

class MockSpreadsheet {
  constructor(world, id, name) {
    this.world = world;
    this.id = id;
    this.name = name;
    this.sheets = [];
    this.nextSheetId = 1;
    this.proxy = new Proxy(this, {
      get: (t, p) =>
        p in t ? (typeof t[p] === "function" ? t[p].bind(t) : t[p]) : (..._a) => t.proxy,
    });
    this.insertSheet("Sheet1");
  }
  getId() {
    return this.id;
  }
  getName() {
    return this.name;
  }
  getUrl() {
    return `https://docs.google.com/spreadsheets/d/${this.id}/edit`;
  }
  getSheets() {
    return this.sheets.map((s) => s.proxy);
  }
  getSheetByName(n) {
    const s = this.sheets.find((x) => x.name === n);
    return s ? s.proxy : null;
  }
  insertSheet(name) {
    if (this.sheets.some((s) => s.name === name))
      throw new Error(`A sheet with the name "${name}" already exists.`);
    const s = new MockSheet(this, name, this.nextSheetId++);
    this.sheets.push(s);
    return s.proxy;
  }
  deleteSheet(sheet) {
    this.sheets = this.sheets.filter((s) => s.proxy !== sheet && s !== sheet);
    return this.proxy;
  }
  rename(n) {
    this.name = n;
  }
}

/* ── World ───────────────────────────────────────────────────── */

/**
 * A small repeatable random source (mulberry32): the same seed gives the same
 * numbers.
 */
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createWorld(options = {}) {
  const world = {
    nowMs: options.now || Date.parse("2027-09-01T10:00:00Z"),
    spreadsheets: new Map(),
    props: new Map(),
    cache: new Map(),
    mail: [],
    triggers: [],
    // The script lock: `busy` makes the next wait time out, `beforeLock` runs
    // once just before a lock is taken.
    lock: { held: false, busy: false },
    unlockedWrites: [],
    watchLocks: false,
    beforeLock: null,
    drive: {
      access: new Map(),
      missing: new Set(),
      folders: new Map(),
      files: new Map(),
      trashed: new Set(),
    },
    logs: [],
    inScript: 0,
    flushCount: 0,
    metrics: createMetrics(),
  };
  world.resetMetrics = () => {
    world.metrics = createMetrics();
  };
  world.bumpMetric = (name) => {
    if (name) world.metrics[name]++;
    if (world.lock.held) world.metrics.lockHoldOps++;
  };
  const checkPropWrite = (entries, deleteAllOthers) => {
    const next = deleteAllOthers ? new Map() : new Map(world.props);
    for (const [k, raw] of entries) {
      const v = String(raw);
      if (Buffer.byteLength(v, "utf8") > PROP_MAX_VALUE_BYTES) {
        throw new Error(`Argument too large: value (max ${PROP_MAX_VALUE_BYTES} bytes)`);
      }
      next.set(String(k), v);
    }
    let total = 0;
    for (const [k, v] of next) {
      total += Buffer.byteLength(k, "utf8") + Buffer.byteLength(v, "utf8");
    }
    if (total > PROP_MAX_TOTAL_BYTES) {
      throw new Error(`Exceeded maximum property store size (${PROP_MAX_TOTAL_BYTES} bytes)`);
    }
    return next;
  };
  const checkCacheEntry = (k, raw) => {
    const key = String(k);
    const val = String(raw);
    if (key.length > CACHE_MAX_KEY_CHARS) {
      throw new Error(`Argument too large: key (max ${CACHE_MAX_KEY_CHARS} characters)`);
    }
    if (Buffer.byteLength(val, "utf8") > CACHE_MAX_VALUE_BYTES) {
      throw new Error(`Argument too large: value (max ${CACHE_MAX_VALUE_BYTES} bytes)`);
    }
    return [key, val];
  };
  const resolveCacheTtl = (ttl) => {
    if (ttl === undefined || ttl === null) return CACHE_DEFAULT_TTL_SECONDS;
    const seconds = Number(ttl);
    if (!(seconds >= 1) || seconds > CACHE_MAX_TTL_SECONDS) {
      throw new Error(`Invalid argument: expirationInSeconds (max ${CACHE_MAX_TTL_SECONDS})`);
    }
    return seconds;
  };
  // With `options.seed`, ids, uuids and Math.random repeat from run to run, so
  // stored data can be compared whole.
  const seeded = options.seed === undefined ? null : seededRandom(options.seed);
  const randomBytes = (n) =>
    seeded
      ? Buffer.from(Array.from({ length: n }, () => Math.floor(seeded() * 256)))
      : crypto.randomBytes(n);
  if (seeded) world.random = seeded;
  const uid = () => randomBytes(16).toString("hex");
  const uuidOf = () => {
    if (!seeded) return crypto.randomUUID();
    const hex = randomBytes(16).toString("hex");
    return [
      hex.slice(0, 8),
      hex.slice(8, 12),
      hex.slice(12, 16),
      hex.slice(16, 20),
      hex.slice(20),
    ].join("-");
  };

  const createSs = (name) => {
    const ss = new MockSpreadsheet(world, uid(), name);
    world.spreadsheets.set(ss.id, ss);
    world.drive.files.set(ss.id, { name, isSheet: true });
    return ss;
  };
  world.registry = createSs("Forms Registry");

  // Blobs hold real bytes, so a zip or a workbook the backend builds can be
  // opened in a test.
  class MockBlob {
    constructor(bytes, type, name) {
      this.buf = Buffer.from(bytes == null ? "" : bytes);
      this.type = type || "";
      this.name = name || "";
      this.data = bytes;
    }
    getBytes() {
      return Array.from(this.buf, (b) => (b > 127 ? b - 256 : b));
    }
    getName() {
      return this.name;
    }
    setName(n) {
      this.name = n;
      return this;
    }
    getContentType() {
      return this.type;
    }
    setContentType(t) {
      this.type = t;
      return this;
    }
    getDataAsString() {
      return this.buf.toString("utf8");
    }
    copyBlob() {
      return new MockBlob(this.buf, this.type, this.name);
    }
  }
  const toBuf = (v) =>
    Buffer.isBuffer(v)
      ? v
      : Array.isArray(v)
        ? Buffer.from(v.map((b) => (b + 256) % 256))
        : Buffer.from(String(v == null ? "" : v), "utf8");
  /** A plain zip (stored, not compressed) with UTF-8 names. */
  function zipOf(blobs, name) {
    const parts = [],
      central = [];
    let offset = 0;
    blobs.forEach((b) => {
      const data = b.buf,
        fname = Buffer.from(b.name, "utf8"),
        crc = zlib.crc32(data);
      const head = Buffer.alloc(30);
      head.writeUInt32LE(0x04034b50, 0);
      head.writeUInt16LE(20, 4);
      head.writeUInt16LE(0x0800, 6);
      head.writeUInt16LE(0, 8);
      head.writeUInt32LE(crc >>> 0, 14);
      head.writeUInt32LE(data.length, 18);
      head.writeUInt32LE(data.length, 22);
      head.writeUInt16LE(fname.length, 26);
      const dir = Buffer.alloc(46);
      dir.writeUInt32LE(0x02014b50, 0);
      dir.writeUInt16LE(20, 4);
      dir.writeUInt16LE(20, 6);
      dir.writeUInt16LE(0x0800, 8);
      dir.writeUInt32LE(crc >>> 0, 16);
      dir.writeUInt32LE(data.length, 20);
      dir.writeUInt32LE(data.length, 24);
      dir.writeUInt16LE(fname.length, 28);
      dir.writeUInt32LE(offset, 42);
      parts.push(head, fname, data);
      central.push(dir, fname);
      offset += 30 + fname.length + data.length;
    });
    const cd = Buffer.concat(central),
      end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(blobs.length, 8);
    end.writeUInt16LE(blobs.length, 10);
    end.writeUInt32LE(cd.length, 12);
    end.writeUInt32LE(offset, 16);
    return new MockBlob(
      Buffer.concat(parts.concat([cd, end])),
      "application/zip",
      name || "archive.zip",
    );
  }
  world.MockBlob = MockBlob;
  /**
   * Puts a file in pretend Drive: { name, mime, bytes, parent }. Returns its
   * id.
   */
  world.drive.addFile = (o) => {
    const id = o.id || uid();
    world.drive.files.set(id, {
      name: o.name,
      mime: o.mime || "application/octet-stream",
      buf: toBuf(o.bytes || ""),
      parent: o.parent,
    });
    return id;
  };
  world.drive.addFolder = (o) => {
    const id = o.id || uid();
    world.drive.folders.set(id, { name: o.name, parent: o.parent });
    return id;
  };
  const iter = (list) => {
    let i = 0;
    return { hasNext: () => i < list.length, next: () => list[i++] };
  };

  const fileObj = (id) => ({
    getId: () => id,
    getName: () => world.drive.files.get(id)?.name || id,
    getMimeType: () => world.drive.files.get(id)?.mime || "application/octet-stream",
    getSize: () => (world.drive.files.get(id)?.buf || Buffer.alloc(0)).length,
    getUrl: () => `https://drive.google.com/file/d/${id}/view`,
    getSharingAccess: () => world.drive.access.get(id) || "ANYONE_WITH_LINK",
    moveTo: () => fileObj(id),
    setTrashed: (v) => {
      if (v) world.drive.trashed.add(id);
      else world.drive.trashed.delete(id);
      return fileObj(id);
    },
    isTrashed: () => world.drive.trashed.has(id),
    getBlob: () => {
      const f = world.drive.files.get(id) || {};
      return new MockBlob(f.buf || Buffer.alloc(0), f.mime, f.name || id);
    },
  });
  const folderObj = (id) => ({
    getId: () => id,
    getName: () => world.drive.folders.get(id).name,
    getSharingAccess: () => world.drive.access.get(id) || "ANYONE_WITH_LINK",
    getUrl: () => `https://drive.google.com/drive/folders/${id}`,
    setTrashed: (v) => {
      if (v) world.drive.trashed.add(id);
      else world.drive.trashed.delete(id);
      return folderObj(id);
    },
    createFolder: (name) => {
      const nid = uid();
      world.drive.folders.set(nid, { name, parent: id });
      return folderObj(nid);
    },
    getFoldersByName: (name) =>
      iter(
        [...world.drive.folders]
          .filter(
            ([fid, f]) =>
              f.name === name &&
              (f.parent === undefined || f.parent === id) &&
              !world.drive.trashed.has(fid),
          )
          .map(([fid]) => folderObj(fid)),
      ),
    getFolders: () =>
      iter(
        [...world.drive.folders]
          .filter(([fid, f]) => f.parent === id && !world.drive.trashed.has(fid))
          .map(([fid]) => folderObj(fid)),
      ),
    getFiles: () =>
      iter(
        [...world.drive.files]
          .filter(([fid, f]) => f.parent === id && !world.drive.trashed.has(fid))
          .map(([fid]) => fileObj(fid)),
      ),
    getFilesByName: (name) =>
      iter(
        [...world.drive.files]
          .filter(([fid, f]) => f.name === name && f.parent === id && !world.drive.trashed.has(fid))
          .map(([fid]) => fileObj(fid)),
      ),
    createFile: (blobOrName) => {
      const nid = uid();
      const blob = blobOrName instanceof MockBlob ? blobOrName : null;
      world.drive.files.set(nid, {
        name: blobOrName?.name || String(blobOrName),
        mime: blob ? blob.type : "",
        buf: blob ? blob.buf : Buffer.alloc(0),
        parent: id,
      });
      return fileObj(nid);
    },
  });

  const sandbox = {
    console,
    Logger: { log: (m) => world.logs.push(String(m)) },
    SpreadsheetApp: {
      getActive: () => world.registry.proxy,
      getActiveSpreadsheet: () => world.registry.proxy,
      openById: (id) => {
        world.bumpMetric("openById");
        const s = world.spreadsheets.get(id);
        if (!s) throw new Error("No spreadsheet " + id);
        return s.proxy;
      },
      create: (name) => createSs(name).proxy,
      flush: () => {
        world.flushCount++;
      },
      BorderStyle: {
        SOLID: "SOLID",
        SOLID_MEDIUM: "SOLID_MEDIUM",
        SOLID_THICK: "SOLID_THICK",
      },
      BandingTheme: { LIGHT_GREY: "LIGHT_GREY" },
      WrapStrategy: { CLIP: "CLIP", WRAP: "WRAP", OVERFLOW: "OVERFLOW" },
      getUi: () => {
        throw new Error("UI not available in tests");
      },
    },
    DriveApp: {
      getRootFolder: () => folderObj("root"),
      createFolder: (name) => {
        const id = uid();
        world.drive.folders.set(id, { name });
        return folderObj(id);
      },
      getFoldersByName: (name) => folderObj("root").getFoldersByName(name),
      getFolderById: (id) => {
        if (world.drive.missing.has(id))
          throw new Error("No item with the given ID could be found");
        if (!world.drive.folders.has(id)) world.drive.folders.set(id, { name: id });
        return folderObj(id);
      },
      getFileById: (id) => {
        if (world.drive.missing.has(id))
          throw new Error("No item with the given ID could be found");
        if (!world.drive.files.has(id)) world.drive.files.set(id, { name: id });
        return fileObj(id);
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => {
          world.bumpMetric("propsGet");
          return world.props.has(k) ? world.props.get(k) : null;
        },
        setProperty(k, v) {
          const next = checkPropWrite([[k, v]], false);
          world.bumpMetric(null);
          world.props.clear();
          for (const [nk, nv] of next) world.props.set(nk, nv);
          return this;
        },
        setProperties(o, deleteAllOthers) {
          const next = checkPropWrite(Object.entries(o || {}), !!deleteAllOthers);
          world.bumpMetric(null);
          world.props.clear();
          for (const [nk, nv] of next) world.props.set(nk, nv);
          return this;
        },
        deleteProperty(k) {
          world.bumpMetric(null);
          world.props.delete(k);
          return this;
        },
        getProperties: () => {
          world.bumpMetric("propsGetAll");
          return Object.fromEntries(world.props);
        },
      }),
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => {
          world.bumpMetric("cacheGet");
          const e = world.cache.get(k);
          return e && e.until > world.nowMs ? e.v : null;
        },
        getAll: (keys) => {
          world.bumpMetric("cacheGet");
          const out = {};
          for (const k of keys || []) {
            const e = world.cache.get(k);
            if (e && e.until > world.nowMs) out[k] = e.v;
          }
          return out;
        },
        put: (k, v, ttl) => {
          const [key, val] = checkCacheEntry(k, v);
          const seconds = resolveCacheTtl(ttl);
          world.bumpMetric("cachePut");
          world.cache.set(key, {
            v: val,
            until: world.nowMs + seconds * 1000,
          });
        },
        putAll: (map, ttl) => {
          const seconds = resolveCacheTtl(ttl);
          const entries = Object.entries(map || {}).map(([k, v]) => checkCacheEntry(k, v));
          world.bumpMetric("cachePut");
          const until = world.nowMs + seconds * 1000;
          for (const [key, val] of entries) world.cache.set(key, { v: val, until });
        },
        remove: (k) => {
          world.bumpMetric("cacheRemove");
          world.cache.delete(k);
        },
        removeAll: (keys) => {
          world.bumpMetric("cacheRemove");
          for (const k of keys || []) world.cache.delete(k);
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => {
          world.metrics.lockWait++;
          if (world.beforeLock) {
            const between = world.beforeLock;
            world.beforeLock = null;
            const savedDepth = world.inScript;
            world.inScript = 0;
            try {
              between();
            } finally {
              world.inScript = savedDepth;
            }
          }
          if (world.lock.busy)
            throw new Error("Lock timeout: another process was holding the lock for too long.");
          world.lock.held = true;
        },
        tryLock: () => {
          if (world.lock.busy) return false;
          world.lock.held = true;
          return true;
        },
        releaseLock: () => {
          world.lock.held = false;
        },
        hasLock: () => world.lock.held,
      }),
    },
    MailApp: {
      sendEmail: (a, b, c) =>
        world.mail.push(typeof a === "object" ? a : { to: a, subject: b, body: c }),
    },
    Session: {
      getScriptTimeZone: () => {
        world.bumpMetric("tzGet");
        return "Africa/Cairo";
      },
      getEffectiveUser: () => ({ getEmail: () => "owner@example.com" }),
      getActiveUser: () => ({ getEmail: () => "owner@example.com" }),
    },
    ScriptApp: {
      getProjectTriggers: () => {
        world.bumpMetric("triggersGet");
        return world.triggers.map((t) => ({
          getHandlerFunction: () => t.fn,
          getUniqueId: () => t.id,
        }));
      },
      deleteTrigger: (trigger) => {
        world.triggers = world.triggers.filter((t) => t.id !== trigger.getUniqueId());
      },
      getOAuthToken: () => "test-token",
      newTrigger: (fn) => {
        // { fn, id, kind: 'after' or 'everyMinutes', arg: the delay or the
        // interval }
        const made = { fn, id: uid() };
        const chain = new Proxy(
          {},
          {
            get: (_t, p) =>
              p === "create"
                ? () => {
                    world.triggers.push(made);
                  }
                : (...a) => {
                    if (p !== "timeBased") {
                      made.kind = p;
                      made.arg = a[0];
                    }
                    return chain;
                  },
          },
        );
        return chain;
      },
    },
    UrlFetchApp: {
      fetch: (...a) => {
        if (!world.fetch) throw new Error("Network is not available in tests");
        return world.fetch(...a);
      },
    },
    ContentService: {
      MimeType: { JSON: "JSON" },
      createTextOutput: (text) => ({
        getContent: () => text,
        setMimeType() {
          return this;
        },
      }),
    },
    HtmlService: {
      createHtmlOutput: (h) => ({
        html: h,
        setWidth() {
          return this;
        },
        setHeight() {
          return this;
        },
      }),
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: "sha256", MD5: "md5" },
      getUuid: uuidOf,
      computeDigest: (algo, value) =>
        Array.from(crypto.createHash(algo).update(String(value), "utf8").digest()).map((b) =>
          b > 127 ? b - 256 : b,
        ),
      base64Encode: (v) => toBuf(v).toString("base64"),
      formatDate: (date, tz, pattern) => {
        const p = Object.fromEntries(
          new Intl.DateTimeFormat("en-CA", {
            timeZone: tz,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          })
            .formatToParts(date)
            .map((x) => [x.type, x.value]),
        );
        return pattern
          .replace("yyyy", p.year)
          .replace("MM", p.month)
          .replace("dd", p.day)
          .replace("HH", p.hour)
          .replace("mm", p.minute);
      },
      newBlob: (data, type, name) => new MockBlob(toBuf(data), type, name),
      zip: (blobs, name) => zipOf(blobs, name),
      sleep: () => {},
    },
  };

  // A controllable clock for everything inside the backend.
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...a) {
      if (a.length) super(...a);
      else super(world.nowMs);
    }
    static now() {
      return world.nowMs;
    }
  }
  sandbox.Date = FakeDate;
  sandbox.Math = Object.create(Math);
  sandbox.Math.random = () => (world.random ? world.random() : Math.random());

  const ctx = vm.createContext(sandbox);
  compiledBackend(Boolean(options.minified)).runInContext(ctx);

  world.ctx = ctx;
  world.setNow = (ms) => {
    world.nowMs = typeof ms === "string" ? Date.parse(ms) : ms;
  };
  world.advanceDays = (d) => {
    world.nowMs += d * 86400000;
  };

  /** Calls the web app entry point exactly like the browser does. */
  world.api = (body) => {
    world.inScript++;
    try {
      const out = vm.runInContext(
        "doPost",
        ctx,
      )({ postData: { contents: JSON.stringify(body), type: "text/plain" } });
      return JSON.parse(out.getContent());
    } finally {
      world.inScript--;
    }
  };
  world.call = (name, ...args) => {
    world.inScript++;
    try {
      return vm.runInContext(name, ctx)(...args);
    } finally {
      world.inScript--;
    }
  };
  /**
   * Fires every trigger that is booked now, as Google would when its time
   * comes. Returns how many ran.
   */
  world.runTriggers = () => {
    const due = world.triggers.slice();
    due.forEach((t) => {
      world.call(t.fn);
    });
    return due.length;
  };
  world.sheet = (ssId, name) => {
    const s = world.spreadsheets.get(ssId).getSheetByName(name);
    return s;
  };
  world.drive.setAccess = (id, a) => world.drive.access.set(id, a);
  world.drive.setFolderName = (id, name) => world.drive.folders.set(id, { name });
  return world;
}

module.exports = { createWorld };
