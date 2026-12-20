import { calculateEntertainmentCharge } from "@/lib/calculations";
import {
  addBusinessMonths,
  businessDateParts,
  differenceInBusinessCalendarDays,
  formatBusinessDate,
  startOfBusinessMonth,
} from "@/lib/timezone";
import type { ActivityRecord, EntertainmentSpend, UserCategory } from "@/lib/types";

export const DPS_POINT_MULTIPLIER = 2;
export const DPS_SCALE_MAX = 10;
export const SYNERGY_MIN_GROWTH_HOURS = 0.5;
export const SYNERGY_MIN_PLAY_HOURS = 0.25;
export const SYNERGY_MIN_GROWTH_DPS = 6;
export const SYNERGY_MIN_JOY_DPS = 7;
export const SYNERGY_MULTIPLIER = 1.15;
export const SYNERGY_MIN_REWARD_MINUTES = 5;
export const SYNERGY_MAX_REWARD_MINUTES = 240;

export function spendActualMinutes(spend: Pick<EntertainmentSpend, "minutes" | "actual_minutes" | "duration_seconds">): number {
  if (spend.actual_minutes !== null && spend.actual_minutes !== undefined) {
    const val = Number(spend.actual_minutes);
    if (Number.isFinite(val) && val > 0) return val;
  }
  if (spend.duration_seconds !== null && spend.duration_seconds !== undefined) {
    const val = Number(spend.duration_seconds) / 60;
    if (Number.isFinite(val) && val > 0) return val;
  }
  const fallback = Number(spend.minutes);
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}

export function spendJoyPoints(
  spend: Pick<EntertainmentSpend, "minutes" | "actual_minutes" | "duration_seconds" | "enjoyment_score" | "joy_points">,
): number {
  if (spend.joy_points !== null && spend.joy_points !== undefined) {
    const stored = Number(spend.joy_points);
    if (Number.isFinite(stored) && stored >= 0) return stored;
  }
  const hours = spendActualMinutes(spend) / 60;
  const score = spend.enjoyment_score !== null && spend.enjoyment_score !== undefined
    ? Math.min(10, Math.max(0, Number(spend.enjoyment_score) || 0))
    : 5;
  return hours * score * DPS_POINT_MULTIPLIER;
}

export function calculateQualityCritChance(score: number): number {
  const safe = Number(score);
  if (!Number.isFinite(safe)) return 0;
  if (safe >= 8) return 0.18;
  if (safe >= 6.5) return 0.08;
  return 0;
}

export type DpsRankTier = {
  code: "KING" | "DIAMOND" | "GOLD" | "SILVER" | "BRONZE" | "LOW";
  label: string;
  shortLabel: string;
  tone: string;
  border: string;
  nextMinDps: number | null;
};

export function classifyDpsRank(dps: number): DpsRankTier {
  const safe = Number.isFinite(dps) ? dps : 0;
  if (safe >= 9) {
    return { code: "KING", label: "王者巅峰", shortLabel: "王者", tone: "text-amber-300", border: "border-amber-400/50", nextMinDps: null };
  }
  if (safe >= 7.5) {
    return { code: "DIAMOND", label: "钻石心流", shortLabel: "钻石", tone: "text-fuchsia-300", border: "border-fuchsia-400/45", nextMinDps: 9 };
  }
  if (safe >= 6) {
    return { code: "GOLD", label: "黄金高能", shortLabel: "黄金", tone: "text-aqua", border: "border-aqua/40", nextMinDps: 7.5 };
  }
  if (safe >= 5) {
    return { code: "SILVER", label: "白银稳健", shortLabel: "白银", tone: "text-sky-400", border: "border-sky-400/40", nextMinDps: 6 };
  }
  if (safe >= 4) {
    return { code: "BRONZE", label: "青铜起步", shortLabel: "青铜", tone: "text-emerald-300", border: "border-emerald-400/35", nextMinDps: 5 };
  }
  return { code: "LOW", label: "低能休整", shortLabel: "休整", tone: "text-slate-400", border: "border-line", nextMinDps: 4 };
}

