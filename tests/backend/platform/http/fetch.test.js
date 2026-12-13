const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorld } = require("../../../harness/appsscript-mock.js");

test("Fetch: allows Google HTTPS endpoints and prevents Authorization header override", () => {
  const w = createWorld();
  const seen = [];
  w.fetch = (url, opts) => {
    seen.push({ url, opts });
    return { getResponseCode: () => 200 };
  };

  const url = "https://www.googleapis.com/drive/v3/files/abc123?alt=media";
  w.call("Fetch.fetchAuthorized", url, {
    Range: "bytes=0-99",
    Authorization: "Bearer stolen",
    authorization: "Bearer lowercase-stolen",
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, url);
  assert.equal(seen[0].opts.muteHttpExceptions, true);
  assert.equal(seen[0].opts.headers.Range, "bytes=0-99");
  assert.equal(seen[0].opts.headers.Authorization, "Bearer test-token");
  assert.equal(seen[0].opts.headers.authorization, undefined);

  const docsUrl = "https://docs.google.com/spreadsheets/d/sheet1/export?format=pdf";
  w.call("Fetch.fetchAuthorized", docsUrl);
  assert.equal(seen.length, 2);
  assert.equal(seen[1].url, docsUrl);
});

test("Fetch: rejects non-HTTPS, non-Google, userinfo, and whitespace URLs", () => {
  const w = createWorld();
  let called = 0;
  w.fetch = () => {
    called++;
    return { getResponseCode: () => 200 };
  };

  const disallowed = [
    "",
    "http://docs.google.com/spreadsheets/d/x/export",
    "https://evil.example/steal",
    "https://docs.google.com.evil.example/export",
    "https://docs.google.com@evil.example/export",
    "https://www.googleapis.com/drive/v3/files/abc def",
  ];
  for (const bad of disallowed) {
    assert.throws(() => w.call("Fetch.fetchAuthorized", bad), /Disallowed fetch URL/);
  }
  assert.equal(called, 0, "disallowed URLs never invoke UrlFetchApp.fetch");
});
