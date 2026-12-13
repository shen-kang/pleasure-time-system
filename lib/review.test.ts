import assert from "node:assert/strict";
import test from "node:test";
import { buildPeriodReview, completedAnalyticsRange } from "./review";
import { formatBusinessDate } from "./timezone";
import type { ActivityRecord, EntertainmentSpend, GoalReward } from "./types";

function shanghaiDate(value: string) {
  return new Date(`${value}+08:00`);
}

function activity(id: string, date: Date, category: string, points: number, earnedMinutes: number): ActivityRecord {
  return {
    id, profile_id: "user-1", category, hours: 1, minutes: 0, decimal_hours: 1,
    focus_score: 8, points, earned_minutes: earnedMinutes, record_kind: "growth", created_at: date.toISOString(),
  };
}

function spend(id: string, date: Date, minutes: number): EntertainmentSpend {
  return { id, profile_id: "user-1", minutes, created_at: date.toISOString() };
}

test("period review summarizes the selected window and compares the previous window", () => {
  const now = shanghaiDate("2026-08-26T18:00:00");
  const records = [
    activity("today", shanghaiDate("2026-08-26T10:00:00"), "今日项目", 999, 999),
    activity("a1", shanghaiDate("2026-08-25T10:00:00"), "投资", 90, 180),
    activity("a2", shanghaiDate("2026-08-24T10:00:00"), "阅读", 40, 80),
    activity("a3", shanghaiDate("2026-08-18T10:00:00"), "投资", 65, 120),
  ];
  const spends = [
    spend("today-spend", shanghaiDate("2026-08-26T12:00:00"), 999),
    spend("s1", shanghaiDate("2026-08-25T12:00:00"), 120),
    spend("s2", shanghaiDate("2026-08-24T12:00:00"), 60),
    spend("s3", shanghaiDate("2026-08-18T12:00:00"), 90),
  ];
  const rewards: GoalReward[] = [{
    id: "r1", user_id: "user-1", reward_type: "daily", window_days: 1, target_points: 85,
    bonus_rate: 0.25, bonus_points: 21.25, entertainment_minutes_per_point: 4,
    earned_minutes: 85, period_key: "2026-08-25", awarded_at: shanghaiDate("2026-08-25T13:00:00").toISOString(),
  }];

  const review = buildPeriodReview(records, spends, rewards, "week", now);
  assert.equal(review.topGrowthCategory, "投资");
  assert.equal(review.peakPlayDate, "08月25日");
  assert.equal(review.goalHitDays, 1);
  assert.equal(Number(review.pointsChangePercent?.toFixed(1)), 100);
  assert.equal(Number(review.playChangePercent?.toFixed(1)), 100);
  assert.equal(review.balanceDeltaMinutes, 165);
  assert.equal(review.interestDeltaMinutes, 0);
});

test("completed analytics ranges end yesterday", () => {
  const now = new Date("2026-08-26T16:05:00.000Z");
  const week = completedAnalyticsRange("week", now);
  const month = completedAnalyticsRange("month", now);
  assert.equal(week.start.toISOString(), "2026-08-19T16:00:00.000Z");
  assert.equal(week.end.toISOString(), "2026-08-26T15:59:59.999Z");
  assert.equal(formatBusinessDate(week.start, "date-key"), "2026-08-20");
  assert.equal(formatBusinessDate(week.end, "date-key"), "2026-08-26");
  assert.equal(week.days, 7);
  assert.equal(formatBusinessDate(month.start, "date-key"), "2026-07-28");
  assert.equal(month.days, 30);
});

test("period review excludes the new Shanghai day immediately after midnight", () => {
  const now = new Date("2026-09-11T16:30:00.000Z");
  const records = [
    activity("yesterday", new Date("2026-09-11T15:30:00.000Z"), "阅读", 80, 80),
    activity("today", new Date("2026-09-11T16:10:00.000Z"), "投资", 999, 999),
  ];

  const review = buildPeriodReview(records, [], [], "week", now);
  assert.equal(review.topGrowthCategory, "阅读");
  assert.equal(review.goalHitDays, 1);
});
