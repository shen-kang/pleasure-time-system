import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildActivityDpsRankings,
  buildPastMonthlySeasons,
  calculateDpsRankProgress,
  calculateGoldenBalanceDays,
  calculateLifeDpsSummary,
  calculateMonthlyPersonalRecords,
  calculateMonthlySeasonSummary,
  calculatePersonalRecords,
  calculatePlayPowerComparison,
  calculateQualityCritChance,
  calculateSynergyBonus,
  classifyDpsRank,
  detectNewPersonalRecords,
  spendJoyPoints,
  synergyEventKey,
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
  assert.equal(calculateQualityCritChance(6.0), 0);
  assert.equal(calculateQualityCritChance(6.5), 0.08);
  assert.equal(calculateQualityCritChance(7.5), 0.08);
  assert.equal(calculateQualityCritChance(8.0), 0.18);
  assert.equal(calculateQualityCritChance(10), 0.18);
});

test("spendJoyPoints reads stored joy_points or computes from actual minutes and score", () => {
  assert.equal(spendJoyPoints(makeSpend({ joy_points: 18 })), 18);
  assert.equal(spendJoyPoints(makeSpend({ actual_minutes: 30, enjoyment_score: 10, joy_points: null })), 10);
  assert.equal(spendJoyPoints(makeSpend({ actual_minutes: 60, enjoyment_score: null, joy_points: null })), 10);
});

test("life DPS summary computes 10-point dual-wing DPS and triggers synergy at >=6 growth & >=7 joy DPS", () => {
  const summary = calculateLifeDpsSummary(
    [makeActivity({ decimal_hours: 2, points: 32, focus_score: 8 })], // 8.0 /10
    [makeSpend({ actual_minutes: 60, enjoyment_score: 8 })], // 8.0 /10
  );

  assert.equal(summary.growthDps, 8);
  assert.equal(summary.joyDps, 8);
  assert.equal(summary.lifeDps, 8);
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
  assert.equal(growthLeaderboard[0].avgDps, 9);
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

  assert.equal(records.bestGrowthSessionDps, 9);
  assert.equal(records.bestJoySessionDps, 9);
  assert.equal(records.bestDayLifeDps, 9);
  assert.equal(records.bestDayLifeDpsDate, "2026-12-17");
  assert.equal(classifyDpsRank(records.bestDayLifeDps).code, "KING");
});

test("monthly season resets on calendar month boundary and archives past months", () => {
  const now = new Date("2026-12-19T01:30:00+08:00");
  const recs = [
    makeActivity({ id: "nov1", decimal_hours: 2, points: 24, focus_score: 6, created_at: "2026-11-28T10:00:00+08:00" }),
    makeActivity({ id: "dec1", decimal_hours: 2, points: 36, focus_score: 9, created_at: "2026-12-05T10:00:00+08:00" }),
  ];
  const spds = [
    makeSpend({ id: "novs", actual_minutes: 60, enjoyment_score: 8, created_at: "2026-11-28T20:00:00+08:00" }),
    makeSpend({ id: "decs", actual_minutes: 60, enjoyment_score: 9, created_at: "2026-12-05T20:00:00+08:00" }),
  ];

  const current = calculateMonthlySeasonSummary(recs, spds, now);
  assert.equal(current.monthKey, "2026-12");
  assert.equal(current.seasonCode, "S2026.12");
  assert.equal(current.daysElapsed, 19);
  assert.equal(current.totalDaysInMonth, 31);
  assert.equal(current.daysRemaining, 12);
  assert.equal(current.activeDays, 1);
  assert.equal(current.goldenBalanceDays, 1);
  assert.equal(current.summary.lifeDps, 9);
  assert.equal(current.summary.rank.code, "KING");
  assert.equal(current.rankProgress.progressRatio, 1);

  const past = buildPastMonthlySeasons(recs, spds, now);
  assert.equal(past.length, 1);
  assert.equal(past[0].monthKey, "2026-11");
  assert.equal(past[0].goldenBalanceDays, 1);
  assert.equal(past[0].summary.growthDps, 6);
  assert.equal(past[0].summary.joyDps, 8);
});

