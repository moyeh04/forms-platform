const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../../harness/appsscript-mock.js");

function boot(rules = {}) {
  const w = createWorld();
  w.call("setup");
  w.call("setAdminPin", "4321");
  w.admin = (b) => w.api({ ...b, admin: { pin: "4321" } });
  const f = w.admin({
    action: "admin.forms.create",
    type: "team_registration",
    title: "Projects",
    term: "Fall 2027",
    batchYear: "2027/2028",
  }).form;
  const base = w.admin({ action: "admin.forms.get", id: f.id }).form.rules;
  w.admin({
    action: "admin.forms.update",
    id: f.id,
    patch: {
      status: "open",
      rules: {
        ...base,
        transfers: true,
        transferEmails: true,
        teamSize: { min: 2, max: 3 },
        ...rules,
      },
    },
  });
  w.slug = f.slug;
  return w;
}

const NAMES = {
  4230002: "سارة خالد حسن علي",
  4230003: "منى سعيد فؤاد علي",
  4230004: "هدى سمير نبيل علي",
};
const member = (code) => ({
  name: NAMES[code] || "ليلى أحمد محمود علي",
  phone: "01112345678",
  code: String(code),
  level: "صفر / الأولى",
  curriculum: "2020",
  section: "4C-TH1",
});
const team = (leader, codes, extra = {}) => ({
  action: "submit",
  slug: undefined,
  ...extra,
  data: {
    email: `l${leader}@b.com`,
    leader_name: "أحمد محمد محمود أحمد",
    leader_code: String(leader),
    phone: "01012345678",
    major: "حاسبات",
    level: "صفر / الأولى",
    section: "4C-TH1",
    curriculum: "2020",
    title: "Library",
    team_size: String(codes.length + 1),
    members: codes.map(member),
  },
});
const send = (w, req) => w.api({ ...req, slug: w.slug });
const rows = (w) => w.admin({ action: "admin.submissions", slug: w.slug });
const codesOf = (r) => r.data.members.map((m) => m.code);

/**
 * Team A (leader 4230001) holds 4230002 and 4230003; team B (leader 4230011)
 * asks for 4230002.
 */
function asked(w) {
  const a = send(w, team(4230001, [4230002, 4230003]));
  const refused = send(w, team(4230011, [4230002, 4230004]));
  const b = send(w, team(4230011, [4230002, 4230004], { transfer: ["4230002"] }));
  return { a, b, refused };
}

