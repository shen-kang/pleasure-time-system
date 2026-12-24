import { parseISO } from "date-fns";
import { calculateQuotaBalances } from "./calculations";
import { addBusinessDays, differenceInBusinessCalendarDays, endOfBusinessDay, formatBusinessDate, startOfBusinessYear } from "./timezone";
import type { ActivityRecord, EntertainmentSpend, GameLedgerEvent, GoalReward, Period, TimeInterestRatePeriod } from "./types";

export type PeriodReview = {
  days: number;
  topGrowthCategory: string | null;
  topGrowthMinutes: number;
  peakPlayDate: string | null;
  peakPlayMinutes: number;
  goalHitDays: number;
  goalHitRate: number;
  pointsChangePercent: number | null;
  playChangePercent: number | null;
  balanceDeltaMinutes: number;
  interestDeltaMinutes: number;
};

export function completedAnalyticsRange(period: Period, now = new Date()) {
  const end = endOfBusinessDay(addBusinessDays(now, -1));
  if (period === "year") {
    const start = startOfBusinessYear(now);
    return {
      start,
      end,
      days: end.getTime() >= start.getTime() ? differenceInBusinessCalendarDays(end, start) + 1 : 0,
    };
  }
  const days = period === "week" ? 7 : 30;
  return { start: addBusinessDays(end, -(days - 1)), end, days };
}

function percentageChange(current: number, previous: number) {
  if (previous <= 0) return null;
  return (current - previous) / previous * 100;
}

export function buildPeriodReview(
  records: ActivityRecord[],
  spends: EntertainmentSpend[],
  rewards: GoalReward[],
  period: Period,
  now = new Date(),
  dailyTarget = 75,
  interestRates: TimeInterestRatePeriod[] = [],
  gameLedgerEvents: GameLedgerEvent[] = [],
): PeriodReview {
  const { start, end, days } = completedAnalyticsRange(period, now);
  const previousStart = addBusinessDays(start, -days);
  const previousEnd = endOfBusinessDay(addBusinessDays(start, -1));
  const inRange = (value: string, rangeStart: Date, rangeEnd: Date) => {
    const date = parseISO(value);
    return date.getTime() >= rangeStart.getTime() && date.getTime() <= rangeEnd.getTime();
  };

  const growthRecords = records.filter(record => record.record_kind !== "neutral" && inRange(record.created_at, start, end));
  const currentSpends = spends.filter(spend => inRange(spend.created_at, start, end));
  const previousRecords = records.filter(record => record.record_kind !== "neutral" && inRange(record.created_at, previousStart, previousEnd));
  const previousSpends = spends.filter(spend => inRange(spend.created_at, previousStart, previousEnd));

  const growthByCategory = new Map<string, number>();
  growthRecords.forEach(record => {
    growthByCategory.set(record.category, (growthByCategory.get(record.category) || 0) + Number(record.earned_minutes));
  });
  const topGrowth = [...growthByCategory.entries()].sort((a, b) => b[1] - a[1])[0];

  const daily = Array.from({ length: days }, (_, index) => ({
    date: addBusinessDays(start, index),
    points: 0,
    playMinutes: 0,
  }));
  const dailyByKey = new Map(daily.map(item => [formatBusinessDate(item.date, "date-key"), item]));
  growthRecords.forEach(record => {
    const item = dailyByKey.get(formatBusinessDate(record.created_at, "date-key"));
    if (item) item.points += Number(record.points);
  });
  currentSpends.forEach(spend => {
    const item = dailyByKey.get(formatBusinessDate(spend.created_at, "date-key"));
    if (item) item.playMinutes += Number(spend.minutes);
  });
  const peakPlay = daily.filter(item => item.playMinutes > 0).sort((a, b) => b.playMinutes - a.playMinutes)[0];

  const currentPoints = growthRecords.reduce((sum, record) => sum + Number(record.points), 0);
  const previousPoints = previousRecords.reduce((sum, record) => sum + Number(record.points), 0);
  const currentPlay = currentSpends.reduce((sum, spend) => sum + Number(spend.minutes), 0);
  const previousPlay = previousSpends.reduce((sum, spend) => sum + Number(spend.minutes), 0);

  const openingEvents = [
    ...records.filter(record => record.record_kind !== "neutral" && parseISO(record.created_at).getTime() < start.getTime()).map(record => ({ at: record.created_at, kind: "activity" as const, minutes: Number(record.earned_minutes) })),
    ...rewards.filter(reward => parseISO(reward.awarded_at).getTime() < start.getTime()).map(reward => ({ at: reward.awarded_at, kind: "reward" as const, minutes: Number(reward.earned_minutes) })),
    ...spends.filter(spend => parseISO(spend.created_at).getTime() < start.getTime()).map(spend => ({ at: spend.created_at, kind: "spend" as const, minutes: Number(spend.minutes) })),
    ...gameLedgerEvents.filter(ev => parseISO(ev.created_at).getTime() < start.getTime()).map(ev => ({
      at: ev.created_at,
      kind: Number(ev.delta_minutes) >= 0 ? ("reward" as const) : ("spend" as const),
      minutes: Math.abs(Number(ev.delta_minutes)),
    })),
  ];
  const currentEvents = [
    ...records.filter(record => record.record_kind !== "neutral" && parseISO(record.created_at).getTime() <= end.getTime()).map(record => ({ at: record.created_at, kind: "activity" as const, minutes: Number(record.earned_minutes) })),
    ...rewards.filter(reward => parseISO(reward.awarded_at).getTime() <= end.getTime()).map(reward => ({ at: reward.awarded_at, kind: "reward" as const, minutes: Number(reward.earned_minutes) })),
    ...spends.filter(spend => parseISO(spend.created_at).getTime() <= end.getTime()).map(spend => ({ at: spend.created_at, kind: "spend" as const, minutes: Number(spend.minutes) })),
    ...gameLedgerEvents.filter(ev => parseISO(ev.created_at).getTime() <= end.getTime()).map(ev => ({
      at: ev.created_at,
      kind: Number(ev.delta_minutes) >= 0 ? ("reward" as const) : ("spend" as const),
      minutes: Math.abs(Number(ev.delta_minutes)),
    })),
  ];
  const openingBalance = calculateQuotaBalances(openingEvents, interestRates, start);
  const currentBalance = calculateQuotaBalances(currentEvents, interestRates, end);
  const goalHitDays = daily.filter(item => item.points >= dailyTarget).length;

  return {
    days,
    topGrowthCategory: topGrowth?.[0] || null,
    topGrowthMinutes: topGrowth?.[1] || 0,
    peakPlayDate: peakPlay ? formatBusinessDate(peakPlay.date, "month-day") : null,
    peakPlayMinutes: peakPlay?.playMinutes || 0,
    goalHitDays,
    goalHitRate: days > 0 ? goalHitDays / days * 100 : 0,
    pointsChangePercent: percentageChange(currentPoints, previousPoints),
    playChangePercent: percentageChange(currentPlay, previousPlay),
    balanceDeltaMinutes: currentBalance.balanceMinutes - openingBalance.balanceMinutes,
    interestDeltaMinutes: currentBalance.interestEarnedMinutes - openingBalance.interestEarnedMinutes,
  };
}
