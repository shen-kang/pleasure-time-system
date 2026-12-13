import assert from "node:assert/strict";
import { test } from "node:test";
import { isTimerRolloverDue, nextTimerRollover } from "./timer-rollover";

test("23:58 is evaluated in UTC+8, regardless of the device timezone", () => {
  assert.equal(nextTimerRollover("2026-10-05T12:00:00Z").toISOString(), "2026-10-05T15:58:00.000Z");
  assert.equal(isTimerRolloverDue("2026-10-05T12:00:00Z", Date.parse("2026-10-05T15:57:59Z")), false);
  assert.equal(isTimerRolloverDue("2026-10-05T12:00:00Z", Date.parse("2026-10-05T15:58:00Z")), true);
});

test("a restarted timer waits for tomorrow, including the final two minutes", () => {
  for (const start of ["2026-10-05T15:58:00Z", "2026-10-05T15:59:00Z", "2026-10-05T16:00:00Z"]) {
    assert.equal(nextTimerRollover(start).toISOString(), "2026-10-06T15:58:00.000Z");
    assert.equal(isTimerRolloverDue(start, Date.parse("2026-10-05T16:01:00Z")), false);
  }
});

test("missed boundaries are due after sleep and across month/year changes", () => {
  assert.equal(isTimerRolloverDue("2026-10-05T12:00:00Z", Date.parse("2026-10-07T02:00:00Z")), true);
  assert.equal(nextTimerRollover("2026-12-31T15:58:00Z").toISOString(), "2027-01-01T15:58:00.000Z");
});