export type LifeDpsSummary = {
  growthPoints: number;
  growthHours: number;
  growthDps: number;
  joyPoints: number;
  playHours: number;
  joyDps: number;
  totalLifePoints: number;
  totalActiveHours: number;
  lifeDps: number;
  synergyActive: boolean;
  effectiveLifePoints: number;
  rank: DpsRankTier;
};

export function calculateLifeDpsSummary(
  records: ActivityRecord[],
  spends: EntertainmentSpend[],
): LifeDpsSummary {
  let growthPoints = 0;
  let growthHours = 0;
  for (const r of records) {
    if (r.record_kind === "neutral") continue;
    growthPoints += Math.max(0, Number(r.points) || 0);
    growthHours += Math.max(0, Number(r.decimal_hours) || 0);
  }

  let joyPoints = 0;
  let playHours = 0;
  for (const s of spends) {
    joyPoints += spendJoyPoints(s);
    playHours += spendActualMinutes(s) / 60;
  }

  const growthDps = growthHours > 0 ? growthPoints / growthHours / DPS_POINT_MULTIPLIER : 0;
  const joyDps = playHours > 0 ? joyPoints / playHours / DPS_POINT_MULTIPLIER : 0;
  const totalLifePoints = growthPoints + joyPoints;
  const totalActiveHours = growthHours + playHours;
  const lifeDps = totalActiveHours > 0 ? totalLifePoints / totalActiveHours / DPS_POINT_MULTIPLIER : 0;

  const synergyActive =
    growthHours >= SYNERGY_MIN_GROWTH_HOURS
    && playHours >= SYNERGY_MIN_PLAY_HOURS
    && growthDps >= SYNERGY_MIN_GROWTH_DPS
    && joyDps >= SYNERGY_MIN_JOY_DPS;

  const effectiveLifePoints = synergyActive ? totalLifePoints * SYNERGY_MULTIPLIER : totalLifePoints;

  return {
    growthPoints: Number(growthPoints.toFixed(1)),
    growthHours: Number(growthHours.toFixed(2)),
    growthDps: Number(growthDps.toFixed(1)),
    joyPoints: Number(joyPoints.toFixed(1)),
    playHours: Number(playHours.toFixed(2)),
    joyDps: Number(joyDps.toFixed(1)),
    totalLifePoints: Number(totalLifePoints.toFixed(1)),
    totalActiveHours: Number(totalActiveHours.toFixed(2)),
    lifeDps: Number(lifeDps.toFixed(1)),
    synergyActive,
    effectiveLifePoints: Number(effectiveLifePoints.toFixed(1)),
    rank: classifyDpsRank(lifeDps),
  };
}

export type PlayPowerComparison = {
  highJoyHours: number;
  normalJoyHours: number;
  junkJoyHours: number;
};

export function calculatePlayPowerComparison(
  balanceMinutes: number,
  adjustmentPercent: number,
): PlayPowerComparison {
  const safeBalance = Math.max(0, Number.isFinite(balanceMinutes) ? balanceMinutes : 0);
  if (safeBalance <= 0) {
    return { highJoyHours: 0, normalJoyHours: 0, junkJoyHours: 0 };
  }
  const highMult = calculateEntertainmentCharge(60, 10, adjustmentPercent).multiplier;
  const normalMult = calculateEntertainmentCharge(60, 5, adjustmentPercent).multiplier;
  const junkMult = calculateEntertainmentCharge(60, 2, adjustmentPercent).multiplier;

  return {
    highJoyHours: Number((safeBalance / (60 * Math.max(0.1, highMult))).toFixed(1)),
    normalJoyHours: Number((safeBalance / (60 * Math.max(0.1, normalMult))).toFixed(1)),
    junkJoyHours: Number((safeBalance / (60 * Math.max(0.1, junkMult))).toFixed(1)),
  };
}

export type ActivityDpsRankingRow = {
  name: string;
  color: string;
  avgDps: number;
  totalHours: number;
  totalPoints: number;
  avgScore: number;
  sessions: number;
  verdict: string;
};

