import { parseISO } from "date-fns";
import { GoalRewardType, TimeInterestRatePeriod } from "@/lib/types";
import { addBusinessDays, endOfBusinessDay, formatBusinessDate, startOfBusinessDay } from "@/lib/timezone";

type PointRecord = { created_at: string; points: number; decimal_hours?: number };
type MinuteRecord = { created_at: string; minutes: number };
export type QuotaLedgerEvent = {
  at: string;
  kind: "activity" | "reward" | "spend";
  minutes: number;
};
const GROWTH_SCORE_POINT_MULTIPLIER = 2;
export const MAX_TIME_INTEREST_ANNUAL_RATE = 10_000;

export const GOAL_DENSITY_TIER1_THRESHOLD = 6;
export const GOAL_DENSITY_TIER2_THRESHOLD = 7;

export type GoalDefinition = {
  type: GoalRewardType;
  label: string;
  shortLabel: string;
  days: number;
  targetPoints: number;
  bonusRate: number;
  densityTier1BonusRate: number;
  densityTier2BonusRate: number;
};

export const GOAL_DEFINITIONS: GoalDefinition[] = [
  { type: "daily", label: "今日目标", shortLabel: "日", days: 1, targetPoints: 75, bonusRate: 0.1, densityTier1BonusRate: 0.08, densityTier2BonusRate: 0.15 },
  { type: "rolling7", label: "近7日目标", shortLabel: "7日", days: 7, targetPoints: 504, bonusRate: 0.08, densityTier1BonusRate: 0.06, densityTier2BonusRate: 0.12 },
  { type: "rolling30", label: "近30日目标", shortLabel: "30日", days: 30, targetPoints: 2070, bonusRate: 0.06, densityTier1BonusRate: 0.05, densityTier2BonusRate: 0.1 },
  { type: "rolling90", label: "近90日目标", shortLabel: "季", days: 90, targetPoints: 5940, bonusRate: 0.04, densityTier1BonusRate: 0.04, densityTier2BonusRate: 0.08 },
  { type: "rolling365", label: "近365日目标", shortLabel: "年", days: 365, targetPoints: 22995, bonusRate: 0.02, densityTier1BonusRate: 0.03, densityTier2BonusRate: 0.06 },
];

export function resolveGoalEffectiveBonusRate(
  goal: Pick<GoalDefinition, "bonusRate" | "densityTier1BonusRate" | "densityTier2BonusRate">,
  roundGrowthDps: number,
): {
  baseRate: number;
  densityBonusRate: number;
  effectiveRate: number;
  tier: 0 | 1 | 2;
} {
  const safeDps = Number.isFinite(roundGrowthDps) ? roundGrowthDps : 0;
  if (safeDps >= GOAL_DENSITY_TIER2_THRESHOLD) {
    return {
      baseRate: goal.bonusRate,
      densityBonusRate: goal.densityTier2BonusRate,
      effectiveRate: Number((goal.bonusRate + goal.densityTier2BonusRate).toFixed(4)),
      tier: 2,
    };
  }
  if (safeDps >= GOAL_DENSITY_TIER1_THRESHOLD) {
    return {
      baseRate: goal.bonusRate,
      densityBonusRate: goal.densityTier1BonusRate,
      effectiveRate: Number((goal.bonusRate + goal.densityTier1BonusRate).toFixed(4)),
      tier: 1,
    };
  }
  return {
    baseRate: goal.bonusRate,
    densityBonusRate: 0,
    effectiveRate: goal.bonusRate,
    tier: 0,
  };
}

const MILLISECONDS_PER_INTEREST_YEAR = 365 * 24 * 60 * 60 * 1000;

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
  const safeRandomValue = Math.min(1 - Number.EPSILON, Math.max(0, randomValue));
  const bucket = Math.floor(safeRandomValue * 101);
  const rewardRate = range.minimum + (range.maximum - range.minimum) * bucket / 100;
  return Number(rewardRate.toFixed(4));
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
  return baseline > 0 ? Number((safeRewardRate / baseline * 100).toFixed(4)) : 0;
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

export function calculateNetMinutes(
  activityEarnedMinutes: number,
  goalRewardMinutes: number,
  deductedMinutes: number,
) {
  return activityEarnedMinutes + goalRewardMinutes - deductedMinutes;
}

