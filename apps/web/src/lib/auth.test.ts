import { test } from "node:test";
import assert from "node:assert/strict";
import { newSession, same, SESSION_SECONDS, validSession } from "./auth";
import { safeNext } from "./next-page";

test("a session cookie holds no password, ends, and cannot be made up or stretched", () => {
  const now = Date.parse("2026-12-25T10:00:00Z");
  const cookie = newSession("correct horse", now);
  assert.ok(!cookie.includes("correct horse"));
  assert.ok(validSession(cookie, "correct horse", now));
  assert.ok(!validSession(cookie, "correct horse", now + (SESSION_SECONDS + 1) * 1000), "it ended");
  assert.ok(!validSession(cookie, "changed since", now), "the password was changed");
  const [ends, ...rest] = cookie.split(".");
  assert.ok(!validSession([Number(ends) + 9999, ...rest].join("."), "correct horse", now), "a later end");
  for (const bad of [undefined, "", "correct horse", "..", `${cookie}.x`]) assert.ok(!validSession(bad, "correct horse", now), String(bad));
  assert.notEqual(newSession("s", now), newSession("s", now));
});

test("same() is an exact comparison", () => {
  assert.ok(same("abc", "abc"));
  assert.ok(!same("abc", "abcd"));
});

test("signing in leads only to pages of the dashboard", () => {
  assert.equal(safeNext("/tasks?x=1"), "/tasks?x=1");
  for (const bad of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/\t/evil.example"]) assert.equal(safeNext(bad), "/", String(bad));
});