export function buildActivityDpsRankings(
  records: ActivityRecord[],
  spends: EntertainmentSpend[],
  categories: UserCategory[],
): {
  growthLeaderboard: ActivityDpsRankingRow[];
  joyLeaderboard: ActivityDpsRankingRow[];
} {
  const colorByName = new Map(categories.map(c => [c.name, c.color]));

  const growthAgg = new Map<string, { points: number; hours: number; scoreSum: number; sessions: number }>();
  for (const r of records) {
    if (r.record_kind === "neutral" || !r.category) continue;
    const hrs = Math.max(0, Number(r.decimal_hours) || 0);
    if (hrs <= 0) continue;
    const pts = Math.max(0, Number(r.points) || 0);
    const cur = growthAgg.get(r.category) || { points: 0, hours: 0, scoreSum: 0, sessions: 0 };
    cur.points += pts;
    cur.hours += hrs;
    cur.scoreSum += Number(r.focus_score) || 0;
    cur.sessions += 1;
    growthAgg.set(r.category, cur);
  }

  const growthLeaderboard: ActivityDpsRankingRow[] = Array.from(growthAgg.entries())
    .map(([name, stat]) => {
      const avgDps = stat.hours > 0 ? stat.points / stat.hours / DPS_POINT_MULTIPLIER : 0;
      const verdict = avgDps >= 8.5 ? "王牌心流" : avgDps >= 6.5 ? "高效核心" : avgDps >= 4.5 ? "稳步推进" : "效率偏低";
      return {
        name,
        color: colorByName.get(name) || "#42C7BA",
        avgDps: Number(avgDps.toFixed(1)),
        totalHours: Number(stat.hours.toFixed(1)),
        totalPoints: Number(stat.points.toFixed(1)),
        avgScore: Number((stat.scoreSum / stat.sessions).toFixed(1)),
        sessions: stat.sessions,
        verdict,
      };
    })
    .sort((a, b) => b.avgDps - a.avgDps || b.totalHours - a.totalHours);

  const joyAgg = new Map<string, { points: number; hours: number; scoreSum: number; sessions: number }>();
  for (const s of spends) {
    const hrs = spendActualMinutes(s) / 60;
    if (hrs <= 0) continue;
    const name = s.category?.trim() || "未分类游玩";
    const pts = spendJoyPoints(s);
    const score = s.enjoyment_score !== null && s.enjoyment_score !== undefined ? Number(s.enjoyment_score) : 5;
    const cur = joyAgg.get(name) || { points: 0, hours: 0, scoreSum: 0, sessions: 0 };
    cur.points += pts;
    cur.hours += hrs;
    cur.scoreSum += score;
    cur.sessions += 1;
    joyAgg.set(name, cur);
  }

  const joyLeaderboard: ActivityDpsRankingRow[] = Array.from(joyAgg.entries())
    .map(([name, stat]) => {
      const avgDps = stat.hours > 0 ? stat.points / stat.hours / DPS_POINT_MULTIPLIER : 0;
      const verdict = avgDps >= 7.5 ? "顶级快乐" : avgDps >= 5.5 ? "优质娱乐" : avgDps >= 4 ? "常规消遣" : "多巴胺垃圾";
      return {
        name,
        color: colorByName.get(name) || (name === "闲置自动" ? "#FF7664" : "#F59E0B"),
        avgDps: Number(avgDps.toFixed(1)),
        totalHours: Number(stat.hours.toFixed(1)),
        totalPoints: Number(stat.points.toFixed(1)),
        avgScore: Number((stat.scoreSum / stat.sessions).toFixed(1)),
        sessions: stat.sessions,
        verdict,
      };
    })
    .sort((a, b) => b.avgDps - a.avgDps || b.totalHours - a.totalHours);

  return { growthLeaderboard, joyLeaderboard };
}

export type PersonalRecords = {
  bestGrowthSessionDps: number;
  bestJoySessionDps: number;
  bestDayLifeDps: number;
  bestDayLifeDpsDate: string | null;
  bestDayLifePoints: number;
  bestDayLifePointsDate: string | null;
};

