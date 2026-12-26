import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateChecklistEffectiveReward, validateChecklistDraft } from "./checklist";
import { buildAiCoachBrief, buildCircadianHeatmap, evaluateMonthlyBackupReminder } from "./insights";
import type { ActivityRecord, EntertainmentSpend, UserCategory } from "./types";

function makeGrowth(overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  return {
    id: overrides.id || "g1",
    profile_id: "u1",
    category: overrides.category || "投资",
    hours: 1,
    minutes: 0,
    decimal_hours: overrides.decimal_hours ?? 1,
    focus_score: overrides.focus_score ?? 7,
    points: overrides.points ?? 14,
    earned_minutes: overrides.earned_minutes ?? 70,
    record_kind: overrides.record_kind ?? "growth",
    note: overrides.note ?? null,
    created_at: overrides.created_at || "2026-12-26T11:00:00+08:00",
  };
}

test("calculateChecklistEffectiveReward keeps 100% on time and decays 20% per overdue day with 20% floor", () => {
  const now = new Date("2026-12-26T12:00:00+08:00");

  const noDeadline = calculateChecklistEffectiveReward(100, null, now);
  assert.equal(noDeadline.status, "none");
  assert.equal(noDeadline.effectiveReward, 100);

  const dueToday = calculateChecklistEffectiveReward(100, "2026-12-26T23:59:59+08:00", now);
  assert.equal(dueToday.status, "due_today");
  assert.equal(dueToday.effectiveReward, 100);

  const overdue1 = calculateChecklistEffectiveReward(100, "2026-12-25T23:59:59+08:00", now);
  assert.equal(overdue1.status, "overdue");
  assert.equal(overdue1.overdueDays, 1);
  assert.equal(overdue1.effectiveReward, 80);

  const overdue2 = calculateChecklistEffectiveReward(100, "2026-12-24T23:59:59+08:00", now);
  assert.equal(overdue2.overdueDays, 2);
  assert.equal(overdue2.effectiveReward, 64);

  const overdue15 = calculateChecklistEffectiveReward(100, "2026-12-10T23:59:59+08:00", now);
  assert.equal(overdue15.effectiveReward, 20);

  const validated = validateChecklistDraft({
    category: "focus",
    title: "测试限时任务",
    next_step: "",
    notes: "",
    reward_minutes: 60,
    deadline_at: "2026-12-28",
  });
  assert.ok(validated.deadline_at && validated.deadline_at.includes("2026-12-28"));
});

test("buildCircadianHeatmap splits cross-hour spans and detects peak growth & danger play windows", () => {
  const now = new Date("2026-12-26T22:00:00+08:00");
  const records: ActivityRecord[] = [
    // 09:30 - 11:30 => 30m in 09h, 60m in 10h, 30m in 11h at score 8.5
    makeGrowth({ id: "g1", decimal_hours: 2, focus_score: 8.5, created_at: "2026-12-26T11:30:00+08:00" }),
  ];
  const spends: EntertainmentSpend[] = [
    // 22:00 - 23:30 => 60m in 22h, 30m in 23h at low score 3.5
    {
      id: "s1",
      profile_id: "u1",
      category: "刷推荐流",
      minutes: 100,
      actual_minutes: 90,
      enjoyment_score: 3.5,
      created_at: "2026-12-25T23:30:00+08:00",
    },
  ];

  const heatmap = buildCircadianHeatmap({ records, spends, days: 30, now });
  assert.equal(heatmap.buckets[9].growthMinutes, 30);
  assert.equal(heatmap.buckets[10].growthMinutes, 60);
  assert.equal(heatmap.buckets[11].growthMinutes, 30);
  assert.equal(heatmap.buckets[10].avgGrowthScore, 8.5);
  assert.equal(heatmap.peakGrowthWindow?.avgScore, 8.5);
  assert.equal(heatmap.buckets[22].lowPlayMinutes, 60);
  assert.equal(heatmap.buckets[23].lowPlayMinutes, 30);
  assert.equal(heatmap.dangerPlayWindow?.label, "22:00–00:00");
});

test("buildAiCoachBrief produces 4 cards and structured prompt including notes", () => {
  const now = new Date("2026-12-26T22:00:00+08:00");
  const records = [
    makeGrowth({ id: "g1", decimal_hours: 2, focus_score: 7.5, note: "财报复盘进入深度心流", created_at: "2026-12-26T11:00:00+08:00" }),
  ];
  const spends: EntertainmentSpend[] = [
    {
      id: "s1",
      profile_id: "u1",
      category: "刷推荐流",
      minutes: 70,
      actual_minutes: 60,
      enjoyment_score: 3.5,
      note: "投资完精力枯竭随手刷",
      created_at: "2026-12-26T12:15:00+08:00",
    },
  ];
  const categories: UserCategory[] = [
    { id: "c1", name: "投资", color: "#0EA5A4", kind: "growth", created_at: "2026-12-01T00:00:00Z" },
    { id: "c2", name: "健身", color: "#16A34A", kind: "growth", created_at: "2026-12-01T00:00:00Z" },
  ];
  const heatmap = buildCircadianHeatmap({ records, spends, days: 30, now });
  const brief = buildAiCoachBrief({
    records,
    spends,
    checklistItems: [],
    categories,
    gameLedgerEvents: [],
    heatmap,
    days: 14,
    now,
  });

  assert.equal(brief.cards.length, 4);
  assert.ok(brief.promptMarkdown.includes("财报复盘进入深度心流"));
  assert.ok(brief.promptMarkdown.includes("投资完精力枯竭随手刷"));
  assert.ok(brief.promptMarkdown.includes("黄金高能成长窗"));
});

test("evaluateMonthlyBackupReminder flags new month and clears after export or monthly dismiss", () => {
  const decNow = new Date("2026-12-26T12:00:00+08:00");
  const neverBackedUp = evaluateMonthlyBackupReminder({
    lastBackupAt: null,
    dismissedMonthKey: null,
    hasAnyRecords: true,
    now: decNow,
  });
  assert.equal(neverBackedUp.shouldRemind, true);
  assert.equal(neverBackedUp.badgeActive, true);

  const backedUpThisMonth = evaluateMonthlyBackupReminder({
    lastBackupAt: "2026-12-02T10:00:00+08:00",
    dismissedMonthKey: null,
    hasAnyRecords: true,
    now: decNow,
  });
  assert.equal(backedUpThisMonth.shouldRemind, false);
  assert.equal(backedUpThisMonth.badgeActive, false);

  const backedUpLastMonth = evaluateMonthlyBackupReminder({
    lastBackupAt: "2026-11-28T10:00:00+08:00",
    dismissedMonthKey: null,
    hasAnyRecords: true,
    now: decNow,
  });
  assert.equal(backedUpLastMonth.shouldRemind, true);

  const dismissed = evaluateMonthlyBackupReminder({
    lastBackupAt: "2026-11-28T10:00:00+08:00",
    dismissedMonthKey: "2026-12",
    hasAnyRecords: true,
    now: decNow,
  });
  assert.equal(dismissed.shouldRemind, false);
  assert.equal(dismissed.badgeActive, true);
});