test(
  "Transfer: member request, leader approval, rejection, self-cancel, and " +
    "admin delete cleanup",
  () => {
    const w = boot();
    const { a, b, refused } = asked(w);
    assert.equal(refused.error.code, "duplicate_member");
    assert.deepEqual(refused.error.details.codes, ["4230002"]);
    assert.deepEqual(refused.error.details.transfer, [{ code: "4230002", team: a.ref }]);
    assert.equal(b.ok, true);
    assert.deepEqual(b.transfers, [{ code: "4230002", name: NAMES[4230002], team: a.ref }]);
    assert.deepEqual(
      b.data.members.map((m) => m.code),
      ["4230004"],
    );
    assert.equal(b.data.team_size, "2");
    assert.deepEqual(codesOf(rows(w).submissions[0]), ["4230002", "4230003"]);
    assert.deepEqual(
      rows(w).transfers.map((t) => [t.code, t.name, t.from, t.to]),
      [["4230002", NAMES[4230002], a.ref, b.ref]],
    );
    const mail = w.mail.filter((m) => m.subject.includes("asks for one of your members"));
    assert.equal(mail.length, 1);
    assert.equal(mail[0].to, "l4230001@b.com");
    assert.ok(mail[0].body.includes(`Team ${b.ref} asks for ${NAMES[4230002]} (4230002)`));

    const seen = send(w, { action: "lookup", key: a.key });
    const reqId = seen.transfers.incoming[0].id;
    assert.deepEqual(seen.transfers.incoming, [
      {
        id: reqId,
        code: "4230002",
        name: NAMES[4230002],
        team: b.ref,
        sizeAfter: 2,
        min: 2,
      },
    ]);
    assert.deepEqual(
      send(w, { action: "lookup", key: b.key }).transfers.outgoing.map((t) => [
        t.code,
        t.status,
        t.team,
      ]),
      [["4230002", "pending", a.ref]],
    );
    // Asking team cannot approve its own request.
    assert.equal(
      send(w, { action: "transfer.decide", key: b.key, id: reqId, approve: true }).error.code,
      "transfer_gone",
    );

    // Reject keeps both teams and emails requester.
    assert.equal(
      send(w, { action: "transfer.decide", key: a.key, id: reqId, approve: false }).ok,
      true,
    );
    assert.deepEqual(
      send(w, { action: "lookup", key: b.key }).transfers.outgoing.map((t) => t.status),
      ["rejected"],
    );
    assert.ok(
      w.mail.some(
        (m) => m.to === "l4230011@b.com" && m.subject.includes("Your request was rejected"),
      ),
    );

    // Edit asks again; only requester may cancel while waiting.
    assert.equal(
      send(w, {
        action: "update",
        key: b.key,
        data: team(4230011, [4230004, 4230003]).data,
        transfer: ["4230003"],
      }).ok,
      true,
    );
    const pendingId = send(w, { action: "lookup", key: b.key }).transfers.outgoing.find(
      (t) => t.status === "pending",
    ).id;
    assert.equal(
      send(w, { action: "transfer.cancel", key: a.key, id: pendingId }).error.code,
      "transfer_gone",
    );
    assert.equal(send(w, { action: "transfer.cancel", key: b.key, id: pendingId }).ok, true);
    assert.deepEqual(rows(w).transfers, []);

    // Request again and approve -> moves member, updates readable column, answers once.
    assert.equal(
      send(w, {
        action: "update",
        key: b.key,
        data: team(4230011, [4230004, 4230002]).data,
        transfer: ["4230002"],
      }).ok,
      true,
    );
    const approveId = send(w, { action: "lookup", key: a.key }).transfers.incoming[0].id;
    const done = send(w, { action: "transfer.decide", key: a.key, id: approveId, approve: true });
    assert.equal(done.ok, true);
    assert.deepEqual(
      done.submission.data.members.map((m) => m.code),
      ["4230003"],
    );
    assert.equal(done.submission.data.team_size, "2");
    assert.deepEqual(done.transfers.incoming, []);
    const all = rows(w);
    assert.deepEqual(codesOf(all.submissions[1]), ["4230004", "4230002"]);
    assert.equal(all.submissions[1].data.team_size, "3");
    assert.ok(all.submissions[1].members.includes("4230002"));
    assert.ok(
      w.mail.some(
        (m) => m.to === "l4230011@b.com" && m.subject.includes("Your request was approved"),
      ),
    );
    assert.equal(
      send(w, { action: "transfer.decide", key: a.key, id: approveId, approve: true }).error.code,
      "transfer_gone",
    );

    // Admin deletion of an asking team cleans up its pending requests.
    const wDel = boot();
    const delCase = asked(wDel);
    const asking = rows(wDel).submissions.find((s) => s.ref === delCase.b.ref);
    assert.equal(
      wDel.admin({ action: "admin.submission.delete", slug: wDel.slug, submissionId: asking.id })
        .deleted,
      true,
    );
    assert.deepEqual(rows(wDel).transfers, []);
    assert.deepEqual(send(wDel, { action: "lookup", key: delCase.a.key }).transfers.incoming, []);
  },
);

