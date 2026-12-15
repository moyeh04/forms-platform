const test = require("node:test");
const assert = require("node:assert/strict");
const { boot, openAdmin } = require("../../../../../../harness/admin-page.js");

test("Timetable model: the floor of chosen times is the one with the most bookings", async () => {
  const p = await openAdmin(boot(), "", false);
  const TT = p.win.App.admin.tt;
  const t = { taken: { "sun-1|12:30 - 13:00": 2, "sun-1|13:00 - 13:30": 4 } };
  const d = { id: "sun-1", times: ["12:30 - 13:00", "13:00 - 13:30", "13:30 - 14:00"] };
  // The page's objects come from another realm; spreading makes them comparable.
  const floor = (times) => ({ ...TT.floorOf(t, d, times) });
  assert.deepEqual(floor(d.times), { n: 4, tm: "13:00 - 13:30" });
  assert.deepEqual(floor(["12:30 - 13:00", "13:30 - 14:00"]), {
    n: 2,
    tm: "12:30 - 13:00",
  });
  assert.deepEqual(floor(["13:30 - 14:00"]), { n: 0, tm: "" });
});