export function calculatePersonalRecords(
  records: ActivityRecord[],
  spends: EntertainmentSpend[],
): PersonalRecords {
  let bestGrowthSessionDps = 0;
  let bestJoySessionDps = 0;

  const dayMap = new Map<string, { points: number; hours: number }>();

  for (const r of records) {
    if (r.record_kind === "neutral") continue;
    const hrs = Math.max(0, Number(r.decimal_hours) || 0);
    const pts = Math.max(0, Number(r.points) || 0);
    if (hrs >= 20 / 60) {
      const dps = pts / hrs / DPS_POINT_MULTIPLIER;
      if (dps > bestGrowthSessionDps) bestGrowthSessionDps = dps;
    }
    const key = formatBusinessDate(r.created_at, "date-key");
    const cur = dayMap.get(key) || { points: 0, hours: 0 };
    cur.points += pts;
    cur.hours += hrs;
    dayMap.set(key, cur);
  }

  for (const s of spends) {
    const hrs = spendActualMinutes(s) / 60;
    const pts = spendJoyPoints(s);
    if (hrs >= 15 / 60) {
      const dps = pts / hrs / DPS_POINT_MULTIPLIER;
      if (dps > bestJoySessionDps) bestJoySessionDps = dps;
    }
    const key = formatBusinessDate(s.created_at, "date-key");
    const cur = dayMap.get(key) || { points: 0, hours: 0 };
    cur.points += pts;
    cur.hours += hrs;
    dayMap.set(key, cur);
  }

  let bestDayLifeDps = 0;
  let bestDayLifeDpsDate: string | null = null;
  let bestDayLifePoints = 0;
  let bestDayLifePointsDate: string | null = null;

  for (const [dateKey, stat] of dayMap.entries()) {
    if (stat.hours >= 2) {
      const dps = stat.points / stat.hours / DPS_POINT_MULTIPLIER;
      if (dps > bestDayLifeDps) {
        bestDayLifeDps = dps;
        bestDayLifeDpsDate = dateKey;
      }
    }
    if (stat.points > bestDayLifePoints) {
      bestDayLifePoints = stat.points;
      bestDayLifePointsDate = dateKey;
    }
  }

  return {
    bestGrowthSessionDps: Number(bestGrowthSessionDps.toFixed(1)),
    bestJoySessionDps: Number(bestJoySessionDps.toFixed(1)),
    bestDayLifeDps: Number(bestDayLifeDps.toFixed(1)),
    bestDayLifeDpsDate,
    bestDayLifePoints: Number(bestDayLifePoints.toFixed(1)),
    bestDayLifePointsDate,
  };
}

export function calculateMonthlyPersonalRecords(
  records: ActivityRecord[],
  spends: EntertainmentSpend[],
  now: Date | number | string = new Date(),
): PersonalRecords {
  const monthKey = formatBusinessDate(now, "month-key");
  const monthRecords = records.filter(
    r => r.record_kind !== "neutral" && formatBusinessDate(r.created_at, "month-key") === monthKey,
  );
  const monthSpends = spends.filter(
    s => formatBusinessDate(s.created_at, "month-key") === monthKey,
  );
  return calculatePersonalRecords(monthRecords, monthSpends);
}

export type DpsRankProgress = {
  currentFloor: number;
  nextTarget: number | null;
  progressRatio: number;
  remainingDps: number;
};

export function calculateDpsRankProgress(dps: number): DpsRankProgress {
  const safe = Math.max(0, Number.isFinite(dps) ? dps : 0);
  const rank = classifyDpsRank(safe);
  const floors: Record<DpsRankTier["code"], number> = {
    LOW: 0,
    BRONZE: 4,
    SILVER: 5,
    GOLD: 6,
    DIAMOND: 7.5,
    KING: 9,
  };
  const currentFloor = floors[rank.code];
  if (rank.nextMinDps === null) {
    return {
      currentFloor,
      nextTarget: null,
      progressRatio: 1,
      remainingDps: 0,
    };
  }
  const span = Math.max(1, rank.nextMinDps - currentFloor);
  const ratio = Math.min(1, Math.max(0, (safe - currentFloor) / span));
  return {
    currentFloor,
    nextTarget: rank.nextMinDps,
    progressRatio: Number(ratio.toFixed(4)),
    remainingDps: Number(Math.max(0, rank.nextMinDps - safe).toFixed(1)),
  };
}

