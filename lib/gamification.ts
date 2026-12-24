import { calculateLuckIndex, calculateQuotaBalances, normalizeRewardRange } from "@/lib/calculations";
import { addBusinessDays, formatBusinessDate, startOfBusinessDay } from "@/lib/timezone";
import type {
  ActivityRecord,
  EntertainmentSpend,
  GameItemKey,
  GameLedgerEvent,
  GoalReward,
  IdleAutoTrigger,
  TimeInterestRatePeriod,
  UserCategory,
} from "@/lib/types";

export const BOSS_REWARD_MINUTES = 40;
export const ZERO_IDLE_REWARD_MINUTES = 30;
export const ZERO_IDLE_MIN_GROWTH_MINUTES = 60;

export type RewardRarityCode = "N" | "R" | "SR" | "SSR" | "UR";

export type RewardRarityInfo = {
  code: RewardRarityCode;
  label: string;
  badge: string;
  tone: string;
  border: string;
  glow: string;
};

export function classifyRewardRarity(
  rate: number,
  minimum: number,
  maximum: number,
  isCrit = false,
): RewardRarityInfo {
  const range = normalizeRewardRange(minimum, maximum);
  if (isCrit || rate > range.maximum + 0.0001) {
    return {
      code: "UR",
      label: "传说暴击 · 1.5× 黄金倍率",
      badge: "UR 传说暴击",
      tone: "text-amber-300",
      border: "border-amber-300/60",
      glow: "reward-glow-crit",
    };
  }
  if (range.maximum === range.minimum) {
    return {
      code: "R",
      label: "固定奖励",
      badge: "R 固定",
      tone: "text-aqua",
      border: "border-aqua/40",
      glow: "reward-glow-advanced",
    };
  }
  const progress = Math.max(0, Math.min(1, (rate - range.minimum) / (range.maximum - range.minimum)));
  if (progress >= 0.85) {
    return {
      code: "SSR",
      label: "史诗掉落",
      badge: "SSR 史诗",
      tone: "text-amber-300",
      border: "border-amber-400/50",
      glow: "reward-glow-legendary",
    };
  }
  if (progress >= 0.6) {
    return {
      code: "SR",
      label: "稀有掉率",
      badge: "SR 稀有",
      tone: "text-fuchsia-300",
      border: "border-fuchsia-400/45",
      glow: "reward-glow-rare",
    };
  }
  if (progress >= 0.3) {
    return {
      code: "R",
      label: "精良收获",
      badge: "R 精良",
      tone: "text-aqua",
      border: "border-aqua/40",
      glow: "reward-glow-advanced",
    };
  }
  return {
    code: "N",
    label: "常规积累",
    badge: "N 普通",
    tone: "text-emerald-300",
    border: "border-emerald-400/35",
    glow: "reward-glow-standard",
  };
}

export type FlowStageInfo = {
  stage: 0 | 1 | 2 | 3;
  name: string;
  floorBoost: number;
  nextStageSeconds: number | null;
  nextStageName: string | null;
};

export const FLOW_STAGES: ReadonlyArray<{
  stage: 1 | 2 | 3;
  minSeconds: number;
  name: string;
  floorBoost: number;
}> = [
  { stage: 1, minSeconds: 25 * 60, name: "专注热身", floorBoost: 0.1 },
  { stage: 2, minSeconds: 50 * 60, name: "深度心流", floorBoost: 0.2 },
  { stage: 3, minSeconds: 90 * 60, name: "巅峰心流", floorBoost: 0.35 },
];

export function getFlowStage(elapsedSeconds: number): FlowStageInfo {
  const safe = Math.max(0, Math.floor(Number.isFinite(elapsedSeconds) ? elapsedSeconds : 0));
  if (safe >= FLOW_STAGES[2].minSeconds) {
    return { stage: 3, name: FLOW_STAGES[2].name, floorBoost: FLOW_STAGES[2].floorBoost, nextStageSeconds: null, nextStageName: null };
  }
  if (safe >= FLOW_STAGES[1].minSeconds) {
    return { stage: 2, name: FLOW_STAGES[1].name, floorBoost: FLOW_STAGES[1].floorBoost, nextStageSeconds: FLOW_STAGES[2].minSeconds, nextStageName: FLOW_STAGES[2].name };
  }
  if (safe >= FLOW_STAGES[0].minSeconds) {
    return { stage: 1, name: FLOW_STAGES[0].name, floorBoost: FLOW_STAGES[0].floorBoost, nextStageSeconds: FLOW_STAGES[1].minSeconds, nextStageName: FLOW_STAGES[1].name };
  }
  return { stage: 0, name: "起步蓄力", floorBoost: 0, nextStageSeconds: FLOW_STAGES[0].minSeconds, nextStageName: FLOW_STAGES[0].name };
}