test("golden balance days and synergy bonus compute real reward minutes and calendar markers", () => {
  const recs = [
    makeActivity({ id: "g1", decimal_hours: 2, points: 32, focus_score: 8, created_at: "2026-12-18T10:00:00+08:00" }),
    makeActivity({ id: "g2", decimal_hours: 1, points: 8, focus_score: 4, created_at: "2026-12-17T10:00:00+08:00" }),
  ];
  const spds = [
    makeSpend({ id: "p1", actual_minutes: 60, enjoyment_score: 8, created_at: "2026-12-18T21:00:00+08:00" }),
    makeSpend({ id: "p2", actual_minutes: 60, enjoyment_score: 8, created_at: "2026-12-17T21:00:00+08:00" }),
  ];

  const golden = calculateGoldenBalanceDays(recs, spds);
  assert.equal(golden.has("2026-12-18"), true);
  assert.equal(golden.has("2026-12-17"), false);
  assert.equal(synergyEventKey("2026-12-18"), "synergy-2026-12-18");

  const day18Summary = calculateLifeDpsSummary([recs[0]], [spds[0]]);
  const bonus = calculateSynergyBonus(day18Summary, 4);
  // 48 * 0.15 = 7.2 points -> 7.2 * 4 = 28.8 -> 29 minutes
  assert.equal(bonus.bonusPoints, 7.2);
  assert.equal(bonus.bonusMinutes, 29);

  const day17Summary = calculateLifeDpsSummary([recs[1]], [spds[1]]);
  assert.equal(calculateSynergyBonus(day17Summary, 4).bonusMinutes, 0);
});

test("detectNewPersonalRecords catches growth, joy, daily DPS, and daily points records", () => {
  const prev = {
    bestGrowthSessionDps: 8,
    bestJoySessionDps: 7.5,
    bestDayLifeDps: 7,
    bestDayLifeDpsDate: "2026-12-10",
    bestDayLifePoints: 100,
    bestDayLifePointsDate: "2026-12-10",
  };
  const next = {
    bestGrowthSessionDps: 9.2,
    bestJoySessionDps: 7.5,
    bestDayLifeDps: 8.1,
    bestDayLifeDpsDate: "2026-12-19",
    bestDayLifePoints: 120,
    bestDayLifePointsDate: "2026-12-19",
  };

  const broken = detectNewPersonalRecords(prev, next);
  assert.deepEqual(
    broken.map(b => b.key),
    ["bestGrowthSessionDps", "bestDayLifeDps", "bestDayLifePoints"],
  );
  assert.equal(broken[0].delta, 1.2);
  assert.equal(broken[0].isFirstRecord, false);

  const progress = calculateDpsRankProgress(6.75);
  assert.equal(progress.currentFloor, 6);
  assert.equal(progress.nextTarget, 7.5);
  assert.equal(progress.progressRatio, 0.5);
  assert.equal(progress.remainingDps, 0.8);
});

test("calculateMonthlyPersonalRecords scopes records to the current calendar month", () => {
  const now = new Date("2026-12-19T02:15:00+08:00");
  const recs = [
    makeActivity({ id: "nov-outlier", decimal_hours: 10, points: 500, focus_score: 10, created_at: "2026-11-19T10:00:00+08:00" }),
    makeActivity({ id: "dec-valid", decimal_hours: 2, points: 32, focus_score: 8, created_at: "2026-12-10T10:00:00+08:00" }),
  ];
  const spds = [
    makeSpend({ id: "nov-play", actual_minutes: 60, enjoyment_score: 10, created_at: "2026-11-19T20:00:00+08:00" }),
    makeSpend({ id: "dec-play", actual_minutes: 60, enjoyment_score: 7.5, created_at: "2026-12-10T20:00:00+08:00" }),
  ];

  const monthly = calculateMonthlyPersonalRecords(recs, spds, now);
  assert.equal(monthly.bestDayLifePoints, 47);
  assert.equal(monthly.bestDayLifePointsDate, "2026-12-10");
  assert.equal(monthly.bestGrowthSessionDps, 8);
  assert.equal(monthly.bestJoySessionDps, 7.5);
});