export function buildDailyLifeDpsMap(
  records: ActivityRecord[],
  spends: EntertainmentSpend[],
): Map<string, LifeDpsSummary> {
  const recByDay = new Map<string, ActivityRecord[]>();
  const spendByDay = new Map<string, EntertainmentSpend[]>();
  const allDays = new Set<string>();

  for (const r of records) {
    if (r.record_kind === "neutral") continue;
    const key = formatBusinessDate(r.created_at, "date-key");
    allDays.add(key);
    const list = recByDay.get(key) || [];
    list.push(r);
    recByDay.set(key, list);
  }
  for (const s of spends) {
    const key = formatBusinessDate(s.created_at, "date-key");
    allDays.add(key);
    const list = spendByDay.get(key) || [];
    list.push(s);
    spendByDay.set(key, list);
  }

  const result = new Map<string, LifeDpsSummary>();
  for (const dayKey of allDays) {
    result.set(dayKey, calculateLifeDpsSummary(recByDay.get(dayKey) || [], spendByDay.get(dayKey) || []));
  }
  return result;
}

export function calculateGoldenBalanceDays(
  records: ActivityRecord[],
  spends: EntertainmentSpend[],
): Set<string> {
  const dailyMap = buildDailyLifeDpsMap(records, spends);
  const golden = new Set<string>();
  for (const [dayKey, summary] of dailyMap.entries()) {
    if (summary.synergyActive) golden.add(dayKey);
  }
  return golden;
}

export function synergyEventKey(dateKey: string): string {
  return `synergy-${dateKey}`;
}

export function calculateSynergyBonus(
  summary: LifeDpsSummary,
  rewardRateMid: number,
): { bonusPoints: number; bonusMinutes: number } {
  if (!summary.synergyActive || summary.totalLifePoints <= 0) {
    return { bonusPoints: 0, bonusMinutes: 0 };
  }
  const safeRate = Math.max(1, Number.isFinite(rewardRateMid) ? rewardRateMid : 4);
  const bonusPoints = Number((summary.totalLifePoints * (SYNERGY_MULTIPLIER - 1)).toFixed(1));
  const rawMinutes = bonusPoints * safeRate;
  const clamped = Math.min(
    SYNERGY_MAX_REWARD_MINUTES,
    Math.max(SYNERGY_MIN_REWARD_MINUTES, Math.round(rawMinutes)),
  );
  return { bonusPoints, bonusMinutes: clamped };
}

export type MonthlySeasonSummary = {
  monthKey: string;
  seasonCode: string;
  monthLabel: string;
  daysElapsed: number;
  daysRemaining: number;
  totalDaysInMonth: number;
  activeDays: number;
  goldenBalanceDays: number;
  summary: LifeDpsSummary;
  rankProgress: DpsRankProgress;
};

export function calculateMonthlySeasonSummary(
  records: ActivityRecord[],
  spends: EntertainmentSpend[],
  now: Date | number | string = new Date(),
): MonthlySeasonSummary {
  const monthKey = formatBusinessDate(now, "month-key");
  const { year, month, day } = businessDateParts(now);
  const monthStart = startOfBusinessMonth(now);
  const nextMonthStart = addBusinessMonths(monthStart, 1);
  const totalDaysInMonth = Math.max(28, differenceInBusinessCalendarDays(nextMonthStart, monthStart));
  const daysElapsed = Math.min(totalDaysInMonth, Math.max(1, day));
  const daysRemaining = Math.max(0, totalDaysInMonth - daysElapsed);

  const monthRecords = records.filter(
    r => r.record_kind !== "neutral" && formatBusinessDate(r.created_at, "month-key") === monthKey,
  );
  const monthSpends = spends.filter(
    s => formatBusinessDate(s.created_at, "month-key") === monthKey,
  );
  const summary = calculateLifeDpsSummary(monthRecords, monthSpends);
  const dailyMap = buildDailyLifeDpsMap(monthRecords, monthSpends);
  let goldenBalanceDays = 0;
  for (const daySummary of dailyMap.values()) {
    if (daySummary.synergyActive) goldenBalanceDays += 1;
  }

  return {
    monthKey,
    seasonCode: `S${year}.${String(month).padStart(2, "0")}`,
    monthLabel: `${year}年${month}月赛季`,
    daysElapsed,
    daysRemaining,
    totalDaysInMonth,
    activeDays: dailyMap.size,
    goldenBalanceDays,
    summary,
    rankProgress: calculateDpsRankProgress(summary.lifeDps),
  };
}