test(
  "Transfer: admin decision reports underMin, full target is refused, and " +
    "competing requests close",
  () => {
    const w = boot();
    const a = send(w, team(4230001, [4230002]));
    const b = send(w, team(4230011, [4230002, 4230004], { transfer: ["4230002"] }));
    assert.deepEqual([a.ok, b.ok], [true, true]);
    const out = w.admin({
      action: "admin.transfer.decide",
      slug: w.slug,
      transfer: rows(w).transfers[0].id,
      approve: true,
    });
    assert.equal(out.underMin, true, "team A is alone now, under the minimum of 2");
    assert.deepEqual(out.transfers, []);
    const all = rows(w);
    assert.deepEqual([codesOf(all.submissions[0]), all.submissions[0].data.team_size], [[], "1"]);
    assert.deepEqual(codesOf(all.submissions[1]), ["4230004", "4230002"]);

    // Full target team cannot receive, and approving another closes the competing request.
    const w2 = boot();
    const a2 = send(w2, team(4230001, [4230002, 4230003]));
    const b2 = send(w2, team(4230011, [4230002, 4230004], { transfer: ["4230002"] }));
    const c2 = send(w2, team(4230021, [4230002, 4230005], { transfer: ["4230002"] }));
    assert.equal(rows(w2).transfers.length, 2);
    assert.equal(
      send(w2, {
        action: "update",
        key: b2.key,
        data: team(4230011, [4230004, 4230006]).data,
      }).ok,
      true,
    );
    const incoming = send(w2, { action: "lookup", key: a2.key }).transfers.incoming;
    const toB = incoming.find((t) => t.team === b2.ref);
    const toC = incoming.find((t) => t.team === c2.ref);
    assert.equal(
      send(w2, { action: "transfer.decide", key: a2.key, id: toB.id, approve: true }).error.code,
      "transfer_full",
    );
    assert.equal(
      send(w2, { action: "transfer.decide", key: a2.key, id: toC.id, approve: true }).ok,
      true,
    );
    assert.deepEqual(rows(w2).transfers, []);
    assert.deepEqual(
      send(w2, { action: "lookup", key: b2.key }).transfers.outgoing.map((t) => t.status),
      ["closed"],
    );
  },
);

/**
 * Team A (leader 4230001) holds 4230002 and 4230003; team B (leader 4230011)
 * asks for the leader of A.
 */
function leaderAsked(w) {
  const a = send(w, team(4230001, [4230002, 4230003]));
  const refused = send(w, team(4230011, [4230001]));
  const b = send(w, team(4230011, [4230001], { transfer: ["4230001"] }));
  return {
    a,
    b,
    refused,
    request: send(w, { action: "lookup", key: a.key }).transfers.incoming[0],
  };
}

test(
  "Transfer: leader handover validates heir and email, keeps ref/key, " +
    "notifies heir, and works from admin",
  () => {
    const w = boot();
    const { a, b, refused, request } = leaderAsked(w);
    assert.deepEqual(refused.error.details.transfer, [
      { code: "4230001", team: a.ref, leader: true },
    ]);
    assert.equal(b.ok, true);
    assert.deepEqual([request.leader, request.sizeAfter], [true, 2]);
    assert.deepEqual(request.heirs, [
      { code: "4230002", name: NAMES[4230002] },
      { code: "4230003", name: NAMES[4230003] },
    ]);

    const decide = (handover) =>
      send(w, {
        action: "transfer.decide",
        key: a.key,
        id: request.id,
        approve: true,
        handover,
      });
    assert.equal(decide().error.code, "transfer_heir");
    assert.equal(decide({ leader: "4230004", email: "new@b.com" }).error.code, "transfer_heir");
    const noMail = decide({ leader: "4230002", email: "nobody" });
    assert.deepEqual(
      [noMail.error.code, noMail.error.details.error],
      ["transfer_email", "invalid_email"],
    );
    assert.equal(rows(w).submissions[0].data.leader_code, "4230001");

    const done = decide({ leader: "4230002", email: "new@b.com" });
    assert.equal(done.ok, true);
    const [teamA, teamB] = rows(w).submissions;
    assert.deepEqual(
      [teamA.data.leader_code, teamA.data.leader_name, teamA.data.email, teamA.data.phone],
      ["4230002", NAMES[4230002], "new@b.com", "01112345678"],
    );
    assert.equal(teamA.data.major, "حاسبات");
    assert.deepEqual([codesOf(teamA), teamA.data.team_size], [["4230003"], "2"]);
    assert.deepEqual(
      [codesOf(teamB), teamB.data.team_size, teamB.data.leader_code],
      [["4230001"], "2", "4230011"],
    );
    assert.equal(teamA.ref, a.ref);
    assert.equal(send(w, { action: "lookup", key: a.key }).submission.ref, a.ref);

    const told = w.mail.filter((m) => /You now lead your team/.test(m.subject));
    assert.deepEqual(
      told.map((m) => m.to),
      ["new@b.com"],
    );
    assert.ok(told[0].body.includes(`You now lead team ${a.ref}.`));
    assert.equal(told[0].body.includes(a.key), false);

    // Admin handover requires heir and updates the team cleanly.
    const w2 = boot();
    const { a: a2, b: b2 } = leaderAsked(w2);
    const [waiting] = rows(w2).transfers;
    assert.deepEqual(
      [waiting.leader, waiting.heirs.map((m) => m.code), waiting.from, waiting.to],
      [true, ["4230002", "4230003"], a2.ref, b2.ref],
    );
    assert.equal(
      w2.admin({
        action: "admin.transfer.decide",
        slug: w2.slug,
        transfer: waiting.id,
        approve: true,
      }).error.code,
      "transfer_heir",
    );
    const out = w2.admin({
      action: "admin.transfer.decide",
      slug: w2.slug,
      transfer: waiting.id,
      approve: true,
      handover: { leader: "4230003", email: "new@b.com" },
    });
    assert.deepEqual([out.ok, out.transfers, out.underMin], [true, [], false]);
    const [afterA] = rows(w2).submissions;
    assert.deepEqual([afterA.data.leader_code, codesOf(afterA)], ["4230003", ["4230002"]]);
  },
);

