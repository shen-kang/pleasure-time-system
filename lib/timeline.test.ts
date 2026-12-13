import assert from "node:assert/strict";
import test from "node:test";
import { buildTimelineCellSlices, buildTimelineDisplayMetadata, buildTimelineGaps, clipTimelineSpans, createTimelineSpan, timelineLabelHourStart, timelineLabelMinimumDurationMs } from "./timeline";

test("a completed record is converted into its exact start and end time", () => {
  const span = createTimelineSpan({
    id: "reading",
    kind: "activity",
    label: "阅读",
    color: "#16A34A",
    rating: 7.5,
    endedAt: "2026-08-24T10:03:00+08:00",
    durationSeconds: 8 * 60,
  });

  assert.ok(span);
  assert.equal(span.rating, 7.5);
  assert.equal(new Date(span.startMs).toISOString(), "2026-08-24T01:55:00.000Z");
  assert.equal(new Date(span.endMs).toISOString(), "2026-08-24T02:03:00.000Z");
});

test("a partial five-minute cell preserves the occupied proportion", () => {
  const cellStart = new Date("2026-08-24T10:00:00+08:00").getTime();
  const cellEnd = new Date("2026-08-24T10:05:00+08:00").getTime();
  const span = createTimelineSpan({
    id: "reading",
    kind: "activity",
    label: "阅读",
    color: "#16A34A",
    endedAt: "2026-08-24T10:03:00+08:00",
    durationSeconds: 8 * 60,
  });

  assert.ok(span);
  assert.deepEqual(buildTimelineCellSlices([span], cellStart, cellEnd), [{
    id: "reading",
    label: "阅读",
    color: "#16A34A",
    startPercent: 0,
    endPercent: 60,
  }]);
});

test("an activity switch inside a cell creates two colored slices", () => {
  const cellStart = new Date("2026-08-24T10:00:00+08:00").getTime();
  const cellEnd = new Date("2026-08-24T10:05:00+08:00").getTime();
  const first = createTimelineSpan({ id: "a", kind: "activity", label: "阅读", color: "#16A34A", endedAt: cellStart + 2 * 60_000, durationSeconds: 120 });
  const second = createTimelineSpan({ id: "b", kind: "spend", label: "游玩", color: "#FF7464", endedAt: cellEnd, durationSeconds: 180 });

  assert.ok(first && second);
  assert.deepEqual(buildTimelineCellSlices([first, second], cellStart, cellEnd).map(slice => [slice.id, slice.startPercent, slice.endPercent]), [
    ["a", 0, 40],
    ["b", 40, 100],
  ]);
});

test("a neutral span occupies the grid with its dedicated color", () => {
  const cellStart = new Date("2026-08-24T23:00:00+08:00").getTime();
  const cellEnd = new Date("2026-08-24T23:05:00+08:00").getTime();
  const span = createTimelineSpan({
    id: "sleep",
    kind: "neutral",
    label: "睡眠",
    color: "#6366F1",
    endedAt: cellEnd,
    durationSeconds: 5 * 60,
  });

  assert.ok(span);
  assert.equal(span.kind, "neutral");
  assert.deepEqual(buildTimelineCellSlices([span], cellStart, cellEnd), [{
    id: "sleep",
    label: "睡眠",
    color: "#6366F1",
    startPercent: 0,
    endPercent: 100,
  }]);
});

test("a span crossing midnight is clipped to each requested day", () => {
  const span = createTimelineSpan({ id: "late", kind: "activity", label: "阅读", color: "#16A34A", endedAt: "2026-08-25T00:20:00+08:00", durationSeconds: 50 * 60 });
  assert.ok(span);
  const dayStart = new Date("2026-08-24T00:00:00+08:00").getTime();
  const dayEnd = new Date("2026-08-25T00:00:00+08:00").getTime();
  const [clipped] = clipTimelineSpans([span], dayStart, dayEnd);
  assert.equal(new Date(clipped.startMs).toISOString(), "2026-08-24T15:30:00.000Z");
  assert.equal(clipped.endMs, dayEnd);
});

test("consecutive matching activities within five minutes share one display group", () => {
  const first = createTimelineSpan({ id: "invest-1", kind: "activity", label: "投资", color: "#14B8A6", endedAt: 30 * 60_000, durationSeconds: 20 * 60 });
  const second = createTimelineSpan({ id: "invest-2", kind: "activity", label: "投资", color: "#14B8A6", endedAt: 50 * 60_000, durationSeconds: 15 * 60 });
  assert.ok(first && second);

  const metadata = buildTimelineDisplayMetadata([first, second]);
  assert.equal(metadata.get("invest-1")?.isGroupStart, true);
  assert.equal(metadata.get("invest-2")?.isGroupStart, false);
  assert.equal(metadata.get("invest-2")?.previousEndMs, first.endMs);
  assert.equal(metadata.get("invest-1")?.groupEndMs, second.endMs);
});

