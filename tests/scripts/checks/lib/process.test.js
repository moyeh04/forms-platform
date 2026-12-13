const test = require("node:test");
const assert = require("node:assert/strict");
const { runAsync } = require("../../../../scripts/checks/lib/process.js");

test("Process runner: runAsync captures exit status, stdout, and stderr", async () => {
  const run = await runAsync(
    process.execPath,
    ["-e", "process.stdout.write('ok'); process.stderr.write('warn'); process.exit(3);"],
    process.cwd(),
  );
  assert.equal(run.status, 3);
  assert.equal(run.stdout, "ok");
  assert.equal(run.stderr, "warn");
});

test("Process runner: runAsync rejects on spawn error", async () => {
  await assert.rejects(
    runAsync("definitely-missing-executable-fp-test", [], process.cwd()),
    /ENOENT/,
  );
});

test("Process runner: runAsync kills child and rejects when stdout exceeds maxBuffer", async () => {
  await assert.rejects(
    runAsync(
      process.execPath,
      ["-e", "process.stdout.write('x'.repeat(2048));"],
      process.cwd(),
      64,
    ),
    /maxBuffer length exceeded/,
  );
});