test(
  "Transfer: a leader who is alone in a team cannot be asked for, and " +
    "one left alone cannot be moved",
  () => {
    const w = boot({ teamSize: { min: 1, max: 3 } });
    const alone = send(w, team(4230001, []));
    const refused = send(w, team(4230011, [4230001], { transfer: ["4230001"] }));
    assert.equal(refused.error.code, "duplicate_member");
    assert.deepEqual(refused.error.details.transfer, [], "nobody would be left to lead that team");
    send(w, { action: "remove", key: alone.key });

    const { a, request } = leaderAsked(w);
    assert.equal(send(w, { action: "update", key: a.key, data: team(4230001, []).data }).ok, true);
    const now = send(w, { action: "lookup", key: a.key }).transfers.incoming[0];
    assert.deepEqual([now.leader, now.heirs], [true, []]);
    assert.equal(
      send(w, {
        action: "transfer.decide",
        key: a.key,
        id: request.id,
        approve: true,
        handover: { leader: "4230002", email: "new@b.com" },
      }).error.code,
      "transfer_leader",
    );
    assert.equal(
      w.admin({
        action: "admin.transfer.decide",
        slug: w.slug,
        transfer: request.id,
        approve: true,
        handover: { leader: "4230002", email: "new@b.com" },
      }).error.code,
      "transfer_empty_confirm",
      "stale handover must not silently cancel an emptied team",
    );
    assert.equal(
      w.admin({
        action: "admin.transfer.decide",
        slug: w.slug,
        transfer: request.id,
        approve: true,
      }).error.code,
      "transfer_empty_confirm",
      "explicit cancelEmpty confirmation is required",
    );
    const regForm = w.admin({ action: "admin.forms.get", id: w.slug }).form;
    const child = w.admin({
      action: "admin.forms.create",
      type: "reservation",
      title: "Booked",
      term: "Fall 2027",
    }).form;
    w.admin({
      action: "admin.forms.update",
      id: child.id,
      patch: {
        status: "open",
        keyBooking: { enabled: true, source: regForm.id },
        slots: {
          days: [{ label: "Sun", date: "2027-11-14", times: ["12:00 - 12:30"] }],
          capacity: 1,
        },
      },
    });
    assert.equal(
      w.api({
        action: "submit",
        slug: child.slug,
        sourceKey: a.key,
        data: { slot: { day: "sun", time: "12:00 - 12:30" } },
      }).ok,
      true,
    );
    const out = w.admin({
      action: "admin.transfer.decide",
      slug: w.slug,
      transfer: request.id,
      approve: true,
      cancelEmpty: true,
    });
    assert.deepEqual([out.ok, out.cancelled], [true, a.ref]);
    const liveTeams = rows(w).submissions;
    assert.equal(liveTeams.length, 1);
    assert.ok(liveTeams[0].number > 0, "receiving team keeps its assigned team number");
    assert.equal(
      w.admin({ action: "admin.submissions", slug: child.slug }).submissions.length,
      0,
      "child key-bookings of the cancelled team are cancelled too",
    );
    assert.equal(
      w.api({ action: "lookup", slug: child.slug, key: a.key }).error.code,
      "bad_key",
      "revoked child booking key stops working",
    );
    assert.ok(
      w.mail.some((m) => m.to === "l4230001@b.com" && m.subject.includes("team was cancelled")),
      "the moved lone leader is notified of the cancellation",
    );
  },
);