export function calculateFlowBoostedRange(
  minimum: number,
  maximum: number,
  elapsedSeconds: number,
  luckyDiceArmed = false,
) {
  const range = normalizeRewardRange(minimum, maximum);
  const flow = getFlowStage(elapsedSeconds);
  const diceFloor = luckyDiceArmed ? 0.7 : 0;
  const effectiveFloorRatio = Math.max(flow.floorBoost, diceFloor);
  const effectiveMinimum = Number(
    (range.minimum + (range.maximum - range.minimum) * effectiveFloorRatio).toFixed(2),
  );
  return {
    baseMinimum: range.minimum,
    baseMaximum: range.maximum,
    effectiveMinimum,
    effectiveMaximum: range.maximum,
    effectiveFloorRatio,
    flow,
  };
}

export const EFFECTIVE_HOURS_PER_LEVEL = 10;
export const POINTS_PER_EFFECTIVE_HOUR = 10;

export type CharacterProgress = {
  totalXp: number;
  totalEffectiveHours: number;
  totalRawHours: number;
  level: number;
  title: string;
  currentLevelHours: number;
  nextLevelHours: number;
  remainingHours: number;
  progressRatio: number;
};

export function recordEffectiveHours(
  record: Pick<ActivityRecord, "points" | "record_kind">,
): number {
  if (record.record_kind === "neutral") return 0;
  const pts = Number(record.points);
  if (!Number.isFinite(pts) || pts <= 0) return 0;
  return pts / POINTS_PER_EFFECTIVE_HOUR;
}

export function characterTitleForLevel(level: number): string {
  if (level >= 100) return "传奇掌控者";
  if (level >= 50) return "时间架构师";
  if (level >= 25) return "心流大师";
  if (level >= 10) return "自律行者";
  if (level >= 5) return "专注学徒";
  return "见习玩家";
}

function computeFixedHourLevel(rawEffectiveHours: number) {
  const safeHours = Math.max(0, Number.isFinite(rawEffectiveHours) ? rawEffectiveHours : 0);
  const level = Math.floor(safeHours / EFFECTIVE_HOURS_PER_LEVEL + 1e-9) + 1;
  const remainder = Math.max(0, safeHours - (level - 1) * EFFECTIVE_HOURS_PER_LEVEL);
  const currentLevelHours = Number(remainder.toFixed(1));
  const remainingHours = Number(Math.max(0, EFFECTIVE_HOURS_PER_LEVEL - remainder).toFixed(1));
  return {
    level,
    currentLevelHours,
    nextLevelHours: EFFECTIVE_HOURS_PER_LEVEL,
    remainingHours,
    progressRatio: Math.min(1, Math.max(0, remainder / EFFECTIVE_HOURS_PER_LEVEL)),
  };
}

export function calculateCharacterProgress(records: ActivityRecord[]): CharacterProgress {
  let totalXp = 0;
  let totalEffectiveHoursRaw = 0;
  let totalRawHours = 0;
  for (const record of records) {
    if (record.record_kind === "neutral") continue;
    const pts = Number(record.points);
    if (Number.isFinite(pts) && pts > 0) totalXp += pts;
    totalEffectiveHoursRaw += recordEffectiveHours(record);
    const hrs = Number(record.decimal_hours);
    if (Number.isFinite(hrs) && hrs > 0) totalRawHours += hrs;
  }

  const levelInfo = computeFixedHourLevel(totalEffectiveHoursRaw);
  return {
    totalXp: Number(totalXp.toFixed(1)),
    totalEffectiveHours: Number(totalEffectiveHoursRaw.toFixed(1)),
    totalRawHours: Number(totalRawHours.toFixed(1)),
    ...levelInfo,
    title: characterTitleForLevel(levelInfo.level),
  };
}

