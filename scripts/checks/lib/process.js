/** Runs a child process asynchronously and returns its exit code and output. */
const { spawn } = require("node:child_process");

const DEFAULT_MAX_BUFFER_BYTES = 67_108_864;

/**
 * Appends a stream chunk while enforcing the per-stream byte ceiling.
 *
 * @param {{chunks: !Array<!Buffer>, bytes: number, limit: number, name: string}} state
 *     Stream accumulator state.
 * @param {!Buffer} chunk Incoming bytes.
 * @return {?Error} Buffer-overflow error when exceeded, or null.
 */
function appendChunk(state, chunk) {
  state.bytes += chunk.length;
  if (state.bytes > state.limit) {
    return new Error(`${state.name} maxBuffer length exceeded (${state.limit} bytes)`);
  }
  state.chunks.push(chunk);
  return null;
}

/**
 * Runs a command without blocking the event loop so linters can run together.
 * Kills the child and rejects if stdout or stderr exceeds `maxBuffer`.
 *
 * @param {string} command The executable path.
 * @param {!Array<string>} args The arguments.
 * @param {string} cwd The working directory.
 * @param {number=} maxBuffer Maximum bytes buffered per stream.
 * @return {!Promise<{status: ?number, stdout: string, stderr: string}>} The
 *     exit status and captured text.
 */
function runAsync(command, args, cwd, maxBuffer = DEFAULT_MAX_BUFFER_BYTES) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    const out = { chunks: [], bytes: 0, limit: maxBuffer, name: "stdout" };
    const err = { chunks: [], bytes: 0, limit: maxBuffer, name: "stderr" };
    let done = false;
    /**
     * Rejects once and stops the child process.
     *
     * @param {!Error} error Failure reason.
     */
    function fail(error) {
      if (done) return;
      done = true;
      child.kill();
      reject(error);
    }
    child.stdout.on("data", (chunk) => {
      if (done) return;
      const overflow = appendChunk(out, chunk);
      if (overflow) fail(overflow);
    });
    child.stderr.on("data", (chunk) => {
      if (done) return;
      const overflow = appendChunk(err, chunk);
      if (overflow) fail(overflow);
    });
    child.on("error", fail);
    child.on("close", (status) => {
      if (done) return;
      done = true;
      resolve({
        status,
        stdout: Buffer.concat(out.chunks).toString("utf8"),
        stderr: Buffer.concat(err.chunks).toString("utf8"),
      });
    });
  });
}

module.exports = { DEFAULT_MAX_BUFFER_BYTES, runAsync };
