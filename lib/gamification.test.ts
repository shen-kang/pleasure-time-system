import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BOSS_REWARD_MINUTES,
  DAILY_NET_SETTLEMENT_START_DATE,
  ZERO_IDLE_REWARD_MINUTES,
  buildDailyNetHistory,
  buildDailyQuests,
  buildYesterdayReport,
  calculateCharacterProgress,
  calculateDailyNetSettlementBase,
  calculateDailyStreak,
  calculateFlowBoostedRange,
  calculateSkillTree,
  classifyRewardRarity,
  getFlowStage,
} from "./gamification";
import type { ActivityRecord, UserCategory } from "./types";

function makeRecord(overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  return {
    id: overrides.id || "rec-1",
    profile_id: "u1",
    category: "编程",
    hours: 1,
    minutes: 0,
    decimal_hours: 1,
    focus_score: 10,
    points: 20,
    earned_minutes: 80,
    entertainment_minutes_per_point: 4,
    duration_seconds: 3600,
    record_kind: "growth",
    created_at: "2026-12-17T12:00:00+08:00",
    ...overrides,
  };
}

test("classifyRewardRarity covers N/R/SR/SSR and UR crit tiers", () => {
  assert.equal(classifyRewardRarity(2.4, 2, 6).code, "N");
  assert.equal(classifyRewardRarity(3.5, 2, 6).code, "R");
  assert.equal(classifyRewardRarity(4.6, 2, 6).code, "SR");
  assert.equal(classifyRewardRarity(5.6, 2, 6).code, "SSR");
  assert.equal(classifyRewardRarity(4.0, 2, 6, true).code, "UR");
  assert.equal(classifyRewardRarity(7.5, 2, 6, false).code, "UR");
});

test("flow stages advance at 25/50/90 minutes and stack properly with lucky dice", () => {
  assert.equal(getFlowStage(0).stage, 0);
  assert.equal(getFlowStage(25 * 60).stage, 1);
  assert.equal(getFlowStage(50 * 60).stage, 2);
  assert.equal(getFlowStage(90 * 60).stage, 3);

  const flow1 = calculateFlowBoostedRange(2, 6, 25 * 60, false);
  assert.equal(flow1.effectiveMinimum, 2.4);

  const flow3 = calculateFlowBoostedRange(2, 6, 90 * 60, false);
  assert.equal(flow3.effectiveMinimum, 3.4);

  // Lucky dice lifts floor to 70% even at 0 min, overriding flow stage 3's 35%
  const withDice = calculateFlowBoostedRange(2, 6, 90 * 60, true);
  assert.equal(withDice.effectiveFloorRatio, 0.7);
  assert.equal(withDice.effectiveMinimum, 4.8);
});

test("character progress levels up every 10 effective hours and skips neutral records", () => {
  const empty = calculateCharacterProgress([]);
  assert.equal(empty.level, 1);
  assert.equal(empty.totalEffectiveHours, 0);
  assert.equal(empty.title, "见习玩家");

  // 100 points = 10 effective hours -> Lv.2 (0.0 / 10)
  const exact10 = calculateCharacterProgress([
    makeRecord({ id: "g1", points: 100, decimal_hours: 10 }),
    makeRecord({ id: "n1", points: 999, decimal_hours: 50, record_kind: "neutral" }),
  ]);
  assert.equal(exact10.totalEffectiveHours, 10);
  assert.equal(exact10.totalRawHours, 10);
  assert.equal(exact10.level, 2);
  assert.equal(exact10.currentLevelHours, 0);
  assert.equal(exact10.remainingHours, 10);

  // 250 points = 25 effective hours -> Lv.3 (5.0 / 10)
  const exact25 = calculateCharacterProgress([
    makeRecord({ id: "g2", points: 250, decimal_hours: 25 }),
  ]);
  assert.equal(exact25.totalEffectiveHours, 25);
  assert.equal(exact25.level, 3);
  assert.equal(exact25.currentLevelHours, 5);
  assert.equal(exact25.remainingHours, 5);
});

test("skill tree uses unified 10 effective hours/level and log radar scaling", () => {
  const categories: UserCategory[] = [
    { id: "c1", name: "投资", color: "#0EA5A4", kind: "growth", created_at: "2026-12-01T00:00:00Z" },
    { id: "c2", name: "健身", color: "#16A34A", kind: "growth", created_at: "2026-12-01T00:00:00Z" },
    { id: "c3", name: "睡眠", color: "#6366F1", kind: "neutral", created_at: "2026-12-01T00:00:00Z" },
  ];
  // 投资: 6840 pts = 684 effective hours -> Lv.69; 健身: 200 pts = 20 effective hours -> Lv.3
  const records = [
    makeRecord({ id: "r1", category: "投资", points: 6840, decimal_hours: 633 }),
    makeRecord({ id: "r2", category: "健身", points: 200, decimal_hours: 20.5 }),
  ];
  const character = calculateCharacterProgress(records);
  const tree = calculateSkillTree(records, categories);
  assert.equal(tree.length, 2);
  assert.equal(tree[0].name, "投资");
  assert.equal(tree[0].effectiveHours, 684);
  assert.equal(tree[0].level, 69);
  assert.equal(tree[0].radarScore, 100);
  assert.equal(tree[1].name, "健身");
  assert.equal(tree[1].effectiveHours, 20);
  assert.equal(tree[1].level, 3);
  // Log scaling preserves visible contour
  assert.ok(tree[1].radarScore >= 40 && tree[1].radarScore < 80);
  // Unified scale guarantees overall character level >= highest individual skill level
  assert.ok(character.level >= tree[0].level);
});