test(
  "Transfer: with the switch on, the two leaders " + "of a waiting request see each other's phone",
  () => {
    const phoned = (req, phone) => ({ ...req, data: { ...req.data, phone } });
    const w = boot({ transferPhones: true });
    const a = send(w, phoned(team(4230001, [4230002, 4230003]), "01011111111"));
    const refused = send(w, phoned(team(4230011, [4230002, 4230004]), "01022222222"));
    assert.deepEqual(
      refused.error.details.transfer,
      [{ code: "4230002", team: a.ref }],
      "no number before the team has asked",
    );
    const b = send(
      w,
      phoned(team(4230011, [4230002, 4230004], { transfer: ["4230002"] }), "01022222222"),
    );
    assert.deepEqual(b.transfers, [
      {
        code: "4230002",
        name: NAMES[4230002],
        team: a.ref,
        phone: "01011111111",
      },
    ]);
    const seen = (key) => send(w, { action: "lookup", key }).transfers;
    assert.deepEqual(
      [seen(a.key).incoming[0].phone, seen(a.key).incoming[0].whatsapp],
      ["01022222222", undefined],
    );
    assert.equal(seen(b.key).outgoing[0].phone, "01011111111");

    const rules = w.admin({ action: "admin.forms.get", id: w.slug }).form.rules;
    w.admin({
      action: "admin.forms.update",
      id: w.slug,
      patch: { rules: { ...rules, transferWhatsapp: true } },
    });
    assert.deepEqual(
      [seen(a.key).incoming[0].whatsapp, seen(b.key).outgoing[0].whatsapp],
      [true, true],
    );

    send(w, {
      action: "transfer.decide",
      key: a.key,
      id: seen(a.key).incoming[0].id,
      approve: false,
    });
    assert.deepEqual(
      seen(b.key).outgoing.map((t) => [t.status, t.phone]),
      [["rejected", undefined]],
      "an answered request no longer shows the number",
    );

    const off = boot({ transferWhatsapp: true });
    const { a: a2, b: b2 } = asked(off);
    assert.equal(b2.transfers[0].phone, undefined, "the WhatsApp switch alone shows nothing");
    assert.equal(
      send(off, { action: "lookup", key: a2.key }).transfers.incoming[0].phone,
      undefined,
    );
  },
);

test(
  "Transfer: disabled by default, cancelled teams clear requests, and " +
    "transfer emails are opt-in",
  () => {
    const off = boot({ transfers: false });
    send(off, team(4230001, [4230002, 4230003]));
    const refused = send(off, team(4230011, [4230002, 4230004], { transfer: ["4230002"] }));
    assert.equal(refused.error.code, "duplicate_member");
    assert.equal(refused.error.details.transfer, undefined);
    assert.deepEqual(
      send(off, {
        action: "lookup",
        key: send(off, team(4230021, [4230022])).key,
      }).transfers,
      { incoming: [], outgoing: [] },
    );

    const w = boot({ transferEmails: undefined });
    const before = w.mail.length;
    const { a, b } = asked(w);
    const id = send(w, { action: "lookup", key: a.key }).transfers.incoming[0].id;
    send(w, { action: "transfer.decide", key: a.key, id, approve: true });
    assert.equal(
      w.mail.filter((m) => /asks for one of your members|Your request was/.test(m.subject)).length,
      0,
    );
    assert.ok(w.mail.length >= before, "registration confirmations are a separate setting");

    // Cancelling an asking team cleans up pending requests.
    const c = send(w, team(4230021, [4230003, 4230022], { transfer: ["4230003"] }));
    assert.equal(c.ok, true);
    assert.equal(send(w, { action: "remove", key: c.key }).ok, true);
    assert.deepEqual(rows(w).transfers, []);
    assert.deepEqual(send(w, { action: "lookup", key: a.key }).transfers.incoming, []);
    assert.ok(b.ok);
  },
);