export function calculateQuotaBalances(
  events: QuotaLedgerEvent[],
  ratePeriods: TimeInterestRatePeriod[] = [],
  now = new Date(),
) {
  const priority: Record<QuotaLedgerEvent["kind"], number> = {
    activity: 0,
    reward: 1,
    spend: 2,
  };
  const nowMs = now.getTime();
  const ordered = [
    ...events.map((event, index) => ({
      entryType: "ledger" as const,
      ...event,
      index,
      timestamp: parseISO(event.at).getTime(),
      order: priority[event.kind],
    })),
    ...ratePeriods.map((period, index) => ({
      entryType: "rate" as const,
      period,
      index,
      timestamp: parseISO(period.effective_at).getTime(),
      order: 3,
    })),
  ]
    .filter(entry => Number.isFinite(entry.timestamp) && entry.timestamp <= nowMs)
    .filter(entry => entry.entryType === "rate" || Number.isFinite(entry.minutes))
    .sort((a, b) => a.timestamp - b.timestamp || a.order - b.order || a.index - b.index);

  let balanceMinutes = 0;
  let principalMinutes = 0;
  let interestEarnedMinutes = 0;
  let currentAnnualRate: number | null = null;
  let previousTimestamp: number | null = null;

  const accrueTo = (timestamp: number) => {
    if (previousTimestamp === null || timestamp <= previousTimestamp || currentAnnualRate === null || currentAnnualRate <= 0 || balanceMinutes <= 0) {
      previousTimestamp = timestamp;
      return;
    }
    const elapsedYears = (timestamp - previousTimestamp) / MILLISECONDS_PER_INTEREST_YEAR;
    const interest = balanceMinutes * (Math.pow(1 + currentAnnualRate / 100, elapsedYears) - 1);
    balanceMinutes += interest;
    interestEarnedMinutes += interest;
    previousTimestamp = timestamp;
  };

  ordered.forEach(entry => {
    accrueTo(entry.timestamp);
    if (entry.entryType === "rate") {
      const annualRate = Number(entry.period.annual_rate_percent);
      currentAnnualRate = Number.isFinite(annualRate)
        ? Math.min(MAX_TIME_INTEREST_ANNUAL_RATE, Math.max(0, annualRate))
        : 0;
      return;
    }
    const minutes = Math.max(0, Number(entry.minutes));
    const signedMinutes = entry.kind === "spend" ? -minutes : minutes;
    balanceMinutes += signedMinutes;
    principalMinutes += signedMinutes;
  });

  accrueTo(nowMs);
  const normalizeZero = (value: number) => Math.abs(value) < 1e-9 ? 0 : value;
  return {
    balanceMinutes: normalizeZero(balanceMinutes),
    totalMinutes: normalizeZero(balanceMinutes),
    principalMinutes: normalizeZero(principalMinutes),
    interestEarnedMinutes: normalizeZero(interestEarnedMinutes),
  };
}

export function getCurrentTimeInterestAnnualRate(
  ratePeriods: TimeInterestRatePeriod[],
  fallbackRate = 0,
  now = new Date(),
) {
  const nowMs = now.getTime();
  const latestRate = ratePeriods
    .map(period => ({ rate: Number(period.annual_rate_percent), timestamp: parseISO(period.effective_at).getTime() }))
    .filter(period => Number.isFinite(period.rate) && Number.isFinite(period.timestamp) && period.timestamp <= nowMs)
    .sort((a, b) => b.timestamp - a.timestamp)[0]?.rate;
  const rate = latestRate ?? fallbackRate;
  return Number.isFinite(rate)
    ? Math.min(MAX_TIME_INTEREST_ANNUAL_RATE, Math.max(0, rate))
    : 0;
}

export function sumRollingPoints(records: PointRecord[], days: number, now = new Date()) {
  const start = addBusinessDays(now, -(days - 1));
  return records
    .filter(record => {
      const createdAt = parseISO(record.created_at);
      return createdAt.getTime() >= start.getTime() && createdAt.getTime() <= now.getTime();
    })
    .reduce((total, record) => total + record.points, 0);
}

export function sumGoalRoundPoints(
  records: PointRecord[],
  days: number,
  latestRewardAt?: string,
  now = new Date(),
) {
  return summarizeGoalRoundPoints(records, days, latestRewardAt, now).points;
}

