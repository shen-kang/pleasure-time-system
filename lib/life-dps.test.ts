import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildActivityDpsRankings,
  calculateLifeDpsSummary,
  calculatePersonalRecords,
  calculatePlayPowerComparison,
  calculateQualityCritChance,
  classifyDpsRank,
  spendJoyPoints,
} from "./life-dps";
import type { ActivityRecord, EntertainmentSpend, UserCategory } from "./types";

function makeActivity(overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  return {
    id: overrides.id || "a1",
    profile_id: "u1",
    category: "投资",
    hours: 1,
    minutes: 0,
    decimal_hours: 1,
    focus_score: 8,
    points: 16,
    earned_minutes: 64,
    record_kind: "growth",
    created_at: "2026-12-18T10:00:00+08:00",
    ...overrides,
  };
}

function makeSpend(overrides: Partial<EntertainmentSpend> = {}): EntertainmentSpend {
  return {
    id: overrides.id || "s1",
    profile_id: "u1",
    category: "游戏",
    minutes: 60,
    actual_minutes: 60,
    enjoyment_score: 8,
    created_at: "2026-12-18T20:00:00+08:00",
    ...overrides,
  };
}

test("quality crit chance scales with focus score", () => {
  assert.equal(calculateQualityCritChance(5.5), 0);
  assert.equal(calculateQualityCritChance(6), 0.08);
  assert.equal(calculateQualityCritChance(8.5), 0.08);
  assert.equal(calculateQualityCritChance(9), 0.18);
  assert.equal(calculateQualityCritChance(10), 0.18);
});

test("spendJoyPoints reads stored joy_points or computes from actual minutes and score", () => {
  assert.equal(spendJoyPoints(makeSpend({ joy_points: 18 })), 18);
  assert.equal(spendJoyPoints(makeSpend({ actual_minutes: 30, enjoyment_score: 10, joy_points: null })), 10);
  assert.equal(spendJoyPoints(makeSpend({ actual_minutes: 60, enjoyment_score: null, joy_points: null })), 10);
});

test("life DPS summary computes dual-wing DPS and triggers synergy at >=12 growth & >=14 joy DPS", () => {
  const summary = calculateLifeDpsSummary(
    [makeActivity({ decimal_hours: 2, points: 32, focus_score: 8 })], // 16 DPS
    [makeSpend({ actual_minutes: 60, enjoyment_score: 8 })], // 16 DPS
  );

  assert.equal(summary.growthDps, 16);
  assert.equal(summary.joyDps, 16);
  assert.equal(summary.lifeDps, 16);
  assert.equal(summary.totalLifePoints, 48);
  assert.equal(summary.synergyActive, true);
  assert.equal(summary.effectiveLifePoints, Number((48 * 1.15).toFixed(1)));
  assert.equal(summary.rank.code, "DIAMOND");

  const lowBalance = calculateLifeDpsSummary(
    [makeActivity({ decimal_hours: 2, points: 10, focus_score: 2.5 })],
    [makeSpend({ actual_minutes: 60, enjoyment_score: 2 })],
  );
  assert.equal(lowBalance.synergyActive, false);
  assert.equal(lowBalance.rank.code, "LOW");
});

test("play power comparison reflects high-joy discount vs junk-joy tax", () => {
  const power = calculatePlayPowerComparison(120, 30);
  assert.ok(power.highJoyHours > power.normalJoyHours);
  assert.ok(power.normalJoyHours > power.junkJoyHours);
  assert.equal(power.normalJoyHours, 2);
});

test("activity DPS rankings separate growth and joy leaderboards and flag low-quality entertainment", () => {
  const categories: UserCategory[] = [
    { id: "c1", name: "投资", color: "#0EA5A4", kind: "growth", created_at: "2026-12-01T00:00:00Z" },
    { id: "e1", name: "健身社交", color: "#16A34A", kind: "entertainment", created_at: "2026-12-01T00:00:00Z" },
    { id: "e2", name: "刷手机", color: "#FF7664", kind: "entertainment", created_at: "2026-12-01T00:00:00Z" },
  ];

  const { growthLeaderboard, joyLeaderboard } = buildActivityDpsRankings(
    [makeActivity({ category: "投资", decimal_hours: 2, points: 36, focus_score: 9 })],
    [
      makeSpend({ id: "j1", category: "健身社交", actual_minutes: 60, enjoyment_score: 9 }),
      makeSpend({ id: "j2", category: "刷手机", actual_minutes: 60, enjoyment_score: 2.5 }),
    ],
    categories,
  );

  assert.equal(growthLeaderboard[0].name, "投资");
  assert.equal(growthLeaderboard[0].avgDps, 18);
  assert.equal(joyLeaderboard[0].name, "健身社交");
  assert.equal(joyLeaderboard[0].verdict, "顶级快乐");
  assert.equal(joyLeaderboard[1].name, "刷手机");
  assert.equal(joyLeaderboard[1].verdict, "多巴胺垃圾");
});

test("personal records enforce minimum duration thresholds and compute daily bests", () => {
  const records = calculatePersonalRecords(
    [
      makeActivity({ id: "short", decimal_hours: 0.1, points: 2 }), // <20m ignored for session record
      makeActivity({ id: "long", decimal_hours: 1.5, points: 27, created_at: "2026-12-17T10:00:00+08:00" }),
    ],
    [
      makeSpend({ id: "s1", actual_minutes: 60, enjoyment_score: 9, created_at: "2026-12-17T21:00:00+08:00" }),
    ],
  );

  assert.equal(records.bestGrowthSessionDps, 18);
  assert.equal(records.bestJoySessionDps, 18);
  assert.equal(records.bestDayLifeDps, 18);
  assert.equal(records.bestDayLifeDpsDate, "2026-12-17");
  assert.equal(classifyDpsRank(records.bestDayLifeDps).code, "KING");
});
