/**
 * Runs Oxlint over the JavaScript files of a run and turns what it reports
 * into findings: the rules and size limits of .oxlintrc.json. A full run is
 * type-aware, so it also catches an unawaited promise or a misused one; a
 * staged run (the pre-commit hook) leaves the type checker out to stay fast.
 */
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { select } = require("../lib/files.js");
const { runAsync } = require("../lib/process.js");

const OXLINT = path.join(path.dirname(require.resolve("oxlint/package.json")), "bin", "oxlint");
const FILES_PER_CALL = 2000;
const OUTPUT_LIMIT_BYTES = 268_435_456;

/**
 * Builds the CLI arguments for one Oxlint batch.
 *
 * @param {!Array<string>} files Paths relative to the root.
 * @param {boolean} typeAware True to run the rules that need types.
 * @return {!Array<string>} The Node arguments.
 */
function buildArgs(files, typeAware) {
  return [OXLINT, "--format=json", ...(typeAware ? ["--type-aware"] : []), ...files];
}

/**
 * Turns one Oxlint diagnostic into a finding. A rule `eslint(max-lines)`
 * becomes `oxlint/eslint/max-lines`.
 *
 * @param {!Object} diagnostic What Oxlint reported.
 * @return {{file: string, line: number, rule: string, message: string}} The
 *     finding.
 */
function toFinding(diagnostic) {
  const label = diagnostic.labels[0];
  return {
    file: diagnostic.filename,
    line: label ? label.span.line : 0,
    rule: `oxlint/${diagnostic.code.replace(/\((.*)\)$/, "/$1")}`,
    message: diagnostic.message,
  };
}

/**
 * Parses one Oxlint run result into findings.
 *
 * @param {{stdout: string, stderr: string}} run The process result.
 * @return {!Array<!Object>} The findings.
 */
function parseRun(run) {
  if (!run.stdout) throw new Error(`Oxlint did not run: ${run.stderr}`);
  return JSON.parse(run.stdout).diagnostics.map(toFinding);
}

/**
 * Splits a file list into CLI-sized chunks.
 *
 * @param {!Array<string>} files The covered files.
 * @return {!Array<!Array<string>>} The chunks.
 */
function chunksOf(files) {
  const batches = [];
  for (let i = 0; i < files.length; i += FILES_PER_CALL) {
    batches.push(files.slice(i, i + FILES_PER_CALL));
  }
  return batches;
}

/**
 * Checks the files of a run with Oxlint synchronously.
 *
 * @param {string} root The repository root.
 * @param {!Array<string>} files The files of the run.
 * @param {!Object} config The checks configuration; `run.staged` is true on
 *     the staged run.
 * @return {!Array<!Object>} What Oxlint found.
 */
function check(root, files, config) {
  const covered = select(files, config.oxlint);
  const typeAware = !config.run?.staged;
  return chunksOf(covered).flatMap((part) =>
    parseRun(
      spawnSync(process.execPath, buildArgs(part, typeAware), {
        cwd: root,
        encoding: "utf8",
        maxBuffer: OUTPUT_LIMIT_BYTES,
      }),
    ),
  );
}

/**
 * Checks the files of a run with Oxlint asynchronously.
 *
 * @param {string} root The repository root.
 * @param {!Array<string>} files The files of the run.
 * @param {!Object} config The checks configuration.
 * @return {!Promise<!Array<!Object>>} What Oxlint found.
 */
async function checkAsync(root, files, config) {
  const covered = select(files, config.oxlint);
  const typeAware = !config.run?.staged;
  const runs = await Promise.all(
    chunksOf(covered).map((part) =>
      runAsync(process.execPath, buildArgs(part, typeAware), root, OUTPUT_LIMIT_BYTES),
    ),
  );
  return runs.flatMap(parseRun);
}

module.exports = { check, checkAsync };