test(
  "Transfer: edits dropping a student close outgoing requests and stale " +
    "approvals never steal a member from a third team",
  () => {
    const w = boot({ teamSize: { min: 1, max: 3 } });
    const a = send(w, team(4230001, [4230002, 4230003]));
    const b = send(w, team(4230011, [4230002, 4230004], { transfer: ["4230002"] }));
    assert.equal(b.ok, true);
    assert.equal(rows(w).transfers.length, 1);

    // Student edit removing 4230002 closes the pending outgoing transfer automatically.
    assert.equal(
      send(w, { action: "update", key: a.key, data: team(4230001, [4230003]).data }).ok,
      true,
    );
    assert.deepEqual(rows(w).transfers, [], "student edit auto-closes unheld transfer");

    // Admin edit removing 4230003 also closes a pending outgoing transfer automatically.
    assert.equal(
      send(w, {
        action: "update",
        key: b.key,
        data: team(4230011, [4230004, 4230003]).data,
        transfer: ["4230003"],
      }).ok,
      true,
    );
    assert.equal(rows(w).transfers.length, 1);
    const teamA = rows(w).submissions.find((s) => s.ref === a.ref);
    assert.equal(
      w.admin({
        action: "admin.submission.update",
        slug: w.slug,
        submissionId: teamA.id,
        patch: { data: team(4230001, []).data },
      }).ok,
      true,
    );
    assert.deepEqual(rows(w).transfers, [], "admin edit auto-closes unheld transfer");

    // Probe: even if a stale pending transfer from Team A -> Team B remains on disk after
    // 4230002 moved to Team C (as teammate or as leader), Team A approving it fails
    // transfer_gone, closes the transfer, and leaves Team C untouched.
    const c = send(w, team(4230031, [4230002]));
    const d = send(w, team(4230003, [4230042]));
    assert.equal(c.ok, true);
    assert.equal(d.ok, true);
    const fullForm = w.admin({ action: "admin.forms.get", id: w.slug }).form;
    const sh = w.sheet(fullForm.sheetId, "Transfers");
    const teamB = rows(w).submissions.find((s) => s.ref === b.ref);
    sh.appendRow([
      "tr-stale-member",
      "2027-09-01T00:00:00Z",
      "2027-09-01T00:00:00Z",
      "pending",
      "4230002",
      JSON.stringify(member("4230002")),
      teamA.id,
      teamA.ref,
      teamB.id,
      teamB.ref,
      "",
    ]);
    sh.appendRow([
      "tr-stale-leader",
      "2027-09-01T00:00:00Z",
      "2027-09-01T00:00:00Z",
      "pending",
      "4230003",
      JSON.stringify(member("4230003")),
      teamA.id,
      teamA.ref,
      teamB.id,
      teamB.ref,
      "",
    ]);
    assert.equal(
      send(w, { action: "transfer.decide", key: a.key, id: "tr-stale-member", approve: true }).error
        .code,
      "transfer_gone",
    );
    assert.equal(
      send(w, { action: "transfer.decide", key: a.key, id: "tr-stale-leader", approve: true }).error
        .code,
      "transfer_gone",
    );
    const allAfter = rows(w);
    assert.deepEqual(allAfter.transfers, [], "both stale transfers are closed");
    assert.deepEqual(
      codesOf(allAfter.submissions.find((s) => s.ref === c.ref)),
      ["4230002"],
      "Team C teammate is untouched",
    );
    assert.equal(
      allAfter.submissions.find((s) => s.ref === d.ref).data.leader_code,
      "4230003",
      "Team D leader is untouched",
    );
    assert.deepEqual(
      codesOf(allAfter.submissions.find((s) => s.ref === b.ref)),
      ["4230004"],
      "Team B received neither student",
    );
  },
);

test("Transfer: an approval checks the stored team size, not a copy read before the lock", () => {
  const w = boot();
  send(w, team(4230001, [4230002]));
  send(w, team(4230011, [4230002, 4230004], { transfer: ["4230002"] }));
  const id = rows(w).transfers[0].id;
  const { FormsService, TransfersDecision } = w.ctx;
  const old = FormsService.requireForm(w.slug);
  const stored = w.admin({ action: "admin.forms.get", id: old.id }).form.rules;
  w.admin({
    action: "admin.forms.update",
    id: old.id,
    patch: { rules: { ...stored, teamSize: { min: 1, max: 2 } } },
  });
  let code = "saved";
  try {
    TransfersDecision.decideLocked(old, id, { approve: true, by: "admin", fromId: "" });
  } catch (e) {
    code = e.code;
  }
  assert.equal(code, "transfer_full", "team B already has 2 people, the stored most");
});
