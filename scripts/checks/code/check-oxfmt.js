/**
 * Runs Oxfmt over the files of a run and reports each one it would lay out
 * differently. `pnpm fmt` lays them out.
 */
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { select } = require("../lib/files.js");
const { runAsync } = require("../lib/process.js");

const OXFMT = path.join(path.dirname(require.resolve("oxfmt/package.json")), "bin", "oxfmt");
const FILES_PER_CALL = 2000;

/**
 * Builds the CLI arguments for one Oxfmt batch.
 *
 * @param {!Array<string>} files Paths relative to the root.
 * @return {!Array<string>} The Node arguments.
 */
function buildArgs(files) {
  return [OXFMT, "--list-different", "--no-error-on-unmatched-pattern", ...files];
}

/**
 * Turns one Oxfmt run result into file findings.
 *
 * @param {{status: ?number, stdout: string, stderr: string}} run The process
 *     result.
 * @return {!Array<!Object>} One finding per unformatted file.
 */
function toFindings(run) {
  if (run.status !== 0 && run.status !== 1) throw new Error(`Oxfmt did not run: ${run.stderr}`);
  return run.stdout
    .split("\n")
    .filter(Boolean)
    .map((file) => ({ file, line: 0, rule: "oxfmt", message: "not laid out; run pnpm fmt" }));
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
 * Checks the layout of the files of a run synchronously.
 *
 * @param {string} root The repository root.
 * @param {!Array<string>} files The files of the run.
 * @param {!Object} config The checks configuration.
 * @return {!Array<!Object>} One finding for each file Oxfmt would change.
 */
function check(root, files, config) {
  const covered = select(files, config.oxfmt);
  return chunksOf(covered).flatMap((batch) =>
    toFindings(spawnSync(process.execPath, buildArgs(batch), { cwd: root, encoding: "utf8" })),
  );
}

/**
 * Checks the layout of the files of a run asynchronously.
 *
 * @param {string} root The repository root.
 * @param {!Array<string>} files The files of the run.
 * @param {!Object} config The checks configuration.
 * @return {!Promise<!Array<!Object>>} One finding for each unformatted file.
 */
async function checkAsync(root, files, config) {
  const covered = select(files, config.oxfmt);
  const runs = await Promise.all(
    chunksOf(covered).map((batch) => runAsync(process.execPath, buildArgs(batch), root)),
  );
  return runs.flatMap(toFindings);
}

module.exports = { check, checkAsync };
