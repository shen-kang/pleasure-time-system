import { addDays, isAfter, parseISO, startOfDay } from "date-fns";
import { GoalRewardType } from "@/lib/types";

type PointRecord = { created_at: string; points: number };
type MinuteRecord = { created_at: string; minutes: number };
const GROWTH_SCORE_POINT_MULTIPLIER = 2;

export type GoalDefinition = {
  type: GoalRewardType;
  label: string;
  shortLabel: string;
  days: number;
  targetPoints: number;
  bonusRate: number;
};

export const GOAL_DEFINITIONS: GoalDefinition[] = [
  { type: "daily", label: "今日目标", shortLabel: "日", days: 1, targetPoints: 80, bonusRate: 0.25 },
  { type: "rolling7", label: "近7日目标", shortLabel: "7日", days: 7, targetPoints: 560, bonusRate: 0.2 },
  { type: "rolling30", label: "近30日目标", shortLabel: "30日", days: 30, targetPoints: 2400, bonusRate: 0.15 },
  { type: "rolling365", label: "近365日目标", shortLabel: "年", days: 365, targetPoints: 29200, bonusRate: 0.1 },
];

export function normalizeRewardRange(minimum: number, maximum: number) {
  const roundedMinimum = Math.round(Math.max(0.1, minimum) * 10) / 10;
  const roundedMaximum = Math.round(Math.max(0.1, maximum) * 10) / 10;
  return {
    minimum: Math.min(roundedMinimum, roundedMaximum),
    maximum: Math.max(roundedMinimum, roundedMaximum),
  };
}

export function drawRewardRate(minimum: number, maximum: number, randomValue = Math.random()) {
  const range = normalizeRewardRange(minimum, maximum);
  const minimumTenths = Math.round(range.minimum * 10);
  const maximumTenths = Math.round(range.maximum * 10);
  const stepCount = maximumTenths - minimumTenths + 1;
  const safeRandomValue = Math.min(1 - Number.EPSILON, Math.max(0, randomValue));
  return (minimumTenths + Math.floor(safeRandomValue * stepCount)) / 10;
}

export function calculateActivityRewards(durationSeconds: number, focusScore: number, rewardRate: number) {
  const safeSeconds = Math.max(0, durationSeconds);
  const decimalHours = safeSeconds / 3600;
  const points = decimalHours * focusScore * GROWTH_SCORE_POINT_MULTIPLIER;
  return {
    decimalHours,
    points,
    earnedMinutes: points * rewardRate,
  };
}

export function calculateActivityRewardRange(
  durationSeconds: number,
  focusScore: number,
  minimumRewardRate: number,
  maximumRewardRate: number,
) {
  const range = normalizeRewardRange(minimumRewardRate, maximumRewardRate);
  const base = calculateActivityRewards(durationSeconds, focusScore, 0);
  return {
    decimalHours: base.decimalHours,
    points: base.points,
    minimumEarnedMinutes: base.points * range.minimum,
    maximumEarnedMinutes: base.points * range.maximum,
    expectedEarnedMinutes: base.points * ((range.minimum + range.maximum) / 2),
  };
}

export function calculateLuckIndex(rewardRate: number, minimumRewardRate: number, maximumRewardRate: number) {
  const range = normalizeRewardRange(minimumRewardRate, maximumRewardRate);
  const baseline = (range.minimum + range.maximum) / 2;
  const safeRewardRate = Math.max(0, Number.isFinite(rewardRate) ? rewardRate : 0);
  return baseline > 0 ? safeRewardRate / baseline * 100 : 0;
}

export function calculateEntertainmentCharge(
  actualMinutes: number,
  score: number,
  maximumAdjustmentPercent: number,
) {
  const safeActualMinutes = Math.max(0, Number.isFinite(actualMinutes) ? actualMinutes : 0);
  const safeScore = Math.min(10, Math.max(0, Number.isFinite(score) ? score : 5));
  const safeMaximumAdjustmentPercent = Math.min(100, Math.max(0,
    Number.isFinite(maximumAdjustmentPercent) ? maximumAdjustmentPercent : 0,
  ));
  const adjustmentPercent = ((5 - safeScore) / 5) * safeMaximumAdjustmentPercent;
  const multiplier = 1 + adjustmentPercent / 100;

  return {
    actualMinutes: safeActualMinutes,
    score: safeScore,
    maximumAdjustmentPercent: safeMaximumAdjustmentPercent,
    adjustmentPercent,
    multiplier,
    chargedMinutes: safeActualMinutes * multiplier,
  };
}

export function calculateStoredMinutes(
  activityEarnedMinutes: number,
  goalRewardMinutes: number,
  deductedMinutes: number,
) {
  return activityEarnedMinutes + goalRewardMinutes - deductedMinutes;
}

export function sumRollingPoints(records: PointRecord[], days: number, now = new Date()) {
  const start = startOfDay(addDays(now, -(days - 1)));
  return records
    .filter(record => {
      const createdAt = parseISO(record.created_at);
      return !isAfter(start, createdAt) && !isAfter(createdAt, now);
    })
    .reduce((total, record) => total + record.points, 0);
}

export function sumGoalRoundPoints(
  records: PointRecord[],
  days: number,
  latestRewardAt?: string,
  now = new Date(),
) {
  const rollingStart = startOfDay(addDays(now, -(days - 1)));
  const rewardStart = latestRewardAt ? parseISO(latestRewardAt) : null;
  const start = rewardStart && isAfter(rewardStart, rollingStart) ? rewardStart : rollingStart;

  return records
    .filter(record => {
      const createdAt = parseISO(record.created_at);
      const startsThisRound = rewardStart ? isAfter(createdAt, start) : !isAfter(start, createdAt);
      return startsThisRound && !isAfter(createdAt, now);
    })
    .reduce((total, record) => total + Number(record.points), 0);
}

export function calculateGoalBonus(targetPoints: number, bonusRate: number, entertainmentMinutesPerPoint: number) {
  const bonusPoints = targetPoints * bonusRate;
  return {
    bonusPoints,
    earnedMinutes: bonusPoints * entertainmentMinutesPerPoint,
  };
}

export function calculateGoalBonusRange(
  targetPoints: number,
  bonusRate: number,
  minimumRewardRate: number,
  maximumRewardRate: number,
) {
  const range = normalizeRewardRange(minimumRewardRate, maximumRewardRate);
  const bonusPoints = targetPoints * bonusRate;
  return {
    bonusPoints,
    minimumEarnedMinutes: bonusPoints * range.minimum,
    maximumEarnedMinutes: bonusPoints * range.maximum,
  };
}

export function calculateRollingEntertainmentAverageHours(records: MinuteRecord[], days: number, now = new Date()) {
  if (days <= 0) return 0;
  const start = startOfDay(addDays(now, -(days - 1)));
  const totalMinutes = records
    .filter(record => {
      const createdAt = parseISO(record.created_at);
      return !isAfter(start, createdAt) && !isAfter(createdAt, now);
    })
    .reduce((total, record) => total + Number(record.minutes), 0);
  return totalMinutes / 60 / days;
}
