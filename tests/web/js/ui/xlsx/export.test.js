/**
 * Unit tests for the zero-dependency client-side `.xlsx` exporter
 * (`xlsx-zip.js`, `xlsx-styles.js`, `xlsx-writer.js`, `export-xlsx-marks.js`,
 * `export-xlsx.js`): binary PK ZIP & CRC-32 verification, OOXML structure,
 * editorial styling, formula/XML security, and strict hidden-column privacy.
 */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");

const ROOT = path.resolve(__dirname, "../../../../..");

function loadXlsxRuntime() {
  const ctx = {
    window: null,
    TextEncoder,
    Uint8Array,
    Uint32Array,
    DataView,
    ArrayBuffer,
    URL,
    Blob,
    setTimeout,
    MarkScope: { TEAM: "team", INDIVIDUAL: "individual" },
    FormMetadata: {
      display: (f) => (f.term ? [{ value: f.term }] : []),
    },
    Rules: {
      formatSlotLabel: (_row, time) => String(time || ""),
    },
  };
  ctx.window = ctx;
  ctx.App = {
    ui: {
      safeHref: (raw) => {
        const s = String(raw || "").trim();
        return /^https?:\/\//i.test(s) ? s : "";
      },
      toast: () => {},
      h: () => ({ click() {}, remove() {} }),
    },
  };
  const files = [
    "web/js/ui/xlsx/zip.js",
    "web/js/ui/xlsx/styles.js",
    "web/js/ui/xlsx/writer.js",
    "web/js/ui/xlsx/marks.js",
    "web/js/ui/xlsx/export.js",
  ];
  const vmCtx = vm.createContext(ctx);
  for (const rel of files) {
    const code = fs.readFileSync(path.join(ROOT, rel), "utf8");
    new vm.Script(code, { filename: rel }).runInContext(vmCtx);
  }
  return ctx.App;
}

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Parses an uncompressed (store-mode) ZIP byte buffer and validates signatures + CRC-32. */
function parseZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  const entries = new Map();
  let off = 0;
  while (off + 4 <= bytes.length && view.getUint32(off, true) === 0x04034b50) {
    const method = view.getUint16(off + 8, true);
    assert.equal(method, 0, "store compression method");
    const expectedCrc = view.getUint32(off + 14, true);
    const compSize = view.getUint32(off + 18, true);
    const uncompSize = view.getUint32(off + 22, true);
    assert.equal(compSize, uncompSize);
    const nameLen = view.getUint16(off + 26, true);
    const extraLen = view.getUint16(off + 28, true);
    const name = dec.decode(bytes.subarray(off + 30, off + 30 + nameLen));
    const start = off + 30 + nameLen + extraLen;
    const data = bytes.subarray(start, start + compSize);
    assert.equal(crc32(data), expectedCrc, `CRC-32 matches for ${name}`);
    entries.set(name, dec.decode(data));
    off = start + compSize;
  }
  let cdCount = 0;
  while (off + 4 <= bytes.length && view.getUint32(off, true) === 0x02014b50) {
    const nameLen = view.getUint16(off + 28, true);
    const extraLen = view.getUint16(off + 30, true);
    const commentLen = view.getUint16(off + 32, true);
    cdCount += 1;
    off += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(cdCount, entries.size, "central directory entry count matches local files");
  assert.equal(view.getUint32(off, true), 0x06054b50, "EOCD signature present");
  assert.equal(view.getUint16(off + 10, true), entries.size, "EOCD total entry count matches");
  return entries;
}