test("daily streak counts consecutive Shanghai days and respects streak shields", () => {
  const now = new Date("2026-12-18T10:00:00+08:00");
  const records = [
    makeRecord({ id: "d15", points: 80, created_at: "2026-12-15T20:00:00+08:00" }),
    makeRecord({ id: "d16", points: 75, created_at: "2026-12-16T20:00:00+08:00" }),
    // 2026-12-17 missed
  ];

  const unshielded = calculateDailyStreak(records, [], 75, now);
  assert.equal(unshielded.currentStreak, 0);
  assert.equal(unshielded.longestStreak, 2);
  assert.equal(unshielded.yesterdayDateKey, "2026-12-17");
  assert.equal(unshielded.yesterdayMissed, true);
  assert.equal(unshielded.canShieldYesterday, true);

  const shielded = calculateDailyStreak(records, ["2026-12-17"], 75, now);
  assert.equal(shielded.currentStreak, 3);
  assert.equal(shielded.yesterdayMissed, false);
  assert.equal(shielded.yesterdayProtected, true);
  assert.equal(shielded.canShieldYesterday, false);

  // Today reaching 75 adds +1 immediately
  const withToday = calculateDailyStreak(
    [...records, makeRecord({ id: "d18", points: 75, created_at: "2026-12-18T09:00:00+08:00" })],
    ["2026-12-17"],
    75,
    now,
  );
  assert.equal(withToday.currentStreak, 4);
  assert.equal(withToday.todayCompleted, true);
});

test("daily quests are deterministic per user/day and evaluate progress", () => {
  const records = [
    makeRecord({ id: "q1", category: "编程", points: 45, decimal_hours: 1, duration_seconds: 3600, focus_score: 9.5, created_at: "2026-12-18T10:00:00+08:00" }),
    makeRecord({ id: "q2", category: "阅读", points: 35, decimal_hours: 2, duration_seconds: 7200, focus_score: 8.5, created_at: "2026-12-18T14:00:00+08:00" }),
  ];

  const first = buildDailyQuests("user-abc", "2026-12-18", records, 0);
  const second = buildDailyQuests("user-abc", "2026-12-18", records, 0);
  assert.equal(first.length, 3);
  assert.deepEqual(first.map(q => q.id), second.map(q => q.id));
  assert.ok(first.every(q => q.completed));
});

test("yesterday report grades performance S/A/B/C and validates zero-idle eligibility", () => {
  const now = new Date("2026-12-18T09:00:00+08:00");
  const report = buildYesterdayReport({
    records: [
      makeRecord({
        id: "y1",
        category: "深度工作",
        points: 115,
        decimal_hours: 3,
        earned_minutes: 460,
        entertainment_minutes_per_point: 4,
        is_crit: true,
        created_at: "2026-12-17T15:00:00+08:00",
      }),
    ],
    spends: [
      { id: "s1", profile_id: "u1", minutes: 60, created_at: "2026-12-17T21:00:00+08:00" },
    ],
    goalRewards: [],
    gameLedgerEvents: [],
    timeInterestRates: [],
    idleTriggers: [],
    rewardRateMin: 2,
    rewardRateMax: 6,
    now,
  });

  assert.equal(report.yesterdayDateKey, "2026-12-17");
  assert.equal(report.grade, "S");
  assert.equal(report.mvpSkill, "深度工作");
  assert.equal(report.critCount, 1);
  assert.equal(report.zeroIdleEligible, true);
  assert.equal(BOSS_REWARD_MINUTES, 40);
  assert.equal(ZERO_IDLE_REWARD_MINUTES, 30);
});