export type SkillNode = {
  name: string;
  color: string;
  totalPoints: number;
  totalHours: number;
  effectiveHours: number;
  level: number;
  currentLevelHours: number;
  nextLevelHours: number;
  remainingHours: number;
  progressRatio: number;
  radarScore: number;
};

export function calculateSkillTree(
  records: ActivityRecord[],
  categories: UserCategory[],
): SkillNode[] {
  const colorMap = new Map<string, string>();
  const totals = new Map<string, { points: number; hours: number; effectiveHours: number }>();

  for (const cat of categories) {
    if (cat.kind === "neutral" || cat.archived_at) continue;
    colorMap.set(cat.name, cat.color);
    totals.set(cat.name, { points: 0, hours: 0, effectiveHours: 0 });
  }

  for (const record of records) {
    if (record.record_kind === "neutral" || !record.category) continue;
    const prev = totals.get(record.category) || { points: 0, hours: 0, effectiveHours: 0 };
    const pts = Math.max(0, Number(record.points) || 0);
    const hrs = Math.max(0, Number(record.decimal_hours) || 0);
    const eff = recordEffectiveHours(record);
    totals.set(record.category, {
      points: prev.points + pts,
      hours: prev.hours + hrs,
      effectiveHours: prev.effectiveHours + eff,
    });
  }

  const maxEffectiveHours = Math.max(1, ...Array.from(totals.values()).map(v => v.effectiveHours));

  return Array.from(totals.entries())
    .map(([name, stat]) => {
      const levelInfo = computeFixedHourLevel(stat.effectiveHours);
      const radarScore = stat.effectiveHours > 0
        ? Math.max(15, Math.round((Math.log1p(stat.effectiveHours) / Math.log1p(maxEffectiveHours)) * 100))
        : 5;
      return {
        name,
        color: colorMap.get(name) || "#42C7BA",
        totalPoints: Number(stat.points.toFixed(1)),
        totalHours: Number(stat.hours.toFixed(1)),
        effectiveHours: Number(stat.effectiveHours.toFixed(1)),
        ...levelInfo,
        radarScore,
      };
    })
    .sort((a, b) => b.effectiveHours - a.effectiveHours || a.name.localeCompare(b.name, "zh-CN"));
}

export type DailyStreakSummary = {
  currentStreak: number;
  longestStreak: number;
  todayDateKey: string;
  todayPoints: number;
  todayCompleted: boolean;
  yesterdayDateKey: string;
  yesterdayPoints: number;
  yesterdayMissed: boolean;
  yesterdayProtected: boolean;
  canShieldYesterday: boolean;
};

export function calculateDailyStreak(
  records: ActivityRecord[],
  protectedDates: string[] = [],
  dailyTarget = 75,
  now = new Date(),
): DailyStreakSummary {
  const dailyPoints = new Map<string, number>();
  for (const record of records) {
    if (record.record_kind === "neutral") continue;
    const pts = Number(record.points);
    if (!Number.isFinite(pts) || pts <= 0) continue;
    const key = formatBusinessDate(record.created_at, "date-key");
    dailyPoints.set(key, (dailyPoints.get(key) || 0) + pts);
  }

  const protectedSet = new Set(protectedDates);
  const todayStart = startOfBusinessDay(now);
  const todayDateKey = formatBusinessDate(todayStart, "date-key");
  const yesterdayStart = addBusinessDays(todayStart, -1);
  const yesterdayDateKey = formatBusinessDate(yesterdayStart, "date-key");

  const isCleared = (key: string) => (dailyPoints.get(key) || 0) >= dailyTarget || protectedSet.has(key);

  const todayPoints = Number((dailyPoints.get(todayDateKey) || 0).toFixed(1));
  const yesterdayPoints = Number((dailyPoints.get(yesterdayDateKey) || 0).toFixed(1));
  const todayCompleted = (dailyPoints.get(todayDateKey) || 0) >= dailyTarget;
  const yesterdayProtected = protectedSet.has(yesterdayDateKey);
  const yesterdayCleared = isCleared(yesterdayDateKey);
  const yesterdayMissed = !yesterdayCleared;

  let currentStreak = 0;
  let cursor = yesterdayStart;
  while (currentStreak < 3650) {
    const key = formatBusinessDate(cursor, "date-key");
    if (!isCleared(key)) break;
    currentStreak += 1;
    cursor = addBusinessDays(cursor, -1);
  }
  if (todayCompleted) {
    currentStreak += 1;
  }

  // Compute longest historical streak across all recorded + protected days
  const allDates = new Set<string>([...dailyPoints.keys(), ...protectedSet]);
  let longestStreak = currentStreak;
  if (allDates.size > 0) {
    const clearedSorted = Array.from(allDates).filter(isCleared).sort();
    let run = 0;
    let prevKey: string | null = null;
    for (const key of clearedSorted) {
      if (prevKey) {
        const expectedNext = formatBusinessDate(addBusinessDays(new Date(`${prevKey}T12:00:00+08:00`), 1), "date-key");
        run = key === expectedNext ? run + 1 : 1;
      } else {
        run = 1;
      }
      if (run > longestStreak) longestStreak = run;
      prevKey = key;
    }
  }

  return {
    currentStreak,
    longestStreak,
    todayDateKey,
    todayPoints,
    todayCompleted,
    yesterdayDateKey,
    yesterdayPoints,
    yesterdayMissed,
    yesterdayProtected,
    canShieldYesterday: yesterdayMissed && !yesterdayProtected,
  };
}