test("matching activities more than five minutes apart remain separate display groups", () => {
  const first = createTimelineSpan({ id: "invest-1", kind: "activity", label: "投资", color: "#14B8A6", endedAt: 30 * 60_000, durationSeconds: 20 * 60 });
  const second = createTimelineSpan({ id: "invest-2", kind: "activity", label: "投资", color: "#14B8A6", endedAt: 51 * 60_000, durationSeconds: 15 * 60 });
  assert.ok(first && second);

  const metadata = buildTimelineDisplayMetadata([first, second]);
  assert.equal(metadata.get("invest-2")?.isGroupStart, true);
  assert.equal(metadata.get("invest-2")?.previousEndMs, null);
});

test("an intervening activity prevents matching activities from being visually joined", () => {
  const first = createTimelineSpan({ id: "invest-1", kind: "activity", label: "投资", color: "#14B8A6", endedAt: 30 * 60_000, durationSeconds: 20 * 60 });
  const play = createTimelineSpan({ id: "play", kind: "spend", label: "游玩", color: "#FF7464", endedAt: 33 * 60_000, durationSeconds: 2 * 60 });
  const second = createTimelineSpan({ id: "invest-2", kind: "activity", label: "投资", color: "#14B8A6", endedAt: 48 * 60_000, durationSeconds: 15 * 60 });
  assert.ok(first && play && second);

  const metadata = buildTimelineDisplayMetadata([first, play, second]);
  assert.equal(metadata.get("invest-2")?.isGroupStart, true);
});

test("a label moves to the next hour when the first row is too narrow", () => {
  const dayStartMs = new Date("2026-08-25T00:00:00+08:00").getTime();
  const groupStartMs = dayStartMs + 10 * 60 * 60_000 + 58 * 60_000;
  const groupEndMs = dayStartMs + 11 * 60 * 60_000 + 30 * 60_000;
  assert.equal(timelineLabelHourStart(groupStartMs, groupEndMs, dayStartMs), dayStartMs + 11 * 60 * 60_000);
});

test("a label stays on its starting row when there is room for one character", () => {
  const dayStartMs = new Date("2026-08-25T00:00:00+08:00").getTime();
  const groupStartMs = dayStartMs + 10 * 60 * 60_000 + 52 * 60_000;
  const groupEndMs = dayStartMs + 11 * 60 * 60_000 + 30 * 60_000;
  assert.equal(timelineLabelHourStart(groupStartMs, groupEndMs, dayStartMs), dayStartMs + 10 * 60 * 60_000);
});

test("a longer label can require more room before staying on its first row", () => {
  const dayStartMs = new Date("2026-08-25T00:00:00+08:00").getTime();
  const groupStartMs = dayStartMs + 10 * 60 * 60_000 + 51 * 60_000;
  const groupEndMs = dayStartMs + 11 * 60 * 60_000 + 30 * 60_000;
  assert.equal(timelineLabelHourStart(groupStartMs, groupEndMs, dayStartMs, 10 * 60_000), dayStartMs + 11 * 60 * 60_000);
});

test("a two-character timeline label only reserves six minutes", () => {
  assert.equal(timelineLabelMinimumDurationMs("其余"), 6 * 60_000);
  assert.equal(timelineLabelMinimumDurationMs("思考规划"), 12 * 60_000);
});

test("timeline gaps preserve the full continuous unrecorded ranges", () => {
  const first = createTimelineSpan({ id: "first", kind: "activity", label: "阅读", color: "#EC4899", endedAt: 20 * 60_000, durationSeconds: 10 * 60 });
  const second = createTimelineSpan({ id: "second", kind: "spend", label: "游玩", color: "#FF7464", endedAt: 30 * 60_000, durationSeconds: 5 * 60 });
  assert.ok(first && second);

  assert.deepEqual(buildTimelineGaps([first, second], 0, 60 * 60_000).map(gap => [gap.startMs, gap.endMs]), [
    [0, 10 * 60_000],
    [20 * 60_000, 25 * 60_000],
    [30 * 60_000, 60 * 60_000],
  ]);
});

test("overlapping records do not create a false unrecorded range", () => {
  const first = createTimelineSpan({ id: "first", kind: "activity", label: "阅读", color: "#EC4899", endedAt: 20 * 60_000, durationSeconds: 10 * 60 });
  const second = createTimelineSpan({ id: "second", kind: "spend", label: "游玩", color: "#FF7464", endedAt: 25 * 60_000, durationSeconds: 10 * 60 });
  assert.ok(first && second);

  assert.deepEqual(buildTimelineGaps([first, second], 0, 30 * 60_000).map(gap => [gap.startMs, gap.endMs]), [
    [0, 10 * 60_000],
    [25 * 60_000, 30 * 60_000],
  ]);
});
