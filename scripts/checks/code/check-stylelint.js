/**
 * Runs Stylelint over the stylesheets of a run and turns what it reports into
 * findings: the rules of stylelint.config.mjs, colour tokens and the logical
 * sides the Arabic pages need. A staged run without a stylesheet skips it.
 */
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { select } = require("../lib/files.js");
const { runAsync } = require("../lib/process.js");

const STYLELINT = path.join(
  path.dirname(require.resolve("stylelint/package.json")),
  "bin",
  "stylelint.mjs",
);
const OUTPUT_LIMIT_BYTES = 67_108_864;

/**
 * Builds the CLI arguments for Stylelint, enabling its disk cache inside
 * node_modules when the workspace has one.
 *
 * @param {string} root The repository root.
 * @param {!Array<string>} covered The stylesheets to check.
 * @return {!Array<string>} The Node arguments.
 */
function buildArgs(root, covered) {
  const cache = fs.existsSync(path.join(root, "node_modules"))
    ? [
        "--cache",
        "--cache-strategy",
        "content",
        "--cache-location",
        path.join("node_modules", ".cache", "stylelint.json"),
      ]
    : [];
  return [STYLELINT, "--formatter=json", ...cache, ...covered];
}

/**
 * Turns one Stylelint warning into a finding.
 *
 * @param {string} root The repository root.
 * @param {string} source The absolute path of the stylesheet.
 * @param {!Object} warning What Stylelint reported.
 * @return {{file: string, line: number, rule: string, message: string}} The
 *     finding.
 */
function toFinding(root, source, warning) {
  return {
    file: path.relative(root, source),
    line: warning.line,
    rule: `stylelint/${warning.rule}`,
    message: warning.text.replace(` (${warning.rule})`, ""),
  };
}

/**
 * Parses one Stylelint run result into findings.
 *
 * @param {string} root The repository root.
 * @param {{stdout: string, stderr: string}} run The process result.
 * @return {!Array<!Object>} What Stylelint found.
 */
function parseRun(root, run) {
  const output = run.stdout || run.stderr;
  if (!output.startsWith("[")) throw new Error(`Stylelint did not run: ${output}`);
  return JSON.parse(output).flatMap((result) =>
    result.warnings.map((warning) => toFinding(root, result.source, warning)),
  );
}

/**
 * Checks the stylesheets of a run with Stylelint synchronously.
 *
 * @param {string} root The repository root, where stylelint.config.mjs is.
 * @param {!Array<string>} files The files of the run.
 * @param {!Object} config The checks configuration.
 * @return {!Array<!Object>} What Stylelint found.
 */
function check(root, files, config) {
  const covered = select(files, config.stylelint);
  if (!covered.length) return [];
  const run = spawnSync(process.execPath, buildArgs(root, covered), {
    cwd: root,
    encoding: "utf8",
    maxBuffer: OUTPUT_LIMIT_BYTES,
  });
  return parseRun(root, run);
}

/**
 * Checks the stylesheets of a run with Stylelint asynchronously.
 *
 * @param {string} root The repository root.
 * @param {!Array<string>} files The files of the run.
 * @param {!Object} config The checks configuration.
 * @return {!Promise<!Array<!Object>>} What Stylelint found.
 */
async function checkAsync(root, files, config) {
  const covered = select(files, config.stylelint);
  if (!covered.length) return [];
  const run = await runAsync(process.execPath, buildArgs(root, covered), root, OUTPUT_LIMIT_BYTES);
  return parseRun(root, run);
}

module.exports = { buildArgs, check, checkAsync };