test("calculateDailyNetSettlementBase computes 1x bonus/penalty without periodic blind boxes or recursive compounding", () => {
  assert.equal(DAILY_NET_SETTLEMENT_START_DATE, "2026-12-21");

  const gainBase = calculateDailyNetSettlementBase({
    businessDate: "2026-12-21",
    records: [
      makeRecord({ id: "g1", earned_minutes: 90, record_kind: "growth", created_at: "2026-12-21T10:00:00+08:00" }),
      makeRecord({ id: "n1", earned_minutes: 50, record_kind: "neutral", created_at: "2026-12-21T12:00:00+08:00" }),
      makeRecord({ id: "other", earned_minutes: 100, record_kind: "growth", created_at: "2026-12-20T23:55:00+08:00" }),
    ],
    spends: [
      { id: "s1", profile_id: "u1", minutes: 80, created_at: "2026-12-21T20:00:00+08:00" },
    ],
    gameLedgerEvents: [
      { id: "e1", event_type: "checklist_reward", title: "任务赏金", delta_minutes: 15, created_at: "2026-12-21T15:00:00+08:00" },
      { id: "e2", event_type: "zero_idle_reward", title: "零闲置奖", delta_minutes: 30, created_at: "2026-12-21T09:00:00+08:00" },
      // Prior day's 00:00 settlement must NOT count into 2026-12-21
      { id: "e3", event_type: "daily_net_bonus", title: "昨日净挣结算", delta_minutes: 60, created_at: "2026-12-21T00:00:00+08:00" },
    ],
  });
  assert.equal(gainBase.activityEarned, 90);
  assert.equal(gainBase.dailyBonusEarned, 45);
  assert.equal(gainBase.spent, 80);
  assert.equal(gainBase.net, 55);
  assert.equal(gainBase.settlementDelta, 27.5);
  assert.equal(gainBase.eventKey, "daily-net-2026-12-21");

  const lossBase = calculateDailyNetSettlementBase({
    businessDate: "2026-12-22",
    records: [
      makeRecord({ id: "g2", earned_minutes: 40, record_kind: "growth", created_at: "2026-12-22T10:00:00+08:00" }),
    ],
    spends: [
      { id: "s2", profile_id: "u1", minutes: 125.5, created_at: "2026-12-22T22:00:00+08:00" },
    ],
    gameLedgerEvents: [
      // Prior day's penalty must NOT cascade into 2026-12-22
      { id: "e4", event_type: "daily_net_penalty", title: "昨日追扣", delta_minutes: -50, created_at: "2026-12-22T00:00:00+08:00" },
    ],
  });
  assert.equal(lossBase.net, -85.5);
  assert.equal(lossBase.settlementDelta, -42.75);
});

test("buildDailyNetHistory builds daily net series and aligns yesterday leveraged settlement", () => {
  const now = new Date("2026-12-25T09:00:00+08:00");
  const records = [
    makeRecord({ id: "g23", earned_minutes: 120, record_kind: "growth", created_at: "2026-12-23T14:00:00+08:00" }),
    makeRecord({ id: "g24", earned_minutes: 100, record_kind: "growth", created_at: "2026-12-24T15:00:00+08:00" }),
  ];
  const spends = [
    { id: "s23", profile_id: "u1", minutes: 50, created_at: "2026-12-23T21:00:00+08:00" },
    { id: "s24", profile_id: "u1", minutes: 241.5, created_at: "2026-12-24T22:00:00+08:00" },
  ];
  const gameLedgerEvents = [
    { id: "e1", event_type: "zero_idle_reward" as const, title: "零闲置奖", delta_minutes: 30, created_at: "2026-12-24T09:00:00+08:00" },
    {
      id: "e2",
      event_type: "daily_net_penalty" as const,
      event_key: "daily-net-2026-12-24",
      title: "每日净耗 1 倍追扣 (2026-12-24)",
      delta_minutes: -111.5,
      metadata: { business_date: "2026-12-24" },
      created_at: "2026-12-25T00:00:00+08:00",
    },
  ];

  const series = buildDailyNetHistory({ records, spends, gameLedgerEvents, days: 3, now });
  assert.equal(series.length, 3);
  assert.equal(series[0].dateKey, "2026-12-22");
  assert.equal(series[0].netMinutes, 0);
  assert.equal(series[1].dateKey, "2026-12-23");
  assert.equal(series[1].netMinutes, 70);
  assert.equal(series[2].dateKey, "2026-12-24");
  assert.equal(series[2].reserveMinutes, 130);
  assert.equal(series[2].spentMinutes, 241.5);
  assert.equal(series[2].netMinutes, -111.5);
  assert.equal(series[2].settlementMinutes, -111.5);
  assert.equal(series[2].totalEffectMinutes, -223);

  const report = buildYesterdayReport({
    records,
    spends,
    goalRewards: [],
    gameLedgerEvents,
    timeInterestRates: [],
    idleTriggers: [],
    rewardRateMin: 3,
    rewardRateMax: 7,
    now,
  });
  assert.equal(report.dailyBaseReserveMinutes, 130);
  assert.equal(report.dailyBaseSpentMinutes, 241.5);
  assert.equal(report.dailyBaseNetMinutes, -111.5);
  assert.equal(report.dailyNetSettlementMinutes, -111.5);
  assert.equal(report.dailyTotalLeveragedNetMinutes, -223);
});
