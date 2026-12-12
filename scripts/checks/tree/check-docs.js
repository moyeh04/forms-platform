/**
 * Checks the documents against the code: API.md names exactly the actions
 * the backend has, each under the section of its access, TESTING.md gives
 * the right number of tests in total and for each test file, and no Markdown
 * link points at a file that is gone.
 */
const fs = require("node:fs");
const path = require("node:path");
const { select, read } = require("../lib/files.js");
const { parse } = require("../lib/parse.js");

const ROUTE = /\baction: (['"])([A-Za-z.]+)\1,\s*access: Access\.([A-Z]+)/g;
const SECTION = /^## (.*)$/;
const API_ROW = /^\| +`([A-Za-z.]+)` +\| +(?:yes|no) +\|/gm;
const TEST_ROW = /^\|[^|]+\| +`([a-z0-9/._-]+\.test\.js)` +\| +(\d+) +\|/gm;
const TOTAL = /(\d+) automated tests|# (\d+) tests/g;
const LINK = /\]\(([^)#\s]+)(?:#[^)\s]*)?\)/g;

/**
 * Makes one finding about a document.
 *
 * @param {string} file The document.
 * @param {string} message What is wrong.
 * @return {{file: string, line: number, rule: string, message: string}} The
 *     finding.
 */
function finding(file, message) {
  return { file, line: 0, rule: "docs", message };
}

/**
 * Reads the rows of API.md, each with the access of the section it is in.
 * A section whose heading starts with a key of `sections` holds the actions
 * of that access.
 *
 * @param {string} text The text of API.md.
 * @param {!Object<string, string>} sections Heading starts and the access
 *     each one stands for.
 * @return {!Map<string, ?string>} Each action and the access of its section,
 *     or null when its section names none.
 */
function pageRows(text, sections) {
  const rows = new Map();
  let access = null;
  for (const line of text.split("\n")) {
    const heading = SECTION.exec(line);
    if (heading) {
      const start = Object.keys(sections).find((s) => heading[1].startsWith(s));
      access = start ? sections[start] : null;
    }
    for (const match of line.matchAll(API_ROW)) rows.set(match[1], access);
  }
  return rows;
}

/**
 * Lists the actions of the backend's routes table and the ones API.md names.
 *
 * @param {string} root The repository root.
 * @param {!Array<string>} files Every tracked file.
 * @param {!Object} config The `docs` part of the checks configuration.
 * @return {{code: !Map<string, string>, page: !Array<string>,
 *     sections: !Map<string, ?string>}} The access of each route, the
 *     actions API.md names, sorted, and the access of the section of each.
 */
function actions(root, files, config) {
  const code = new Map();
  for (const file of select(files, config.backend)) {
    for (const match of read(root, file).matchAll(ROUTE)) {
      code.set(match[2], match[3]);
    }
  }
  const text = read(root, config.api);
  const page = [...text.matchAll(API_ROW)].map((m) => m[1]);
  const sections = pageRows(text, config.accessSections || {});
  return { code, page: page.toSorted(), sections };
}

/**
 * Compares the actions of the backend with the rows of API.md.
 *
 * @param {string} root The repository root.
 * @param {!Array<string>} files Every tracked file.
 * @param {!Object} config The `docs` part of the checks configuration.
 * @return {!Array<!Object>} One finding for each difference.
 */
function apiFindings(root, files, config) {
  const { code, page, sections } = actions(root, files, config);
  const names = [...code.keys()].toSorted();
  const missing = names.filter((name) => !page.includes(name));
  const extra = page.filter((name) => !code.has(name));
  const twice = page.filter((name, i) => page.indexOf(name) !== i);
  const misplaced = names.filter(
    (name) => sections.has(name) && sections.get(name) !== code.get(name),
  );
  const out = [];
  if (missing.length) out.push(`no row for ${missing.join(", ")}`);
  if (extra.length) out.push(`a row for a missing action: ${extra.join(", ")}`);
  if (twice.length) out.push(`listed twice: ${twice.join(", ")}`);
  for (const name of misplaced) {
    const access = `Access.${code.get(name)}`;
    out.push(`${name} is in the section of another access than ${access}`);
  }
  return out.map((message) => finding(config.api, message));
}

/**
 * Counts `test(...)` calls inside an AST node, multiplying static `for..of`
 * array loops so loop-generated tests count accurately without importing files.
 *
 * @param {?Object} node An AST node.
 * @param {number} mult Multiplier from enclosing static array loops.
 * @return {number} Number of tests defined in this subtree.
 */
function countAstTests(node, mult) {
  if (!node || typeof node !== "object") return 0;
  if (
    node.type === "CallExpression" &&
    node.callee.type === "Identifier" &&
    node.callee.name === "test"
  ) {
    return mult;
  }
  if (node.type === "ForOfStatement" && node.right.type === "ArrayExpression") {
    return countAstTests(node.body, mult * node.right.elements.length);
  }
  let count = 0;
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    if (Array.isArray(value)) {
      for (const child of value) count += countAstTests(child, mult);
    } else if (value && typeof value === "object" && value.type) {
      count += countAstTests(value, mult);
    }
  }
  return count;
}

/**
 * Counts the tests each test file defines by walking its syntax tree, without
 * loading jsdom, esbuild or the mock world.
 *
 * @param {string} dir The tests folder, absolute.
 * @return {!Object<string, number>} Count per file, relative to the folder.
 */
function testCounts(dir) {
  const files = fs
    .readdirSync(dir, { recursive: true })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => file.endsWith(".test.js"))
    .toSorted();
  const counts = {};
  for (const file of files) {
    const source = fs.readFileSync(path.join(dir, file), "utf8");
    counts[file] = countAstTests(parse(source).ast, 1);
  }
  return counts;
}

/**
 * Compares the test counts with the totals and rows of TESTING.md.
 *
 * @param {string} root The repository root.
 * @param {!Object} config The `docs` part of the checks configuration.
 * @return {!Array<!Object>} One finding for each difference.
 */
function testFindings(root, config) {
  const counts = testCounts(path.join(root, config.tests));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const page = read(root, config.testing);
  const totals = [...page.matchAll(TOTAL)].map((m) => Number(m[1] || m[2]));
  const rows = {};
  for (const m of page.matchAll(TEST_ROW)) rows[m[1]] = Number(m[2]);
  const out = [];
  if (totals.some((n) => n !== total) || !totals.length) {
    out.push(`gives ${totals.join(" and ")} tests in total; there are ${total}`);
  }
  for (const [file, count] of Object.entries(counts)) {
    if (!(file in rows)) out.push(`no row for ${file} (${count} tests)`);
    else if (rows[file] !== count) {
      out.push(`gives ${file} ${rows[file]} tests; it has ${count}`);
    }
  }
  for (const file of Object.keys(rows)) {
    if (!(file in counts)) out.push(`a row for ${file}, which does not exist`);
  }
  return out.map((message) => finding(config.testing, message));
}

/**
 * Finds relative Markdown links whose target does not exist.
 *
 * @param {string} root The repository root.
 * @param {!Array<string>} files Every tracked file.
 * @return {!Array<!Object>} One finding for each broken link.
 */
function linkFindings(root, files) {
  const out = [];
  for (const file of files.filter((name) => name.endsWith(".md"))) {
    for (const match of read(root, file).matchAll(LINK)) {
      const target = match[1];
      if (/^[a-z]+:/.test(target)) continue;
      const resolved = path.join(root, path.dirname(file), target);
      if (!fs.existsSync(resolved)) {
        out.push(finding(file, `links to ${target}, which does not exist`));
      }
    }
  }
  return out;
}

/**
 * Runs every document check.
 *
 * @param {string} root The repository root.
 * @param {!Array<string>} files Every tracked file.
 * @param {!Object} config The checks configuration.
 * @return {!Array<!Object>} What is wrong.
 */
function check(root, files, config) {
  return [
    ...apiFindings(root, files, config.docs),
    ...testFindings(root, config.docs),
    ...linkFindings(root, files),
  ];
}

module.exports = { check, testCounts, wholeTree: true };