export function summarizeGoalRoundPoints(
  records: PointRecord[],
  days: number,
  latestRewardAt?: string,
  now = new Date(),
) {
  if (days <= 0) {
    return {
      points: 0,
      hours: 0,
      growthDps: 0,
      activeDays: 0,
      averagePointsPerActiveDay: 0,
      includesToday: false,
      completedPoints: 0,
      completedActiveDays: 0,
      averagePointsPerCompletedActiveDay: 0,
    };
  }
  const rollingStart = addBusinessDays(now, -(days - 1));
  const rewardStart = latestRewardAt ? parseISO(latestRewardAt) : null;
  const start = rewardStart && rewardStart.getTime() > rollingStart.getTime() ? rewardStart : rollingStart;
  const todayStart = startOfBusinessDay(now);

  const activeDayKeys = new Set<string>();
  const completedActiveDayKeys = new Set<string>();
  let completedPoints = 0;
  let hours = 0;
  const points = records
    .filter(record => {
      const createdAt = parseISO(record.created_at);
      const startsThisRound = rewardStart ? createdAt.getTime() > start.getTime() : createdAt.getTime() >= start.getTime();
      return startsThisRound && createdAt.getTime() <= now.getTime();
    })
    .reduce((total, record) => {
      const createdAt = parseISO(record.created_at);
      const recordPoints = Number(record.points);
      const recordHours = Math.max(0, Number(record.decimal_hours) || 0);
      const dateKey = formatBusinessDate(createdAt, "date-key");
      activeDayKeys.add(dateKey);
      hours += recordHours;
      if (createdAt.getTime() < todayStart.getTime()) {
        completedActiveDayKeys.add(dateKey);
        completedPoints += recordPoints;
      }
      return total + recordPoints;
    }, 0);

  const activeDays = activeDayKeys.size;
  const completedActiveDays = completedActiveDayKeys.size;
  const growthDps = hours > 0 ? Number((points / hours / GROWTH_SCORE_POINT_MULTIPLIER).toFixed(1)) : 0;
  return {
    points,
    hours: Number(hours.toFixed(4)),
    growthDps,
    activeDays,
    averagePointsPerActiveDay: activeDays > 0 ? points / activeDays : 0,
    includesToday: activeDayKeys.has(formatBusinessDate(now, "date-key")),
    completedPoints,
    completedActiveDays,
    averagePointsPerCompletedActiveDay: completedActiveDays > 0 ? completedPoints / completedActiveDays : 0,
  };
}

export function calculateGoalBonus(targetPoints: number, bonusRate: number, entertainmentMinutesPerPoint: number) {
  const bonusPoints = targetPoints * bonusRate;
  return {
    bonusPoints,
    earnedMinutes: bonusPoints * entertainmentMinutesPerPoint,
  };
}

export function calculateGoalRequiredDailyPoints(
  targetPoints: number,
  currentPoints: number,
  totalDays: number,
  recordedDays: number,
) {
  const safeTotalDays = Math.max(1, Math.floor(totalDays));
  const safeRecordedDays = Math.min(safeTotalDays, Math.max(0, Math.floor(recordedDays)));
  const remainingDays = safeTotalDays - safeRecordedDays;
  const remainingPoints = Math.max(0, targetPoints - currentPoints);
  return {
    remainingDays,
    remainingPoints,
    requiredDailyPoints: remainingDays > 0 ? remainingPoints / remainingDays : remainingPoints,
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
  const end = endOfBusinessDay(addBusinessDays(now, -1));
  const start = addBusinessDays(end, -(days - 1));
  const totalMinutes = records
    .filter(record => {
      const createdAt = parseISO(record.created_at);
      return createdAt.getTime() >= start.getTime() && createdAt.getTime() <= end.getTime();
    })
    .reduce((total, record) => total + Number(record.minutes), 0);
  return totalMinutes / 60 / days;
}

export function calculateQuotaSupportDays(
  balanceMinutes: number,
  spentMinutes: number,
  days: number,
) {
  if (days <= 0) return null;
  const averageDailySpentMinutes = Math.max(0, spentMinutes) / days;
  if (averageDailySpentMinutes <= 0) return null;
  const usableMinutes = Math.max(0, balanceMinutes);
  return usableMinutes / averageDailySpentMinutes;
}