function sampleMarksDoc(overrides = {}) {
  return {
    form: { slug: "defense-w11", title: "Defense Slots", term: "Fall 2027" },
    kind: "reservation",
    viewText: "All days",
    showMarks: true,
    includeOverview: false,
    columns: [
      { id: "time", label: "Time" },
      { id: "name", label: "Team leader" },
      { id: "code", label: "Code" },
      { id: "section", label: "Section" },
      { id: "phone", label: "Phone" },
      { id: "email", label: "Email" },
      { id: "title", label: "Project" },
      { id: "mark", label: "Mark" },
    ],
    items: [
      {
        dayId: "sun",
        dayLabel: "Sunday",
        date: "2027-11-14",
        time: "12:30 PM - 12:50 PM",
        name: "أحمد علي",
        code: "4230001",
        section: "4C-TH1",
        phone: "01012345678",
        email: "lead@example.com",
        title: "Bridge Monitor",
        titleLink: "https://drive.google.com/file/d/abc/view",
        mark: {
          enabled: true,
          grandMax: 20,
          criteria: [
            { id: "demo", name: "Demo", scope: "team", max: 10 },
            { id: "qa", name: "Q&A", scope: "individual", max: 10 },
          ],
          team: { demo: 9 },
          members: [
            {
              name: "أحمد علي",
              code: "4230001",
              section: "4C-TH1",
              phone: "01012345678",
              email: "lead@example.com",
              leader: true,
              values: { qa: 8.5 },
              total: 17.5,
            },
            {
              name: "سارة حسن",
              code: "4230002",
              section: "4C-TH2",
              phone: "01112345678",
              email: "",
              leader: false,
              values: { qa: 9 },
              total: 18,
            },
          ],
        },
      },
      {
        dayId: "tue",
        dayLabel: "Tuesday",
        date: "2027-11-16",
        time: "1:00 PM - 1:20 PM",
        name: "عمر طارق",
        code: "4230003",
        section: "4C-TH3",
        phone: "01212345678",
        email: "omar@example.com",
        title: "Solar Tracker",
        titleLink: "",
        mark: {
          enabled: true,
          grandMax: 20,
          criteria: [
            { id: "demo", name: "Demo", scope: "team", max: 10 },
            { id: "qa", name: "Q&A", scope: "individual", max: 10 },
          ],
          team: { demo: 10 },
          members: [
            {
              name: "عمر طارق",
              code: "4230003",
              section: "4C-TH3",
              phone: "01212345678",
              email: "omar@example.com",
              leader: true,
              values: { qa: 9.5 },
              total: 19.5,
            },
          ],
        },
      },
    ],
    ...overrides,
  };
}

test("XLSX ZIP & XML integrity: PK headers, CRC-32, OOXML parts, palette, and merges", () => {
  const App = loadXlsxRuntime();
  const wb = App.exportXlsx.buildWorkbook(sampleMarksDoc());
  assert.equal(wb.filename, "defense-w11-marks.xlsx");
  assert.equal(wb.sheets.length, 1, "marks-only default produces 1 Marks sheet");

  const files = parseZip(wb.bytes);
  for (const name of [
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/workbook.xml",
    "xl/_rels/workbook.xml.rels",
    "xl/styles.xml",
    "xl/worksheets/sheet1.xml",
  ]) {
    assert.ok(files.has(name), `contains ${name}`);
  }

  const styles = files.get("xl/styles.xml");
  for (const color of ["FF2E5E58", "FFDCEAE4", "FFEEF5F1", "FFEFE3C8", "FFF9F3E5"]) {
    assert.ok(styles.includes(color), `styles.xml defines palette color ${color}`);
  }

  const sheet1 = files.get("xl/worksheets/sheet1.xml");
  assert.ok(sheet1.includes("<mergeCells"), "multi-member teams have merged cells");
  assert.ok(sheet1.includes("<v>17.5</v>"), "numeric scores written as numeric cells");
  assert.ok(sheet1.includes("<v>9</v>"), "team mark written as numeric cell");
  assert.ok(sheet1.includes("<cols>"), "auto column widths present");
  assert.ok(sheet1.includes('ySplit="3"'), "header row frozen");
  assert.ok(sheet1.includes("4C-TH1") && sheet1.includes("4C-TH2"), "Section column exported");
  assert.ok(sheet1.includes("★"), "leader star preserved");

  // Opting into booking overview produces 2 sheets: Marks + Bookings.
  const two = App.exportXlsx.buildWorkbook(sampleMarksDoc({ includeOverview: true }));
  assert.equal(two.filename, "defense-w11-marks-and-bookings.xlsx");
  assert.equal(two.sheets.length, 2);
  const twoFiles = parseZip(two.bytes);
  assert.ok(twoFiles.has("xl/worksheets/sheet2.xml"), "second Bookings worksheet present");
  assert.ok(twoFiles.get("xl/workbook.xml").includes('name="Bookings"'));
});

