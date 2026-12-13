#!/usr/bin/env node
/**
 * Runs every check of the project and fails when one finds something the
 * exceptions do not allow.
 *
 *   node scripts/checks/run-checks.js --staged   the staged files (pre-commit)
 *   node scripts/checks/run-checks.js --all      every tracked file (CI)
 */
const fs = require("node:fs");
const path = require("node:path");
const { listFiles } = require("./lib/files.js");
const exceptions = require("./lib/exceptions.js");
const { formatFinding, printBlock } = require("./lib/report.js");

const ROOT = path.resolve(__dirname, "..", "..");
const CONFIG = require("./config.json");
const CHECKS = [
  require("./code/check-oxfmt.js"),
  require("./code/check-oxlint.js"),
  require("./code/check-stylelint.js"),
  require("./code/check-lines.js"),
  require("./code/check-jsdoc.js"),
  require("./code/check-comments.js"),
  require("./code/check-numbers.js"),
  require("./code/check-colours.js"),
  require("./code/check-flags.js"),
  require("./code/check-enums.js"),
  require("./code/check-layers.js"),
  require("./tree/check-structure.js"),
  require("./tree/check-docs.js"),
];

/**
 * Reads a JSON file of the checks folder.
 *
 * @param {string} name The file name.
 * @return {*} The parsed content.
 */
function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, name), "utf8"));
}

/**
 * Runs every check over the files of this run concurrently, spawning external
 * linters alongside the in-process AST and tree checks.
 *
 * @param {!Array<string>} files The files to look at.
 * @param {!Array<string>} tracked Every tracked file.
 * @param {{staged: boolean}} run Whether this is the staged run.
 * @return {!Promise<!Array<!Object>>} Every finding.
 */
async function runAll(files, tracked, run) {
  const config = { ...CONFIG, run };
  const tasks = CHECKS.map((check) => {
    const scope = check.wholeTree ? tracked : files;
    return new Promise((resolve) => {
      resolve(
        check.checkAsync
          ? check.checkAsync(ROOT, scope, config, tracked)
          : check.check(ROOT, scope, config, tracked),
      );
    });
  });
  const settled = await Promise.allSettled(tasks);
  const failed = settled.find((item) => item.status === "rejected");
  if (failed) throw failed.reason;
  return settled.flatMap((item) => item.value);
}

/**
 * Runs the checks, prints what fails, and says whether the run passed.
 *
 * @param {!Array<string>} args The command-line arguments.
 * @return {!Promise<boolean>} True when nothing failed.
 */
async function main(args) {
  const staged = args.includes("--staged");
  const tracked = listFiles(ROOT, false);
  const files = staged ? listFiles(ROOT, true) : tracked;
  const allowed = readJson(CONFIG.exceptions);
  const findings = await runAll(files, tracked, { staged });
  const { kept, unused } = exceptions.apply(findings, allowed);
  let problems = printBlock("Not allowed:", kept.map(formatFinding));
  problems += printBlock("Exceptions:", exceptions.weakReasons(allowed));
  if (!staged) problems += printBlock("Out of date:", unused);
  return problems === 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (ok) => {
      if (!ok) process.exitCode = 1;
    },
    (err) => {
      console.error(err);
      process.exitCode = 1;
    },
  );
}

module.exports = { main };
