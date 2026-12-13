import assert from "node:assert/strict";
import test from "node:test";
import { addBusinessDays, businessDateParts, differenceInBusinessCalendarDays, endOfBusinessDay, formatBusinessDate, isSameBusinessDay, parseBusinessDateKey, startOfBusinessDay } from "./timezone";

test("Shanghai business dates change at 16:00 UTC", () => {
  const beforeMidnight = new Date("2026-09-11T15:59:59.000Z");
  const atMidnight = new Date("2026-09-11T16:00:00.000Z");

  assert.equal(formatBusinessDate(beforeMidnight, "date-key"), "2026-09-11");
  assert.equal(formatBusinessDate(beforeMidnight, "time-seconds"), "23:59:59");
  assert.equal(formatBusinessDate(atMidnight, "date-key"), "2026-09-12");
  assert.equal(formatBusinessDate(atMidnight, "time-seconds"), "00:00:00");
  assert.equal(isSameBusinessDay(beforeMidnight, atMidnight), false);
});

test("Shanghai day boundaries are stable in every runtime timezone", () => {
  const midday = new Date("2026-09-12T04:00:00.000Z");

  assert.equal(startOfBusinessDay(midday).toISOString(), "2026-09-11T16:00:00.000Z");
  assert.equal(endOfBusinessDay(midday).toISOString(), "2026-09-12T15:59:59.999Z");
  assert.equal(addBusinessDays(midday, -1).toISOString(), "2026-09-10T16:00:00.000Z");
  assert.equal(parseBusinessDateKey("2026-09-12").toISOString(), "2026-09-11T16:00:00.000Z");
  assert.equal(differenceInBusinessCalendarDays(midday, "2026-09-09T16:00:00.000Z"), 2);
  assert.equal(businessDateParts(midday).weekday, 6);
});
