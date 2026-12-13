import assert from "node:assert/strict";
import test from "node:test";
import { backupRecordCount, createPleasureBackup, parsePleasureBackup } from "./backup";

const exportedAt = "2026-08-26T12:00:00.000Z";

test("a complete backup round trips through JSON validation", () => {
  const backup = createPleasureBackup({
    activityRecords: [{
      id: "activity-1", profile_id: "user-1", category: "投资", hours: 1, minutes: 0,
      decimal_hours: 1, focus_score: 8, points: 16, earned_minutes: 64,
      record_kind: "growth", created_at: exportedAt,
    }],
    entertainmentSpends: [{ id: "spend-1", profile_id: "user-1", minutes: 30, created_at: exportedAt }],
    categories: [{ id: "category-1", name: "投资", color: "#0EA5A4", kind: "growth", created_at: exportedAt }],
    goalRewards: [{
      id: "reward-1", user_id: "user-1", reward_type: "daily", window_days: 1,
      target_points: 85, bonus_rate: 0.25, bonus_points: 21.25,
      entertainment_minutes_per_point: 4, earned_minutes: 85, period_key: "2026-08-26", awarded_at: exportedAt,
    }],
    timeInterestRates: [{
      id: "interest-1", user_id: "user-1", annual_rate_percent: 10000, effective_at: exportedAt,
    }],
    settings: {
      user_id: "user-1", entertainment_minutes_per_point: 4, reward_rate_min: 2, reward_rate_max: 6,
      entertainment_adjustment_percent: 30, estimated_growth_points_per_hour: 12, time_interest_annual_rate: 10000,
      theme: "light", sound_enabled: true, updated_at: exportedAt,
    },
  }, exportedAt);

  const parsed = parsePleasureBackup(JSON.stringify(backup));
  assert.equal(parsed.exportedAt, exportedAt);
  assert.equal(backupRecordCount(parsed), 4);
});

test("backup validation rejects malformed ledger rows", () => {
  const malformed = {
    format: "pleasure-time-backup",
    version: 1,
    exportedAt,
    data: { activityRecords: [{ id: "bad" }], entertainmentSpends: [], categories: [], goalRewards: [], settings: null },
  };
  assert.throws(() => parsePleasureBackup(JSON.stringify(malformed)), /成长记录/);
});
