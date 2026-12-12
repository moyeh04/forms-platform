/** Runs a child process asynchronously and returns its exit code and output. */
const { spawn } = require("node:child_process");

/**
 * Runs a command without blocking the event loop so linters can run together.
 *
 * @param {string} command The executable path.
 * @param {!Array<string>} args The arguments.
 * @param {string} cwd The working directory.
 * @return {!Promise<{status: ?number, stdout: string, stderr: string}>} The
 *     exit status and captured text.
 */
function runAsync(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (status) => {
      resolve({
        status,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });
  });
}

module.exports = { runAsync };