export type PastMonthlySeason = {
  monthKey: string;
  seasonCode: string;
  monthLabel: string;
  activeDays: number;
  goldenBalanceDays: number;
  summary: LifeDpsSummary;
};

export function buildPastMonthlySeasons(
  records: ActivityRecord[],
  spends: EntertainmentSpend[],
  now: Date | number | string = new Date(),
  limit = 6,
): PastMonthlySeason[] {
  const currentMonthKey = formatBusinessDate(now, "month-key");
  const recByMonth = new Map<string, ActivityRecord[]>();
  const spendByMonth = new Map<string, EntertainmentSpend[]>();
  const months = new Set<string>();

  for (const r of records) {
    if (r.record_kind === "neutral") continue;
    const mk = formatBusinessDate(r.created_at, "month-key");
    if (mk >= currentMonthKey) continue;
    months.add(mk);
    const list = recByMonth.get(mk) || [];
    list.push(r);
    recByMonth.set(mk, list);
  }
  for (const s of spends) {
    const mk = formatBusinessDate(s.created_at, "month-key");
    if (mk >= currentMonthKey) continue;
    months.add(mk);
    const list = spendByMonth.get(mk) || [];
    list.push(s);
    spendByMonth.set(mk, list);
  }

  return Array.from(months)
    .sort((a, b) => (a < b ? 1 : -1))
    .slice(0, limit)
    .map(monthKey => {
      const [yStr, mStr] = monthKey.split("-");
      const mRecs = recByMonth.get(monthKey) || [];
      const mSpends = spendByMonth.get(monthKey) || [];
      const summary = calculateLifeDpsSummary(mRecs, mSpends);
      const dailyMap = buildDailyLifeDpsMap(mRecs, mSpends);
      let goldenBalanceDays = 0;
      for (const ds of dailyMap.values()) {
        if (ds.synergyActive) goldenBalanceDays += 1;
      }
      return {
        monthKey,
        seasonCode: `S${yStr}.${mStr}`,
        monthLabel: `${yStr}年${Number(mStr)}月`,
        activeDays: dailyMap.size,
        goldenBalanceDays,
        summary,
      };
    });
}

export type BrokenPersonalRecord = {
  key: "bestGrowthSessionDps" | "bestJoySessionDps" | "bestDayLifeDps" | "bestDayLifePoints";
  label: string;
  unit: string;
  previousValue: number;
  newValue: number;
  delta: number;
  isFirstRecord: boolean;
};

export function detectNewPersonalRecords(
  previous: PersonalRecords,
  next: PersonalRecords,
): BrokenPersonalRecord[] {
  const broken: BrokenPersonalRecord[] = [];

  const check = (
    key: BrokenPersonalRecord["key"],
    label: string,
    unit: string,
    prevVal: number,
    nextVal: number,
    firstMinThreshold: number,
  ) => {
    const safePrev = Number.isFinite(prevVal) ? prevVal : 0;
    const safeNext = Number.isFinite(nextVal) ? nextVal : 0;
    if (safeNext <= safePrev) return;
    if (safePrev === 0 && safeNext < firstMinThreshold) return;
    broken.push({
      key,
      label,
      unit,
      previousValue: Number(safePrev.toFixed(1)),
      newValue: Number(safeNext.toFixed(1)),
      delta: Number((safeNext - safePrev).toFixed(1)),
      isFirstRecord: safePrev === 0,
    });
  };

  check("bestGrowthSessionDps", "本月单次最高成长密度", "/10", previous.bestGrowthSessionDps, next.bestGrowthSessionDps, 6);
  check("bestJoySessionDps", "本月单次最高娱乐密度", "/10", previous.bestJoySessionDps, next.bestJoySessionDps, 6);
  check("bestDayLifeDps", "本月最高单日密度", "/10", previous.bestDayLifeDps, next.bestDayLifeDps, 6);
  check("bestDayLifePoints", "本月最高单日总分", "分", previous.bestDayLifePoints, next.bestDayLifePoints, 60);

  return broken;
}