test("XLSX security: neutralizes formulas, escapes XML, and allows HTTP(S) links only", () => {
  const App = loadXlsxRuntime();
  const doc = sampleMarksDoc({
    selectedColumns: ["time", "name", "code", "title", "mark"],
    items: [
      {
        dayId: "sun",
        dayLabel: "Sunday",
        date: "2027-11-14",
        time: "12:30 PM",
        name: "=CMD() & <tag>",
        code: "+4230001",
        title: '-1+1 "quoted" <script>',
        titleLink: "javascript:alert(1)",
        mark: {
          enabled: true,
          grandMax: 10,
          criteria: [{ id: "c1", name: "@SUM(A1)", scope: "team", max: 10 }],
          team: { c1: 8 },
          members: [
            {
              name: "\t=HYPERLINK()",
              code: "\r@evil",
              leader: true,
              values: {},
              total: 8,
            },
          ],
        },
      },
      {
        dayId: "sun",
        dayLabel: "Sunday",
        date: "2027-11-14",
        time: "1:00 PM",
        name: "Safe Student",
        code: "4230009",
        title: "Safe Project & Docs",
        titleLink: "https://drive.google.com/file/d/safe/view?a=1&b=2",
        mark: {
          enabled: true,
          grandMax: 10,
          criteria: [{ id: "c1", name: "@SUM(A1)", scope: "team", max: 10 }],
          team: { c1: 9 },
          members: [{ name: "Safe Student", code: "4230009", leader: true, values: {}, total: 9 }],
        },
      },
    ],
  });

  const wb = App.exportXlsx.buildWorkbook(doc);
  const files = parseZip(wb.bytes);
  const xml = files.get("xl/worksheets/sheet1.xml");
  assert.ok(xml.includes("&apos;@SUM(A1) / 10"), "formula criterion name neutralized");
  assert.ok(xml.includes("&apos;\t=HYPERLINK()"), "leading tab formula neutralized");
  assert.ok(xml.includes("&apos;\r@evil"), "leading CR formula neutralized");
  assert.ok(xml.includes("&apos;-1+1 &quot;quoted&quot; &lt;script&gt;"), "formula + XML escaped");
  assert.equal(xml.includes("javascript:alert"), false, "javascript: link stripped");

  const rels = files.get("xl/worksheets/_rels/sheet1.xml.rels");
  assert.ok(rels, "safe HTTPS link writes worksheet relationships");
  assert.ok(
    rels.includes("https://drive.google.com/file/d/safe/view?a=1&amp;b=2"),
    "HTTPS hyperlink target XML-escaped",
  );
  assert.equal(rels.includes("javascript:"), false, "unsafe URL absent from rels");

  // Control chars before formula prefixes, XML noncharacters, and lone surrogates are stripped.
  assert.equal(App.xlsxStyles.safeText("\x01=CMD()"), "'=CMD()");
  assert.equal(App.xlsxStyles.safeText("\x00\x7f+1+1"), "'+1+1");
  assert.equal(App.xlsxStyles.xmlEsc("A\uFFFEB\uFFFFC\uD800D\uDC00E"), "ABCDE");
  assert.equal(App.xlsxStyles.xmlEsc("Ok \uD83D\uDE00"), "Ok \uD83D\uDE00");
});