export type DailyQuestId =
  | "single_45m"
  | "two_categories"
  | "daily_75_pts"
  | "high_focus_25m"
  | "total_3h"
  | "zero_idle_1h";

export type DailyQuest = {
  id: DailyQuestId;
  eventKey: string;
  title: string;
  description: string;
  rewardMinutes: number;
  current: number;
  target: number;
  unit: string;
  completed: boolean;
};

type QuestTemplate = {
  id: DailyQuestId;
  title: string;
  description: string;
  rewardMinutes: number;
  target: number;
  unit: string;
  evaluate: (stats: {
    maxSingleSeconds: number;
    categoryCount: number;
    todayPoints: number;
    maxHighFocusSeconds: number;
    totalGrowthMinutes: number;
    idleTriggersToday: number;
  }) => number;
};

const QUEST_POOL: QuestTemplate[] = [
  {
    id: "single_45m",
    title: "深度潜行",
    description: "单次成长计时达到 45 分钟",
    rewardMinutes: 30,
    target: 45,
    unit: "分钟",
    evaluate: s => Math.floor(s.maxSingleSeconds / 60),
  },
  {
    id: "two_categories",
    title: "双线开花",
    description: "今日完成至少 2 个不同成长分类",
    rewardMinutes: 25,
    target: 2,
    unit: "个",
    evaluate: s => s.categoryCount,
  },
  {
    id: "daily_75_pts",
    title: "日行达标",
    description: "今日累计获得 75 成长积分",
    rewardMinutes: 35,
    target: 75,
    unit: "分",
    evaluate: s => Number(s.todayPoints.toFixed(1)),
  },
  {
    id: "high_focus_25m",
    title: "高能心流",
    description: "完成一次 9 分及以上且满 25 分钟的成长",
    rewardMinutes: 25,
    target: 25,
    unit: "分钟",
    evaluate: s => Math.floor(s.maxHighFocusSeconds / 60),
  },
  {
    id: "total_3h",
    title: "时间矿工",
    description: "今日累计成长时长达到 180 分钟",
    rewardMinutes: 40,
    target: 180,
    unit: "分钟",
    evaluate: s => Math.floor(s.totalGrowthMinutes),
  },
  {
    id: "zero_idle_1h",
    title: "今日零自动",
    description: "今日零闲置自动游玩且成长满 60 分钟",
    rewardMinutes: 30,
    target: 60,
    unit: "分钟",
    evaluate: s => (s.idleTriggersToday === 0 ? Math.floor(s.totalGrowthMinutes) : 0),
  },
];

