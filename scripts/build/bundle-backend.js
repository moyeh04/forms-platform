#!/usr/bin/env node
/**
 * Bundles the Apps Script backend into one paste-ready file.
 *
 * Output (git-ignored):
 *   dist/Code.gs          the domain rules + every .js file under backend/
 *   dist/appsscript.json  the manifest (time zone, scopes, web app settings)
 *
 * Module load order does not matter: every module only declares functions
 * or attaches handlers to the shared API table (`var API = API || {}`).
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const acorn = require("acorn");
const walk = require("acorn-walk");

const root = path.resolve(__dirname, "..", "..");
const out = path.join(root, "dist");

/** Acorn options for classic domain and Apps Script source files. */
const PARSE_OPTIONS = {
  ecmaVersion: "latest",
  sourceType: "script",
  allowHashBang: true,
};

/**
 * Reads a file of the repository.
 *
 * @param {string} rel Its path from the repository root.
 * @return {string} Its text.
 */
function read(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

/** The order of the backend folders in the bundle. */
const BACKEND_ORDER = ["platform/", "features/"];

/**
 * The files at the top of backend/ that come after every folder, in order:
 * the action table and the Apps Script entry points need the namespaces of
 * the folders, and main.js reads best at the end.
 */
const BACKEND_LAST = ["routes.js", "entry-points.js", "main.js"];

/**
 * The domain files, which the browser loads too, in the order they come
 * before the backend: the enums first, since the others read them, and each
 * part of the rules and of the form metadata after the parts it reads.
 */
const DOMAIN_FIRST = [
  "domain/enums.js",
  "domain/rules/text.js",
  "domain/rules/phone.js",
  "domain/rules/codes.js",
  "domain/rules/drive-link.js",
  "domain/rules/slots.js",
  "domain/rules/form.js",
  "domain/rules/team-size.js",
  "domain/rules/progress.js",
  "domain/rules/progress-marks.js",
  "domain/rules/submission.js",
  "domain/rules/index.js",
  "domain/form-metadata/read.js",
  "domain/form-metadata/subject.js",
  "domain/form-metadata/batch.js",
  "domain/form-metadata/index.js",
];

/**
 * Ranks a backend file for the bundle: platform code first, then the
 * features, then any other file at the top of backend/, then the action
 * table, the entry points and main.js.
 *
 * @param {string} file A path inside backend/, with forward slashes.
 * @return {number} The rank; lower comes first.
 */
function rankOf(file) {
  const last = BACKEND_LAST.indexOf(file);
  if (last !== -1) return BACKEND_ORDER.length + 1 + last;
  const index = BACKEND_ORDER.findIndex((dir) => file.startsWith(dir));
  return index === -1 ? BACKEND_ORDER.length : index;
}

/**
 * Lists every backend source file, in bundle order.
 *
 * @return {!Array<string>} Paths from the repository root.
 */
function listBackend() {
  const dir = path.join(root, "backend");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true })
    .map((f) => f.split(path.sep).join("/"))
    .filter((f) => f.endsWith(".js"))
    .toSorted((a, b) => rankOf(a) - rankOf(b) || a.localeCompare(b))
    .map((f) => path.posix.join("backend", f));
}

/**
 * Chooses the minimal whitespace replacement for a removed comment so tokens
 * never merge and newline-sensitive statements keep their line break.
 *
 * @param {string} source The original file text.
 * @param {!Object} comment An Acorn comment token.
 * @return {string} The replacement string (`""`, `" "`, or `"\n"`).
 */
function commentGap(source, comment) {
  if (comment.type === "Line") return "";
  if (/[\n\r\u2028\u2029]/.test(source.slice(comment.start, comment.end))) return "\n";
  const before = comment.start > 0 ? source[comment.start - 1] : "";
  const after = comment.end < source.length ? source[comment.end] : "";
  return before && after && !/\s/.test(before) && !/\s/.test(after) ? " " : "";
}

/**
 * Removes every comment reported by Acorn while keeping all code tokens and
 * their spacing intact.
 *
 * @param {string} source The original file text.
 * @param {!Array<!Object>} comments Acorn comment tokens in source order.
 * @return {string} The source without comments.
 */
function removeComments(source, comments) {
  if (!comments.length) return source;
  const parts = [];
  let cursor = 0;
  for (const comment of comments) {
    parts.push(source.slice(cursor, comment.start), commentGap(source, comment));
    cursor = comment.end;
  }
  parts.push(source.slice(cursor));
  return parts.join("");
}

/**
 * Lists the 1-based line ranges covered by template literals in a source file.
 *
 * @param {string} source The JavaScript text.
 * @return {!Array<!Array<number>>} Inclusive `[startLine, endLine]` pairs.
 */
function templateLineRanges(source) {
  const ast = acorn.parse(source, { ...PARSE_OPTIONS, locations: true });
  const ranges = [];
  walk.simple(ast, {
    TemplateLiteral(node) {
      ranges.push([node.loc.start.line, node.loc.end.line]);
    },
  });
  return ranges;
}

/**
 * Removes trailing spaces and redundant blank lines outside template literals.
 *
 * @param {string} source The comment-free JavaScript text.
 * @param {boolean} hasTemplates Whether the file contains any template literal.
 * @return {string} The compact source.
 */
function removeBlankLines(source, hasTemplates) {
  const ranges = hasTemplates ? templateLineRanges(source) : [];
  const kept = [];
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    if (ranges.some(([start, end]) => lineNum >= start && lineNum <= end)) {
      kept.push(lines[i]);
      continue;
    }
    const trimmed = lines[i].trimEnd();
    if (trimmed.length > 0) kept.push(trimmed);
  }
  return kept.join("\n");
}

/**
 * Strips comments and redundant blank lines from one source file using Acorn.
 *
 * @param {string} source The original file text.
 * @return {string} The stripped source.
 */
function stripSource(source) {
  const comments = [];
  const ast = acorn.parse(source, { ...PARSE_OPTIONS, onComment: comments });
  let hasTemplates = false;
  walk.simple(ast, {
    TemplateLiteral() {
      hasTemplates = true;
    },
  });
  return removeBlankLines(removeComments(source, comments), hasTemplates);
}

/**
 * Joins the domain files and the backend files into one script, stripped of
 * comments and redundant blank lines, and refuses it when it does not parse.
 *
 * @return {{code: string, files: !Array<string>}} The script and the files
 *     it holds, in order.
 */
function bundleSource() {
  const files = DOMAIN_FIRST.filter((f) => fs.existsSync(path.join(root, f)));
  files.push(...listBackend());

  const parts = files.map((rel) => stripSource(read(rel)));
  const code = parts.join("\n") + "\n";

  // Fail loudly on syntax errors instead of discovering them in the editor.
  // oxlint-disable-next-line no-new -- compiling the bundle is the check; the script is never run
  new vm.Script(code, { filename: "Code.gs" });
  return { code, files };
}

/** Writes the bundle and the manifest into dist/. */
function bundle() {
  const { code, files } = bundleSource();
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "Code.gs"), code);
  const manifest = path.join(root, "backend", "appsscript.json");
  if (fs.existsSync(manifest)) fs.copyFileSync(manifest, path.join(out, "appsscript.json"));

  console.log(`Bundled ${files.length} files into dist/Code.gs (${code.length} chars).`);
}

if (require.main === module) bundle();

module.exports = { bundleSource };
