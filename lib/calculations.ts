import { addDays, isAfter, parseISO, startOfDay } from "date-fns";
import { GoalRewardType } from "@/lib/types";

type PointRecord = { created_at: string; points: number };
type MinuteRecord = { created_at: string; minutes: number };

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

export function calculateActivityRewards(durationSeconds: number, focusScore: number, rewardRate: number) {
  const safeSeconds = Math.max(0, durationSeconds);
  const decimalHours = safeSeconds / 3600;
  const points = decimalHours * focusScore;
  return {
    decimalHours,
    points,
    earnedMinutes: points * rewardRate,
  };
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