function deterministicHash(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function buildDailyQuests(
  userId: string,
  dateKey: string,
  records: ActivityRecord[],
  idleTriggersToday: number,
): DailyQuest[] {
  const todayRecords = records.filter(
    r => r.record_kind !== "neutral" && formatBusinessDate(r.created_at, "date-key") === dateKey,
  );

  let maxSingleSeconds = 0;
  let maxHighFocusSeconds = 0;
  let todayPoints = 0;
  let totalGrowthMinutes = 0;
  const categories = new Set<string>();

  for (const record of todayRecords) {
    const secs = record.duration_seconds != null
      ? Number(record.duration_seconds)
      : Math.round((Number(record.decimal_hours) || 0) * 3600);
    if (secs > maxSingleSeconds) maxSingleSeconds = secs;
    if (Number(record.focus_score) >= 9 && secs > maxHighFocusSeconds) {
      maxHighFocusSeconds = secs;
    }
    todayPoints += Number(record.points) || 0;
    totalGrowthMinutes += (Number(record.decimal_hours) || 0) * 60;
    if (record.category) categories.add(record.category);
  }

  const stats = {
    maxSingleSeconds,
    categoryCount: categories.size,
    todayPoints,
    maxHighFocusSeconds,
    totalGrowthMinutes,
    idleTriggersToday,
  };

  const ranked = [...QUEST_POOL].sort((a, b) => {
    const ha = deterministicHash(`${userId}:${dateKey}:${a.id}`);
    const hb = deterministicHash(`${userId}:${dateKey}:${b.id}`);
    return ha - hb || a.id.localeCompare(b.id);
  });

  return ranked.slice(0, 3).map(template => {
    const rawCurrent = Math.max(0, template.evaluate(stats));
    const current = Math.min(template.target, rawCurrent);
    return {
      id: template.id,
      eventKey: `quest-${dateKey}-${template.id}`,
      title: template.title,
      description: template.description,
      rewardMinutes: template.rewardMinutes,
      current,
      target: template.target,
      unit: template.unit,
      completed: rawCurrent >= template.target,
    };
  });
}

export type ShopItemDefinition = {
  key: GameItemKey;
  name: string;
  costMinutes: number;
  summary: string;
  effectText: string;
  consumableDirectly: boolean;
};

export const GAME_SHOP_ITEMS: ShopItemDefinition[] = [
  {
    key: "streak_shield",
    name: "连胜护盾",
    costMinutes: 60,
    summary: "保护昨日断签记录，延续你的日达标连胜火焰",
    effectText: "消耗后为昨日补签护盾（可在角色连胜卡一键触发）",
    consumableDirectly: false,
  },
  {
    key: "lucky_dice",
    name: "幸运骰子",
    costMinutes: 45,
    summary: "下一次成长开奖保底从 70% 分位起跳",
    effectText: "装备后自动对下一次成长计时开奖生效",
    consumableDirectly: true,
  },
  {
    key: "double_charge",
    name: "双倍充能卡",
    costMinutes: 50,
    summary: "下一次成长结算积分额外提升 +25%",
    effectText: "装备后自动对下一次成长计时结算生效",
    consumableDirectly: true,
  },
];

export const DAILY_NET_SETTLEMENT_START_DATE = "2026-12-21";
export const DAILY_NET_SETTLEMENT_RATE = 0.5;

export type DailyNetSettlementBase = {
  businessDate: string;
  activityEarned: number;
  dailyBonusEarned: number;
  spent: number;
  net: number;
  settlementDelta: number;
  eventKey: string;
};

/**
 * Computes the 0.5x leveraged daily net settlement base for a Shanghai business day:
 *   net = growth activity earned + daily checklist/zero-idle bonuses - entertainment spent.
 *   settlementDelta = round(net * 0.5, 2)
 * Explicitly excludes periodic goal_rewards (blind boxes) and daily_net_bonus/penalty itself
 * to prevent inflation spikes and recursive compounding.
 */
export function calculateDailyNetSettlementBase(params: {
  businessDate: string;
  records: ActivityRecord[];
  spends: EntertainmentSpend[];
  gameLedgerEvents: GameLedgerEvent[];
}): DailyNetSettlementBase {
  const { businessDate, records, spends, gameLedgerEvents } = params;
  const activityEarned = records
    .filter(r => r.record_kind !== "neutral" && formatBusinessDate(r.created_at, "date-key") === businessDate)
    .reduce((sum, r) => sum + (Number(r.earned_minutes) || 0), 0);
  const dailyBonusEarned = gameLedgerEvents
    .filter(
      ev =>
        (ev.event_type === "checklist_reward" || ev.event_type === "zero_idle_reward")
        && Number(ev.delta_minutes) > 0
        && formatBusinessDate(ev.created_at, "date-key") === businessDate,
    )
    .reduce((sum, ev) => sum + (Number(ev.delta_minutes) || 0), 0);
  const spent = spends
    .filter(sp => formatBusinessDate(sp.created_at, "date-key") === businessDate)
    .reduce((sum, sp) => sum + (Number(sp.minutes) || 0), 0);

  const net = Number((activityEarned + dailyBonusEarned - spent).toFixed(2));
  const rawDelta = Number((net * DAILY_NET_SETTLEMENT_RATE).toFixed(2));
  const settlementDelta = Math.abs(rawDelta) < 0.05 ? 0 : rawDelta;

  return {
    businessDate,
    activityEarned: Number(activityEarned.toFixed(2)),
    dailyBonusEarned: Number(dailyBonusEarned.toFixed(2)),
    spent: Number(spent.toFixed(2)),
    net,
    settlementDelta,
    eventKey: `daily-net-${businessDate}`,
  };
}

export type DailyNetHistoryPoint = {
  dateKey: string;
  label: string;
  activityEarned: number;
  dailyBonusEarned: number;
  reserveMinutes: number;
  spentMinutes: number;
  netMinutes: number;
  settlementMinutes: number;
  totalEffectMinutes: number;
};

/**
 * Builds daily net gain/loss series for the past N completed Asia/Shanghai business days
 * (ending yesterday), aligned with the 1x leveraged settlement formula.
 */
export function buildDailyNetHistory(params: {
  records: ActivityRecord[];
  spends: EntertainmentSpend[];
  gameLedgerEvents: GameLedgerEvent[];
  days?: number;
  now?: Date;
}): DailyNetHistoryPoint[] {
  const { records, spends, gameLedgerEvents, days = 30, now = new Date() } = params;
  const safeDays = Math.max(1, Math.min(90, Math.floor(days)));
  const todayStart = startOfBusinessDay(now);
  const startDay = addBusinessDays(todayStart, -safeDays);

  const activityByDay = new Map<string, number>();
  for (const r of records) {
    if (r.record_kind === "neutral") continue;
    const key = formatBusinessDate(r.created_at, "date-key");
    activityByDay.set(key, (activityByDay.get(key) || 0) + (Number(r.earned_minutes) || 0));
  }

  const dailyBonusByDay = new Map<string, number>();
  const settlementByDay = new Map<string, number>();
  for (const ev of gameLedgerEvents) {
    if (
      (ev.event_type === "checklist_reward" || ev.event_type === "zero_idle_reward")
      && Number(ev.delta_minutes) > 0
    ) {
      const key = formatBusinessDate(ev.created_at, "date-key");
      dailyBonusByDay.set(key, (dailyBonusByDay.get(key) || 0) + Number(ev.delta_minutes));
    } else if (ev.event_type === "daily_net_bonus" || ev.event_type === "daily_net_penalty") {
      const metaDate = typeof ev.metadata?.business_date === "string"
        ? ev.metadata.business_date
        : ev.event_key?.startsWith("daily-net-")
          ? ev.event_key.slice("daily-net-".length)
          : null;
      if (metaDate) {
        settlementByDay.set(metaDate, (settlementByDay.get(metaDate) || 0) + (Number(ev.delta_minutes) || 0));
      }
    }
  }

  const spentByDay = new Map<string, number>();
  for (const sp of spends) {
    const key = formatBusinessDate(sp.created_at, "date-key");
    spentByDay.set(key, (spentByDay.get(key) || 0) + (Number(sp.minutes) || 0));
  }

  return Array.from({ length: safeDays }, (_, idx) => {
    const day = addBusinessDays(startDay, idx);
    const dateKey = formatBusinessDate(day, "date-key");
    const label = formatBusinessDate(day, "month-day");
    const activityEarned = Number((activityByDay.get(dateKey) || 0).toFixed(1));
    const dailyBonusEarned = Number((dailyBonusByDay.get(dateKey) || 0).toFixed(1));
    const reserveMinutes = Number((activityEarned + dailyBonusEarned).toFixed(1));
    const spentMinutes = Number((spentByDay.get(dateKey) || 0).toFixed(1));
    const netMinutes = Number((reserveMinutes - spentMinutes).toFixed(1));
    const settlementMinutes = Number((settlementByDay.get(dateKey) || 0).toFixed(1));
    const totalEffectMinutes = Number((netMinutes + settlementMinutes).toFixed(1));
    return {
      dateKey,
      label,
      activityEarned,
      dailyBonusEarned,
      reserveMinutes,
      spentMinutes,
      netMinutes,
      settlementMinutes,
      totalEffectMinutes,
    };
  });
}

export type YesterdayReportGrade = "S" | "A" | "B" | "C" | "REST";

export type YesterdayReport = {
  yesterdayDateKey: string;
  yesterdayLabel: string;
  grade: YesterdayReportGrade;
  gradeTitle: string;
  points: number;
  previousDayPoints: number;
  pointsDelta: number;
  growthMinutes: number;
  playMinutes: number;
  netMinutes: number;
  dailyBaseReserveMinutes: number;
  dailyBaseSpentMinutes: number;
  dailyBaseNetMinutes: number;
  dailyNetSettlementMinutes: number | null;
  dailyTotalLeveragedNetMinutes: number;
  interestMinutes: number;
  mvpSkill: string | null;
  mvpMinutes: number;
  avgLuckIndex: number | null;
  critCount: number;
  idleTriggerCount: number;
  zeroIdleEligible: boolean;
  zeroIdleEventKey: string;
  hasAnyActivity: boolean;
};

export function buildYesterdayReport(params: {
  records: ActivityRecord[];
  spends: EntertainmentSpend[];
  goalRewards: GoalReward[];
  gameLedgerEvents: GameLedgerEvent[];
  timeInterestRates: TimeInterestRatePeriod[];
  idleTriggers: IdleAutoTrigger[];
  rewardRateMin: number;
  rewardRateMax: number;
  now?: Date;
}): YesterdayReport {
  const {
    records,
    spends,
    goalRewards,
    gameLedgerEvents,
    timeInterestRates,
    idleTriggers,
    rewardRateMin,
    rewardRateMax,
    now = new Date(),
  } = params;

  const todayStart = startOfBusinessDay(now);
  const yesterdayStart = addBusinessDays(todayStart, -1);
  const dayBeforeStart = addBusinessDays(todayStart, -2);
  const yesterdayDateKey = formatBusinessDate(yesterdayStart, "date-key");
  const dayBeforeDateKey = formatBusinessDate(dayBeforeStart, "date-key");

  const yRecords = records.filter(
    r => r.record_kind !== "neutral" && formatBusinessDate(r.created_at, "date-key") === yesterdayDateKey,
  );
  const prevRecords = records.filter(
    r => r.record_kind !== "neutral" && formatBusinessDate(r.created_at, "date-key") === dayBeforeDateKey,
  );
  const ySpends = spends.filter(s => formatBusinessDate(s.created_at, "date-key") === yesterdayDateKey);
  const yGoals = goalRewards.filter(g => formatBusinessDate(g.awarded_at, "date-key") === yesterdayDateKey);

  let points = 0;
  let growthMinutes = 0;
  let earnedMinutes = 0;
  let critCount = 0;
  let luckSum = 0;
  let luckCount = 0;
  const skillMinutes = new Map<string, number>();

  for (const r of yRecords) {
    const mins = (Number(r.decimal_hours) || 0) * 60;
    points += Number(r.points) || 0;
    growthMinutes += mins;
    earnedMinutes += Number(r.earned_minutes) || 0;
    if (r.is_crit) critCount += 1;
    if (r.entertainment_minutes_per_point != null) {
      luckSum += calculateLuckIndex(Number(r.entertainment_minutes_per_point), rewardRateMin, rewardRateMax);
      luckCount += 1;
    }
    if (r.category) {
      skillMinutes.set(r.category, (skillMinutes.get(r.category) || 0) + mins);
    }
  }

  const previousDayPoints = Number(prevRecords.reduce((s, r) => s + (Number(r.points) || 0), 0).toFixed(1));
  const roundedPoints = Number(points.toFixed(1));
  const playMinutes = Number(ySpends.reduce((s, sp) => s + (Number(sp.minutes) || 0), 0).toFixed(1));
  const goalMinutes = Number(yGoals.reduce((s, g) => s + (Number(g.earned_minutes) || 0), 0).toFixed(1));

  // Interest earned specifically during yesterday
  const allLedgerEvents = [
    ...records
      .filter(r => r.record_kind !== "neutral")
      .map(r => ({ at: r.created_at, kind: "activity" as const, minutes: Number(r.earned_minutes) })),
    ...goalRewards.map(g => ({ at: g.awarded_at, kind: "reward" as const, minutes: Number(g.earned_minutes) })),
    ...spends.map(sp => ({ at: sp.created_at, kind: "spend" as const, minutes: Number(sp.minutes) })),
    ...gameLedgerEvents.map(ev => ({
      at: ev.created_at,
      kind: ev.delta_minutes >= 0 ? ("reward" as const) : ("spend" as const),
      minutes: Math.abs(Number(ev.delta_minutes)),
    })),
  ];
  const atYesterdayEnd = calculateQuotaBalances(allLedgerEvents, timeInterestRates, new Date(todayStart.getTime() - 1));
  const atYesterdayStart = calculateQuotaBalances(allLedgerEvents, timeInterestRates, yesterdayStart);
  const interestMinutes = Number(Math.max(0, atYesterdayEnd.interestEarnedMinutes - atYesterdayStart.interestEarnedMinutes).toFixed(1));

  const idleTriggerCount = idleTriggers.filter(t => t.business_date === yesterdayDateKey).length;

  let mvpSkill: string | null = null;
  let mvpMinutes = 0;
  for (const [skill, mins] of skillMinutes.entries()) {
    if (mins > mvpMinutes) {
      mvpSkill = skill;
      mvpMinutes = mins;
    }
  }

  let grade: YesterdayReportGrade = "REST";
  let gradeTitle = "休整日";
  if (roundedPoints >= 110 && idleTriggerCount === 0) {
    grade = "S";
    gradeTitle = "完美掌控";
  } else if (roundedPoints >= 75) {
    grade = "A";
    gradeTitle = "卓越达标";
  } else if (roundedPoints >= 40) {
    grade = "B";
    gradeTitle = "稳步推进";
  } else if (roundedPoints > 0 || playMinutes > 0) {
    grade = "C";
    gradeTitle = "轻度积累";
  }

  const zeroIdleEligible = idleTriggerCount === 0 && growthMinutes >= ZERO_IDLE_MIN_GROWTH_MINUTES;
  const yesterdayBase = calculateDailyNetSettlementBase({
    businessDate: yesterdayDateKey,
    records,
    spends,
    gameLedgerEvents,
  });
  const yesterdayNetEvent = gameLedgerEvents.find(
    ev =>
      ev.event_key === `daily-net-${yesterdayDateKey}`
      && (ev.event_type === "daily_net_bonus" || ev.event_type === "daily_net_penalty"),
  );
  const dailyBaseReserveMinutes = Number((yesterdayBase.activityEarned + yesterdayBase.dailyBonusEarned).toFixed(1));
  const dailyBaseSpentMinutes = Number(yesterdayBase.spent.toFixed(1));
  const dailyBaseNetMinutes = Number(yesterdayBase.net.toFixed(1));
  const dailyNetSettlementMinutes = yesterdayNetEvent ? Number(Number(yesterdayNetEvent.delta_minutes).toFixed(1)) : null;
  const dailyTotalLeveragedNetMinutes = Number((dailyBaseNetMinutes + (dailyNetSettlementMinutes ?? 0)).toFixed(1));

  return {
    yesterdayDateKey,
    yesterdayLabel: formatBusinessDate(yesterdayStart, "month-day"),
    grade,
    gradeTitle,
    points: roundedPoints,
    previousDayPoints,
    pointsDelta: Number((roundedPoints - previousDayPoints).toFixed(1)),
    growthMinutes: Number(growthMinutes.toFixed(1)),
    playMinutes,
    netMinutes: Number((earnedMinutes + goalMinutes - playMinutes).toFixed(1)),
    dailyBaseReserveMinutes,
    dailyBaseSpentMinutes,
    dailyBaseNetMinutes,
    dailyNetSettlementMinutes,
    dailyTotalLeveragedNetMinutes,
    interestMinutes,
    mvpSkill,
    mvpMinutes: Number(mvpMinutes.toFixed(1)),
    avgLuckIndex: luckCount > 0 ? Number((luckSum / luckCount).toFixed(1)) : null,
    critCount,
    idleTriggerCount,
    zeroIdleEligible,
    zeroIdleEventKey: `zero-idle-${yesterdayDateKey}`,
    hasAnyActivity: yRecords.length > 0 || ySpends.length > 0 || yGoals.length > 0,
  };
}