test("XLSX team list & flat sheets: merges team blocks and honors selectedColumns", () => {
  const App = loadXlsxRuntime();
  const teamDoc = {
    form: { slug: "projects", title: "Projects", term: "Fall 2027" },
    kind: "team",
    columns: [
      { id: "team", label: "Team" },
      { id: "name", label: "Name" },
      { id: "section", label: "Section" },
      { id: "code", label: "Code" },
      { id: "phone", label: "Phone" },
      { id: "title", label: "Project" },
      { id: "link", label: "Link" },
    ],
    selectedColumns: ["team", "name", "section", "title", "link"],
    items: [
      {
        number: 1,
        title: "Bridge",
        link: "https://drive.google.com/drive/folders/abc",
        members: [
          { name: "Leader A", code: "4230001", section: "4C-TH1", phone: "0101", leader: true },
          { name: "Member B", code: "4230002", section: "4C-TH2", phone: "0102", leader: false },
        ],
      },
    ],
  };
  const wb = App.exportXlsx.buildWorkbook(teamDoc);
  assert.equal(wb.filename, "projects-teams.xlsx");
  const files = parseZip(wb.bytes);
  const xml = files.get("xl/worksheets/sheet1.xml");
  assert.ok(xml.includes("<mergeCells"), "team rows vertically merged");
  assert.ok(xml.includes("4C-TH1") && xml.includes("4C-TH2"));
  assert.equal(xml.includes("4230001"), false, "unselected Code omitted");
  assert.equal(xml.includes("0101"), false, "unselected Phone omitted");

  // Unchecking 'link' suppresses Drive hyperlinks; selecting 'link' without 'title' adds Link col.
  const noLinkFiles = parseZip(
    App.exportXlsx.buildWorkbook({ ...teamDoc, selectedColumns: ["team", "name", "title"] }).bytes,
  );
  assert.equal(
    noLinkFiles.get("xl/worksheets/_rels/sheet1.xml.rels"),
    undefined,
    "unchecking Link suppresses Drive hyperlinks in team .xlsx",
  );
  const linkOnlyFiles = parseZip(
    App.exportXlsx.buildWorkbook({ ...teamDoc, selectedColumns: ["team", "name", "link"] }).bytes,
  );
  const linkOnlyXml = linkOnlyFiles.get("xl/worksheets/sheet1.xml");
  assert.ok(
    linkOnlyXml.includes(">Link<") && linkOnlyXml.includes(">Open<"),
    "Link column emitted",
  );
  assert.ok(
    linkOnlyFiles.get("xl/worksheets/_rels/sheet1.xml.rels")?.includes("folders/abc"),
    "Link column preserves Drive hyperlink",
  );

  // Sheet name sanitizer handles case collisions, _10 truncation, quotes, and ctrl chars.
  const longBase = "A".repeat(31);
  const rawNames = [
    "Sheet",
    "sheet",
    "SHEET",
    "'Quoted'",
    "Ctrl\x01Tab",
    ...Array.from({ length: 11 }, () => longBase),
  ];
  const names = App.xlsxWriter.sheetNames(rawNames.map((name) => ({ name })));
  assert.deepEqual(names.slice(0, 5), ["Sheet", "sheet_2", "SHEET_3", "Quoted", "CtrlTab"]);
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, names.length);
  assert.ok(names.every((n) => n.length <= 31 && !/^'|'$/.test(n)));
  assert.ok(names[15].endsWith("_11") && names[15].length === 31);

  const regDoc = {
    form: { slug: "wa-groups", title: "WhatsApp Groups" },
    kind: "registration",
    columns: [
      { id: "name", label: "Name" },
      { id: "code", label: "Code" },
      { id: "group", label: "Group" },
      { id: "review", label: "Review" },
    ],
    selectedColumns: ["name", "group", "review"],
    steps: [{ id: "schedule", label: { en: "Timetable" } }],
    items: [{ name: "Nada", code: "4230999", group: "A", review: { schedule: "approved" } }],
  };
  const regXml = parseZip(App.exportXlsx.buildWorkbook(regDoc).bytes).get(
    "xl/worksheets/sheet1.xml",
  );
  assert.ok(regXml.includes("Timetable: Approved"));
  assert.equal(regXml.includes("4230999"), false, "unselected registration column omitted");
});

test("XLSX viewer privacy: hidden columns never leak even if requested in selectedColumns", () => {
  const App = loadXlsxRuntime();
  const doc = sampleMarksDoc({
    columns: [
      { id: "time", label: "Time" },
      { id: "name", label: "Team leader" },
      { id: "title", label: "Project" },
      { id: "mark", label: "Mark" },
    ],
    // Poisoned preferences attempting to request hidden code, section, phone, and email.
    selectedColumns: ["time", "name", "code", "section", "phone", "email", "title", "mark"],
  });
  const xml = parseZip(App.exportXlsx.buildWorkbook(doc).bytes).get("xl/worksheets/sheet1.xml");
  for (const hidden of [
    "Code",
    "Section",
    "Phone",
    "Email",
    "4230001",
    "4C-TH1",
    "01012345678",
    "lead@example.com",
  ]) {
    assert.equal(xml.includes(hidden), false, `hidden field/value ${hidden} must not appear`);
  }
  assert.ok(xml.includes("Bridge Monitor") && xml.includes("17.5"), "allowed data still exported");
});
