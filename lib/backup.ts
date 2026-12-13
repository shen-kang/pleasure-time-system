import type { ActivityRecord, EntertainmentSpend, GoalReward, TimeInterestRatePeriod, UserCategory, UserSettings } from "./types";
import { MAX_TIME_INTEREST_ANNUAL_RATE } from "./calculations";
import { isChecklistItem, type ChecklistItem } from "./checklist";

export const BACKUP_FORMAT = "pleasure-time-backup";
export const BACKUP_VERSION = 1;

export type PleasureBackup = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  data: {
    activityRecords: ActivityRecord[];
    entertainmentSpends: EntertainmentSpend[];
    categories: UserCategory[];
    goalRewards: GoalReward[];
    timeInterestRates?: TimeInterestRatePeriod[];
    checklistItems?: ChecklistItem[];
    settings: UserSettings | null;
  };
};

type BackupData = PleasureBackup["data"];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDateString(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isFiniteNumber(value: unknown) {
  return Number.isFinite(Number(value));
}

function assertRows(name: string, value: unknown, predicate: (row: Record<string, unknown>) => boolean) {
  if (!Array.isArray(value) || !value.every(row => isObject(row) && predicate(row))) {
    throw new Error(`${name} 数据不完整或格式不正确`);
  }
}

function isActivityRecord(row: Record<string, unknown>) {
  return typeof row.id === "string"
    && typeof row.category === "string"
    && row.category.trim().length > 0
    && isDateString(row.created_at)
    && [row.hours, row.minutes, row.decimal_hours, row.focus_score, row.points, row.earned_minutes].every(isFiniteNumber)
    && Number(row.hours) >= 0 && Number(row.hours) <= 24
    && Number(row.minutes) >= 0 && Number(row.minutes) <= 59
    && Number(row.focus_score) >= 0 && Number(row.focus_score) <= 10
    && (row.record_kind === undefined || row.record_kind === "growth" || row.record_kind === "neutral");
}

function isEntertainmentSpend(row: Record<string, unknown>) {
  return typeof row.id === "string"
    && isDateString(row.created_at)
    && isFiniteNumber(row.minutes)
    && Number(row.minutes) >= 0
    && Number(row.minutes) <= 2880;
}

function isCategory(row: Record<string, unknown>) {
  return typeof row.id === "string"
    && typeof row.name === "string"
    && row.name.trim().length > 0
    && typeof row.color === "string"
    && /^#[0-9a-f]{6}$/i.test(row.color)
    && isDateString(row.created_at)
    && (row.kind === undefined || row.kind === "growth" || row.kind === "neutral");
}

function isGoalReward(row: Record<string, unknown>) {
  return typeof row.id === "string"
    && ["daily", "rolling7", "rolling30", "rolling90", "rolling365"].includes(String(row.reward_type))
    && typeof row.period_key === "string"
    && row.period_key.length > 0
    && isDateString(row.awarded_at)
    && [row.window_days, row.target_points, row.bonus_rate, row.bonus_points, row.entertainment_minutes_per_point, row.earned_minutes].every(isFiniteNumber);
}

function isTimeInterestRate(row: Record<string, unknown>) {
  return typeof row.id === "string"
    && isDateString(row.effective_at)
    && isFiniteNumber(row.annual_rate_percent)
    && Number(row.annual_rate_percent) >= 0
    && Number(row.annual_rate_percent) <= MAX_TIME_INTEREST_ANNUAL_RATE;
}

function isSettings(value: unknown) {
  if (value === null) return true;
  if (!isObject(value)) return false;
  return isFiniteNumber(value.entertainment_minutes_per_point)
    && isFiniteNumber(value.reward_rate_min)
    && isFiniteNumber(value.reward_rate_max)
    && isFiniteNumber(value.entertainment_adjustment_percent)
    && (value.estimated_growth_points_per_hour === undefined || (
      isFiniteNumber(value.estimated_growth_points_per_hour)
      && Number(value.estimated_growth_points_per_hour) >= 0.1
      && Number(value.estimated_growth_points_per_hour) <= 100
    ))
    && (value.time_interest_annual_rate === undefined || (
      isFiniteNumber(value.time_interest_annual_rate)
      && Number(value.time_interest_annual_rate) >= 0
      && Number(value.time_interest_annual_rate) <= MAX_TIME_INTEREST_ANNUAL_RATE
    ))
    && (value.theme === "dark" || value.theme === "light")
    && typeof value.sound_enabled === "boolean";
}

export function createPleasureBackup(data: BackupData, exportedAt = new Date().toISOString()): PleasureBackup {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt,
    data,
  };
}

export function parsePleasureBackup(raw: string): PleasureBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("这不是有效的 JSON 备份文件");
  }

  if (!isObject(parsed) || parsed.format !== BACKUP_FORMAT || parsed.version !== BACKUP_VERSION || !isDateString(parsed.exportedAt) || !isObject(parsed.data)) {
    throw new Error("备份文件版本或基本结构不正确");
  }

  assertRows("成长记录", parsed.data.activityRecords, isActivityRecord);
  assertRows("游玩记录", parsed.data.entertainmentSpends, isEntertainmentSpend);
  assertRows("项目", parsed.data.categories, isCategory);
  assertRows("目标奖励", parsed.data.goalRewards, isGoalReward);
  if (parsed.data.timeInterestRates !== undefined) assertRows("时间利率", parsed.data.timeInterestRates, isTimeInterestRate);
  if (parsed.data.checklistItems !== undefined) assertRows("生活清单", parsed.data.checklistItems, isChecklistItem);
  if (!isSettings(parsed.data.settings)) throw new Error("设置数据格式不正确");

  return parsed as PleasureBackup;
}

export function backupRecordCount(backup: PleasureBackup) {
  return backup.data.activityRecords.length
    + backup.data.entertainmentSpends.length
    + backup.data.goalRewards.length
    + (backup.data.timeInterestRates?.length || 0)
    + (backup.data.checklistItems?.length || 0);
}
