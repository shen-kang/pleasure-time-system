"use client";

import {
  Award,
  CheckCircle2,
  Coins,
  Crown,
  Dices,
  Flame,
  Gamepad2,
  Gauge,
  Gift,
  Plus,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Swords,
  Trash2,
  Trophy,
  Zap,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { PolarAngleAxis, PolarGrid, Radar, RadarChart, ResponsiveContainer, Tooltip } from "recharts";
import {
  BOSS_REWARD_MINUTES,
  GAME_SHOP_ITEMS,
  ZERO_IDLE_REWARD_MINUTES,
  type CharacterProgress,
  type DailyQuest,
  type DailyStreakSummary,
  type SkillNode,
  type YesterdayReport,
} from "@/lib/gamification";
import type {
  ActivityDpsRankingRow,
  LifeDpsSummary,
  MonthlySeasonSummary,
  PastMonthlySeason,
  PersonalRecords,
} from "@/lib/life-dps";

export type SynergyClaimTarget = {
  dateKey: string;
  label: string;
  summary: LifeDpsSummary;
  bonusPoints: number;
  bonusMinutes: number;
  eventKey: string;
};
import type { ChecklistItem } from "@/lib/checklist";
import type { ActiveBossTarget, GameInventory, GameItemKey, GameLedgerEvent, GameWish } from "@/lib/types";

export type GameHallTab = "dps" | "rpg" | "quests" | "shop" | "report";

type Props = {
  activeTab: GameHallTab;
  onTabChange: (tab: GameHallTab) => void;
  gameSchemaReady: boolean;
  balanceMinutes: number;
  character: CharacterProgress;
  skills: SkillNode[];
  streak: DailyStreakSummary;
  quests: DailyQuest[];
  claimedEventKeys: Set<string>;
  inventory: GameInventory | null;
  wishes: GameWish[];
  gameLedgerEvents: GameLedgerEvent[];
  checklistItems: ChecklistItem[];
  yesterdayReport: YesterdayReport;
  yesterdayLifeDps: LifeDpsSummary;
  monthlySeason: MonthlySeasonSummary;
  pastMonthlySeasons: PastMonthlySeason[];
  todaySynergyBonus: SynergyClaimTarget;
  yesterdaySynergyBonus: SynergyClaimTarget;
  personalRecords: PersonalRecords;
  growthLeaderboard: ActivityDpsRankingRow[];
  joyLeaderboard: ActivityDpsRankingRow[];
  idleTriggersToday: number;
  activeBoss: ActiveBossTarget | null;
  busyKey: string | null;
  onBuyItem: (key: GameItemKey) => Promise<void>;
  onUseItem: (key: GameItemKey, targetDate?: string) => Promise<void>;
  onCreateWish: (title: string, costMinutes: number, checklistItemId?: string | null) => Promise<boolean>;
  onRedeemWish: (wish: GameWish) => Promise<void>;
  onDeleteWish: (wishId: string) => Promise<void>;
  onClaimQuest: (quest: DailyQuest) => Promise<void>;
  onClaimZeroIdle: (report: YesterdayReport) => Promise<void>;
  onClaimSynergy: (target: SynergyClaimTarget) => Promise<void>;
  onScrollToChecklist: () => void;
};

function formatShortMinutes(value: number) {
  return Number(value.toFixed(1)).toLocaleString("zh-CN", { maximumFractionDigits: 1 });
}

export function GameHall({
  activeTab,
  onTabChange,
  gameSchemaReady,
  balanceMinutes,
  character,
  skills,
  streak,
  quests,
  claimedEventKeys,
  inventory,
  wishes,
  gameLedgerEvents,
  checklistItems,
  yesterdayReport,
  yesterdayLifeDps,
  monthlySeason,
  pastMonthlySeasons,
  todaySynergyBonus,
  yesterdaySynergyBonus,
  personalRecords,
  growthLeaderboard,
  joyLeaderboard,
  idleTriggersToday,
  activeBoss,
  busyKey,
  onBuyItem,
  onUseItem,
  onCreateWish,
  onRedeemWish,
  onDeleteWish,
  onClaimQuest,
  onClaimZeroIdle,
  onClaimSynergy,
  onScrollToChecklist,
}: Props) {
  const [wishTitle, setWishTitle] = useState("");
  const [wishCost, setWishCost] = useState("60");
  const [importChecklistId, setImportChecklistId] = useState("");

  const claimableQuestCount = quests.filter(q => q.completed && !claimedEventKeys.has(q.eventKey)).length;
  const zeroIdleClaimed = claimedEventKeys.has(yesterdayReport.zeroIdleEventKey);
  const zeroIdleClaimable = yesterdayReport.zeroIdleEligible && !zeroIdleClaimed;
  const todaySynergyClaimed = claimedEventKeys.has(todaySynergyBonus.eventKey);
  const todaySynergyClaimable = todaySynergyBonus.bonusMinutes > 0 && !todaySynergyClaimed;
  const yesterdaySynergyClaimed = claimedEventKeys.has(yesterdaySynergyBonus.eventKey);
  const yesterdaySynergyClaimable = yesterdaySynergyBonus.bonusMinutes > 0 && !yesterdaySynergyClaimed;
  const pendingRewardsCount =
    claimableQuestCount
    + (zeroIdleClaimable ? 1 : 0)
    + (todaySynergyClaimable ? 1 : 0)
    + (yesterdaySynergyClaimable ? 1 : 0);

  const openWishes = wishes.filter(w => !w.redeemed_at);
  const redeemedWishes = wishes.filter(w => Boolean(w.redeemed_at));
  const linkedChecklistIds = new Set(wishes.map(w => w.checklist_item_id).filter(Boolean));
  const importableChecklistItems = checklistItems.filter(
    item =>
      (item.category === "shopping" || item.category === "joy")
      && !item.completed_at
      && !item.deleted_at
      && !linkedChecklistIds.has(item.id),
  );

  const radarData = skills.slice(0, 6).map(skill => ({
    subject: skill.name,
    value: skill.radarScore,
    hours: skill.totalHours,
    effectiveHours: skill.effectiveHours,
    level: skill.level,
  }));

  async function handleWishSubmit(event: FormEvent) {
    event.preventDefault();
    const numericCost = Number(wishCost);
    if (!wishTitle.trim() || !Number.isFinite(numericCost) || numericCost <= 0) return;
    const ok = await onCreateWish(wishTitle.trim(), numericCost, importChecklistId || null);
    if (ok) {
      setWishTitle("");
      setWishCost("60");
      setImportChecklistId("");
    }
  }

  function handleSelectImportItem(itemId: string) {
    setImportChecklistId(itemId);
    const selected = importableChecklistItems.find(item => item.id === itemId);
    if (selected) setWishTitle(selected.title);
  }

  const gradeStyles: Record<YesterdayReport["grade"], { bg: string; text: string; border: string }> = {
    S: { bg: "bg-amber-400/15", text: "text-amber-300", border: "border-amber-400/45" },
    A: { bg: "bg-aqua/15", text: "text-aqua", border: "border-aqua/40" },
    B: { bg: "bg-sky-400/15", text: "text-sky-400", border: "border-sky-400/40" },
    C: { bg: "bg-emerald-400/10", text: "text-emerald-300", border: "border-emerald-400/35" },
    REST: { bg: "bg-elevated", text: "text-slate-400", border: "border-line" },
  };

  return (
    <section
      id="game-hall-section"
      className="order-4 scroll-mt-24 rounded-lg border border-line/90 bg-panel p-4 shadow-deep sm:p-5 lg:order-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-amber-400/30 bg-amber-400/10 text-amber-400">
            <Gamepad2 size={20} />
          </span>
          <div>
            <h2 className="text-base font-semibold text-slate-100">游戏大厅</h2>
            <p className="text-xs text-slate-500">
              Lv.{character.level} {character.title} · 可用额度 {formatShortMinutes(balanceMinutes)} 分钟
            </p>
          </div>
        </div>
        {pendingRewardsCount > 0 && (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/35 bg-amber-400/15 px-2.5 py-1 text-xs font-semibold text-amber-300">
            <Gift size={13} />
            {pendingRewardsCount} 项奖励待领
          </span>
        )}
      </div>

      {!gameSchemaReady && (
        <div className="mt-4 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3.5 py-2.5 text-xs leading-5 text-amber-200">
          尚未检测到 RPG 扩展数据表：纯前端等级、技能树、连胜与战报已启用；在 Supabase SQL Editor 运行{" "}
          <code className="rounded bg-canvas/60 px-1.5 py-0.5 font-mono text-[11px]">supabase/add-rpg-gamification.sql</code>{" "}
          后即可解锁暴击入账、黑市道具、愿望兑换与悬赏领奖同步。
        </div>
      )}

      {/* Sub-tabs */}
      <div className="mt-4 grid grid-cols-5 gap-1 rounded-lg bg-elevated p-1" role="tablist" aria-label="游戏大厅板块">
        {([
          { key: "dps" as const, label: "密度榜", icon: Gauge },
          { key: "rpg" as const, label: "角色", icon: Crown },
          { key: "quests" as const, label: "悬赏", icon: Swords, badge: pendingRewardsCount },
          { key: "shop" as const, label: "黑市", icon: Store },
          { key: "report" as const, label: "战报", icon: Trophy },
        ]).map(tab => {
          const Icon = tab.icon;
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onTabChange(tab.key)}
              className={`relative flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-md px-1.5 text-xs font-semibold transition ${
                active ? "bg-panel text-aqua shadow-soft" : "text-slate-500 hover:text-slate-200"
              }`}
            >
              <Icon size={14} className="shrink-0" />
              <span className="truncate">{tab.label}</span>
              {Boolean(tab.badge) && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-coral px-1 text-[10px] font-bold text-white">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab 0: Life DPS & Happiness Formula Leaderboards */}
      {activeTab === "dps" && (
        <div className="mt-4 space-y-4">
          <div className={`rounded-lg border p-4 ${monthlySeason.summary.rank.border} bg-elevated/55`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-canvas/70 px-1.5 py-0.5 font-mono text-[11px] font-bold text-aqua">
                    {monthlySeason.seasonCode}
                  </span>
                  <p className="text-xs font-semibold text-slate-300">{monthlySeason.monthLabel} · 每月 1 日归零冲榜</p>
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className={`text-xl font-bold ${monthlySeason.summary.rank.tone}`}>{monthlySeason.summary.rank.label}</span>
                  <span className="text-sm font-semibold tabular-nums text-slate-100">{monthlySeason.summary.lifeDps} /10</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  成长密度 <span className="text-aqua">{monthlySeason.summary.growthDps}</span> · 娱乐密度{" "}
                  <span className="text-coral">{monthlySeason.summary.joyDps}</span> · 黄金平衡{" "}
                  <span className="font-semibold text-amber-300">{monthlySeason.goldenBalanceDays} 天</span>
                </p>
              </div>
              <div className="text-right text-xs tabular-nums text-slate-400">
                <p>
                  {monthlySeason.daysRemaining > 0
                    ? `距下月重置 ${monthlySeason.daysRemaining} 天`
                    : "本月收官日"}
                </p>
                <p className="mt-0.5 font-semibold text-aqua">
                  {monthlySeason.rankProgress.nextTarget
                    ? `冲刺 ${monthlySeason.rankProgress.nextTarget} /10（差 ${monthlySeason.rankProgress.remainingDps}）`
                    : "已登顶王者段位 9.0+"}
                </p>
              </div>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-canvas/70">
              <div
                className="h-full rounded-full bg-aqua transition-[width]"
                style={{ width: `${Math.round(monthlySeason.rankProgress.progressRatio * 100)}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-line bg-elevated/45 p-3">
              <p className="text-[11px] text-slate-500">本月最高单日密度</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-amber-300">{personalRecords.bestDayLifeDps} /10</p>
              {personalRecords.bestDayLifeDpsDate && (
                <p className="mt-0.5 text-[10px] text-slate-500">{personalRecords.bestDayLifeDpsDate}</p>
              )}
            </div>
            <div className="rounded-lg border border-line bg-elevated/45 p-3">
              <p className="text-[11px] text-slate-500">本月最高单日总分</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-aqua">{personalRecords.bestDayLifePoints}</p>
              {personalRecords.bestDayLifePointsDate && (
                <p className="mt-0.5 text-[10px] text-slate-500">{personalRecords.bestDayLifePointsDate}</p>
              )}
            </div>
            <div className="rounded-lg border border-line bg-elevated/45 p-3">
              <p className="text-[11px] text-slate-500">本月单次最高成长</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-sky-400">{personalRecords.bestGrowthSessionDps} /10</p>
              <p className="mt-0.5 text-[10px] text-slate-500">≥20 分钟场次</p>
            </div>
            <div className="rounded-lg border border-line bg-elevated/45 p-3">
              <p className="text-[11px] text-slate-500">本月单次最高娱乐</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-coral">{personalRecords.bestJoySessionDps} /10</p>
              <p className="mt-0.5 text-[10px] text-slate-500">≥15 分钟场次</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-line bg-elevated/40 p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <p className="text-sm font-semibold text-coral">顶级快乐配方榜</p>
                <span className="text-[11px] text-slate-500">10 分制均分</span>
              </div>
              {joyLeaderboard.length === 0 ? (
                <p className="py-5 text-center text-xs text-slate-500">开始记录分类游玩后生成快乐排行</p>
              ) : (
                <ul className="space-y-2">
                  {joyLeaderboard.slice(0, 6).map((row, idx) => (
                    <li key={row.name} className="flex items-center justify-between gap-2 rounded-md border border-line/60 bg-canvas/35 px-2.5 py-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="w-4 shrink-0 text-[11px] font-bold text-slate-500">{idx + 1}</span>
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color }} />
                        <span className="truncate font-semibold text-slate-100">{row.name}</span>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${row.avgDps < 4 ? "bg-coral/15 text-coral" : row.avgDps >= 7.5 ? "bg-amber-400/15 text-amber-300" : "bg-elevated text-slate-300"}`}>
                          {row.verdict}
                        </span>
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums text-coral">{row.avgDps} /10</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg border border-line bg-elevated/40 p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <p className="text-sm font-semibold text-aqua">高能成长效率榜</p>
                <span className="text-[11px] text-slate-500">10 分制均分</span>
              </div>
              {growthLeaderboard.length === 0 ? (
                <p className="py-5 text-center text-xs text-slate-500">完成一次成长计时后生成效率排行</p>
              ) : (
                <ul className="space-y-2">
                  {growthLeaderboard.slice(0, 6).map((row, idx) => (
                    <li key={row.name} className="flex items-center justify-between gap-2 rounded-md border border-line/60 bg-canvas/35 px-2.5 py-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="w-4 shrink-0 text-[11px] font-bold text-slate-500">{idx + 1}</span>
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: row.color }} />
                        <span className="truncate font-semibold text-slate-100">{row.name}</span>
                        <span className="shrink-0 rounded bg-elevated px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                          {row.verdict}
                        </span>
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums text-aqua">{row.avgDps} /10</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {pastMonthlySeasons.length > 0 && (
            <div className="rounded-lg border border-line bg-elevated/35 p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-300">历史月度赛季荣誉墙</p>
                <span className="text-[11px] text-slate-500">近 {pastMonthlySeasons.length} 个自然月</span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {pastMonthlySeasons.map(season => (
                  <div
                    key={season.monthKey}
                    className={`rounded-md border bg-canvas/40 px-2.5 py-2 text-xs ${season.summary.rank.border}`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-mono text-[10px] text-slate-400">{season.seasonCode}</span>
                      <span className={`font-bold ${season.summary.rank.tone}`}>{season.summary.rank.shortLabel}</span>
                    </div>
                    <p className="mt-1 font-semibold tabular-nums text-slate-100">{season.summary.lifeDps} /10</p>
                    <p className="mt-0.5 text-[10px] tabular-nums text-slate-500">
                      {season.activeDays} 天活跃 · ✦ {season.goldenBalanceDays} 金日
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 1: Character & Skill Tree */}
      {activeTab === "rpg" && (
        <div className="mt-4 space-y-4">
          <div className="rounded-lg border border-aqua/25 bg-aqua/[0.06] p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-aqua/20 px-2 py-0.5 text-xs font-bold tabular-nums text-aqua">
                    Lv.{character.level}
                  </span>
                  <span className="text-sm font-semibold text-slate-100">{character.title}</span>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  累计有效成长 <span className="font-semibold tabular-nums text-slate-200">{character.totalEffectiveHours} 小时</span>
                  <span className="ml-1.5 text-slate-500">（实计 {character.totalRawHours}h · 每 10 有效h升 1 级）</span>
                </p>
              </div>
              <div className="text-right text-xs tabular-nums text-slate-400">
                <p>还差 {character.remainingHours} 有效h</p>
                <p className="font-semibold text-aqua">
                  {character.currentLevelHours} / {character.nextLevelHours} 小时
                </p>
              </div>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-elevated">
              <div
                className="h-full rounded-full bg-aqua transition-[width]"
                style={{ width: `${Math.round(character.progressRatio * 100)}%` }}
              />
            </div>
          </div>

          {/* Streak & Zero-Idle cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-line bg-elevated/55 p-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-amber-400">
                  <Flame size={17} />
                  <span className="text-xs font-semibold">日达标连胜</span>
                </div>
                <span className="text-xs text-slate-500">最高 {streak.longestStreak} 天</span>
              </div>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-100">
                {streak.currentStreak} <span className="text-xs font-normal text-slate-500">天</span>
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {streak.todayCompleted
                  ? "今日已达成 75 积分目标"
                  : `今日还差 ${formatShortMinutes(Math.max(0, 75 - streak.todayPoints))} 积分达标`}
              </p>
              {streak.canShieldYesterday && (
                <button
                  type="button"
                  disabled={!gameSchemaReady || busyKey !== null || (inventory?.streak_shields ?? 0) <= 0}
                  onClick={() => void onUseItem("streak_shield", streak.yesterdayDateKey)}
                  className="mt-2.5 flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-amber-400/35 bg-amber-400/10 text-xs font-semibold text-amber-300 transition hover:bg-amber-400 hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Shield size={14} />
                  {(inventory?.streak_shields ?? 0) > 0
                    ? `使用连胜护盾补签昨日（余 ${inventory?.streak_shields}）`
                    : "昨日断签 · 可去黑市购护盾补救"}
                </button>
              )}
              {streak.yesterdayProtected && (
                <p className="mt-2 text-[11px] font-semibold text-emerald-400">昨日已使用连胜护盾守护</p>
              )}
            </div>

            <div className="rounded-lg border border-line bg-elevated/55 p-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-emerald-400">
                  <ShieldCheck size={17} />
                  <span className="text-xs font-semibold">全天自律状态</span>
                </div>
                <span className="text-xs text-slate-500">{streak.todayDateKey}</span>
              </div>
              <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-100">
                {idleTriggersToday === 0 ? "0 次" : `${idleTriggersToday} 次`}
                <span className="ml-1.5 text-xs font-normal text-slate-500">自动游玩触发</span>
              </p>
              <p className="mt-1 text-xs leading-5 text-slate-500">
                {idleTriggersToday === 0
                  ? `保持全天 0 触发且成长满 1 小时，明日可领 +${ZERO_IDLE_REWARD_MINUTES} 分钟掌控者奖金`
                  : "今日已触发过闲置自动游玩，明日重开零触发挑战"}
              </p>
            </div>
          </div>

          {/* Radar Chart + Skill Tree */}
          <div className="rounded-lg border border-line bg-elevated/40 p-4">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-200">技能树与六维属性</p>
              <span className="text-xs text-slate-500">{skills.length} 个成长领域</span>
            </div>

            {radarData.length >= 3 ? (
              <div className="mb-4 h-56 w-full rounded-lg border border-line/60 bg-canvas/30">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart data={radarData} outerRadius="72%">
                    <PolarGrid stroke="rgb(var(--chart-grid-rgb))" />
                    <PolarAngleAxis dataKey="subject" tick={{ fill: "rgb(var(--slate-300-rgb))", fontSize: 12 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "rgb(var(--panel-rgb))",
                        border: "1px solid rgb(var(--line-rgb))",
                        borderRadius: 8,
                      }}
                      formatter={(val: number, _name, item) => [
                        `${item.payload.effectiveHours} 有效h · Lv.${item.payload.level}（实计 ${item.payload.hours}h · 强度 ${val}）`,
                        "技能熟练度",
                      ]}
                    />
                    <Radar
                      dataKey="value"
                      stroke="#42C7BA"
                      fill="#42C7BA"
                      fillOpacity={0.28}
                      strokeWidth={2}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="mb-3 rounded-md border border-dashed border-line px-3 py-2 text-xs text-slate-500">
                添加至少 3 个成长分类即可解锁六维能力雷达图。
              </p>
            )}

            {skills.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">完成一次成长计时后即可点亮你的第一项技能</p>
            ) : (
              <div className="space-y-2.5">
                {skills.map(skill => (
                  <div key={skill.name} className="rounded-md border border-line/70 bg-canvas/35 px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: skill.color }} />
                        <span className="truncate font-semibold text-slate-100">{skill.name}</span>
                        <span className="rounded bg-elevated px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-aqua">
                          Lv.{skill.level}
                        </span>
                      </div>
                      <span className="shrink-0 tabular-nums text-slate-400">
                        {skill.effectiveHours} 有效h · 实计 {skill.totalHours}h
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-elevated">
                      <div
                        className="h-full rounded-full transition-[width]"
                        style={{
                          width: `${Math.round(skill.progressRatio * 100)}%`,
                          backgroundColor: skill.color,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Daily Quests, Zero-Idle Bonus & Boss Fight */}
      {activeTab === "quests" && (
        <div className="mt-4 space-y-3">
          {/* Active Boss Banner */}
          <div className="rounded-lg border border-coral/30 bg-coral/[0.07] p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-coral">
                  <Swords size={16} />
                  <p className="text-xs font-bold">清单 Boss 讨伐</p>
                </div>
                {activeBoss ? (
                  <p className="mt-1 truncate text-sm font-semibold text-slate-100">
                    正在讨伐：{activeBoss.title}（{activeBoss.category}）
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-slate-400">
                    前往「生活清单 → 专注事项」点击剑盾按钮发起 Boss 战，完成任务额外掉落 +{BOSS_REWARD_MINUTES} 分钟宝箱
                  </p>
                )}
              </div>
              {!activeBoss && (
                <button
                  type="button"
                  onClick={onScrollToChecklist}
                  className="h-9 shrink-0 rounded-md border border-coral/35 bg-coral/15 px-3 text-xs font-semibold text-coral transition hover:bg-coral hover:text-white"
                >
                  去选 Boss
                </button>
              )}
            </div>
          </div>

          {/* Golden Balance Day (x1.15) Real Bonus */}
          <div className="rounded-lg border border-amber-400/30 bg-amber-400/[0.07] p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-amber-300">
                  <Sparkles size={16} />
                  <p className="text-sm font-semibold">黄金平衡日 ×1.15 实质加奖</p>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  单日成长 ≥6.0（满 30m）且娱乐 ≥7.0（满 15m），人生总分额外 +15% 折算进可用余额
                </p>
              </div>
            </div>
            <div className="mt-2.5 space-y-2">
              {[todaySynergyBonus, yesterdaySynergyBonus].map(target => {
                const claimed = claimedEventKeys.has(target.eventKey);
                const ready = target.bonusMinutes > 0;
                return (
                  <div key={target.eventKey} className="flex items-center justify-between gap-2 rounded-md border border-line/70 bg-canvas/40 px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-200">{target.label}（{target.dateKey}）</p>
                      <p className="mt-0.5 tabular-nums text-[11px] text-slate-500">
                        成长 {target.summary.growthDps} / 娱乐 {target.summary.joyDps}（10分制）
                        {ready ? ` · +${target.bonusPoints} 人生分 → +${target.bonusMinutes} 分钟` : " · 尚未达成双翼共振"}
                      </p>
                    </div>
                    {claimed ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-400/15 px-2.5 py-1 text-xs font-semibold text-amber-300">
                        <CheckCircle2 size={13} />已入账
                      </span>
                    ) : ready ? (
                      <button
                        type="button"
                        disabled={!gameSchemaReady || busyKey !== null}
                        onClick={() => void onClaimSynergy(target)}
                        className="h-8 shrink-0 rounded-md bg-amber-400 px-3 text-xs font-bold text-ink transition hover:brightness-105 disabled:opacity-50"
                      >
                        {busyKey === target.eventKey ? "领取中..." : `领 +${target.bonusMinutes}m`}
                      </button>
                    ) : (
                      <span className="shrink-0 text-[11px] text-slate-500">未达成</span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Yesterday Zero-Idle Master Bonus */}
          <div className="rounded-lg border border-emerald-400/25 bg-emerald-400/[0.06] p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-emerald-400">
                  <Award size={16} />
                  <p className="text-sm font-semibold">昨日「全天掌控者」奖金</p>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  昨日（{yesterdayReport.yesterdayLabel}）自动游玩 {yesterdayReport.idleTriggerCount} 次 · 成长{" "}
                  {yesterdayReport.growthMinutes} 分钟
                </p>
              </div>
              {zeroIdleClaimed ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-400/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-300">
                  <CheckCircle2 size={14} />已领取
                </span>
              ) : yesterdayReport.zeroIdleEligible ? (
                <button
                  type="button"
                  disabled={!gameSchemaReady || busyKey !== null}
                  onClick={() => void onClaimZeroIdle(yesterdayReport)}
                  className="h-9 shrink-0 rounded-md bg-emerald-400 px-3 text-xs font-bold text-ink transition hover:brightness-105 disabled:opacity-50"
                >
                  {busyKey === yesterdayReport.zeroIdleEventKey ? "领取中..." : `领 +${ZERO_IDLE_REWARD_MINUTES} 分钟`}
                </button>
              ) : (
                <span className="shrink-0 text-xs text-slate-500">未达成</span>
              )}
            </div>
          </div>

          {/* 3 Daily Quests */}
          <div className="space-y-2.5">
            {quests.map(quest => {
              const claimed = claimedEventKeys.has(quest.eventKey);
              const pct = Math.min(100, Math.round((quest.current / quest.target) * 100));
              return (
                <div key={quest.id} className="rounded-lg border border-line bg-elevated/45 p-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <Zap size={14} className="shrink-0 text-aqua" />
                        <p className="text-sm font-semibold text-slate-100">{quest.title}</p>
                        <span className="rounded bg-aqua/15 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-aqua">
                          +{quest.rewardMinutes} 分
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400">{quest.description}</p>
                    </div>
                    {claimed ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-400">
                        <CheckCircle2 size={14} />已入账
                      </span>
                    ) : quest.completed ? (
                      <button
                        type="button"
                        disabled={!gameSchemaReady || busyKey !== null}
                        onClick={() => void onClaimQuest(quest)}
                        className="h-9 shrink-0 rounded-md bg-aqua px-3 text-xs font-bold text-ink transition hover:brightness-105 disabled:opacity-50"
                      >
                        {busyKey === quest.eventKey ? "领取中..." : `领取 +${quest.rewardMinutes}m`}
                      </button>
                    ) : (
                      <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-400">
                        {quest.current} / {quest.target} {quest.unit}
                      </span>
                    )}
                  </div>
                  <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-canvas/60">
                    <div
                      className={`h-full rounded-full transition-[width] ${quest.completed ? "bg-emerald-400" : "bg-aqua"}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tab 3: Time Black Market & Wish Store */}
      {activeTab === "shop" && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {GAME_SHOP_ITEMS.map(item => {
              const count =
                item.key === "streak_shield"
                  ? inventory?.streak_shields ?? 0
                  : item.key === "lucky_dice"
                    ? inventory?.lucky_dice ?? 0
                    : inventory?.double_charge ?? 0;
              const armed =
                (item.key === "lucky_dice" && Boolean(inventory?.lucky_dice_armed))
                || (item.key === "double_charge" && Boolean(inventory?.double_charge_armed));
              return (
                <div key={item.key} className="flex flex-col justify-between rounded-lg border border-line bg-elevated/55 p-3.5">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-100">{item.name}</p>
                      <span className="rounded bg-canvas/60 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-slate-300">
                        库存 {count}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-slate-400">{item.summary}</p>
                  </div>
                  <div className="mt-3 space-y-2">
                    <button
                      type="button"
                      disabled={!gameSchemaReady || busyKey !== null || balanceMinutes < item.costMinutes}
                      onClick={() => void onBuyItem(item.key)}
                      className="flex h-9 w-full items-center justify-center gap-1.5 rounded-md border border-aqua/35 bg-aqua/10 text-xs font-bold text-aqua transition hover:bg-aqua hover:text-ink disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Coins size={14} />
                      {busyKey === `buy-${item.key}` ? "购买中..." : `兑换 (${item.costMinutes} 分钟)`}
                    </button>
                    {item.consumableDirectly && (
                      <button
                        type="button"
                        disabled={!gameSchemaReady || busyKey !== null || armed || count <= 0}
                        onClick={() => void onUseItem(item.key)}
                        className={`flex h-9 w-full items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition ${
                          armed
                            ? "border border-amber-400/40 bg-amber-400/15 text-amber-300"
                            : "border border-line bg-canvas/50 text-slate-300 hover:border-slate-500 disabled:opacity-40"
                        }`}
                      >
                        {armed ? <Sparkles size={13} /> : <Dices size={13} />}
                        {armed ? "已装备生效中" : busyKey === `use-${item.key}` ? "装备中..." : "立即装备"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Real-life Wish Redemption */}
          <div className="rounded-lg border border-line bg-elevated/40 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShoppingBag size={16} className="text-coral" />
                <p className="text-sm font-semibold text-slate-100">现实愿望兑换券</p>
              </div>
              <span className="text-xs text-slate-500">待兑换 {openWishes.length}</span>
            </div>

            <form onSubmit={handleWishSubmit} className="mt-3 space-y-2.5">
              {importableChecklistItems.length > 0 && (
                <select
                  aria-label="从生活清单导入愿望"
                  value={importChecklistId}
                  onChange={e => handleSelectImportItem(e.target.value)}
                  className="h-10 w-full rounded-lg border border-line bg-canvas px-3 text-xs text-slate-300 outline-none focus:border-aqua"
                >
                  <option value="">可一键导入「待买物品 / 快乐清单」（选填）</option>
                  {importableChecklistItems.map(item => (
                    <option key={item.id} value={item.id}>
                      [{item.category === "shopping" ? "待买" : "快乐"}] {item.title}
                    </option>
                  ))}
                </select>
              )}
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={wishTitle}
                  onChange={e => setWishTitle(e.target.value)}
                  maxLength={200}
                  placeholder="愿望名称（如：买新耳机 / 看一场IMAX电影）"
                  className="h-10 flex-1 rounded-lg border border-line bg-canvas px-3 text-sm text-slate-100 outline-none focus:border-aqua"
                />
                <div className="flex gap-2">
                  <div className="relative w-28">
                    <input
                      type="number"
                      min="1"
                      max="100000"
                      step="10"
                      value={wishCost}
                      onChange={e => setWishCost(e.target.value)}
                      className="h-10 w-full rounded-lg border border-line bg-canvas px-3 pr-9 text-sm tabular-nums text-slate-100 outline-none focus:border-aqua"
                    />
                    <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-500">分</span>
                  </div>
                  <button
                    type="submit"
                    disabled={!gameSchemaReady || busyKey !== null || !wishTitle.trim()}
                    className="flex h-10 items-center justify-center gap-1 rounded-lg bg-aqua px-3.5 text-xs font-bold text-ink disabled:opacity-45"
                  >
                    <Plus size={15} />上架
                  </button>
                </div>
              </div>
            </form>

            {openWishes.length > 0 ? (
              <ul className="mt-3 divide-y divide-line/60">
                {openWishes.map(wish => (
                  <li key={wish.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-100">{wish.title}</p>
                      <p className="text-xs tabular-nums text-slate-500">
                        标价 {formatShortMinutes(Number(wish.cost_minutes))} 分钟（约{" "}
                        {formatShortMinutes(Number(wish.cost_minutes) / 60)} 小时）
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!gameSchemaReady || busyKey !== null || balanceMinutes < Number(wish.cost_minutes)}
                        onClick={() => void onRedeemWish(wish)}
                        className="h-8 rounded-md border border-coral/35 bg-coral/15 px-3 text-xs font-semibold text-coral transition hover:bg-coral hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {busyKey === `wish-${wish.id}` ? "兑换中..." : "立即兑换"}
                      </button>
                      <button
                        type="button"
                        aria-label={`删除愿望：${wish.title}`}
                        disabled={!gameSchemaReady || busyKey !== null}
                        onClick={() => void onDeleteWish(wish.id)}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-elevated hover:text-coral"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 py-4 text-center text-xs text-slate-500">
                还没有上架现实愿望，给自己定一个攒时间就能兑换的实体奖品吧
              </p>
            )}

            {redeemedWishes.length > 0 && (
              <details className="mt-2 border-t border-line/60 pt-2">
                <summary className="cursor-pointer list-none text-xs font-semibold text-slate-500">
                  已兑换愿望 · {redeemedWishes.length}
                </summary>
                <ul className="mt-2 space-y-1.5">
                  {redeemedWishes.slice(0, 8).map(wish => (
                    <li key={wish.id} className="flex items-center justify-between text-xs text-slate-500">
                      <span className="truncate line-through">{wish.title}</span>
                      <span className="shrink-0 tabular-nums">-{formatShortMinutes(Number(wish.cost_minutes))} 分</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>

          {gameLedgerEvents.length > 0 && (
            <details className="rounded-lg border border-line/70 bg-elevated/30 px-3.5 py-2.5">
              <summary className="cursor-pointer list-none text-xs font-semibold text-slate-400">
                最近游戏收支流水 · {gameLedgerEvents.length}
              </summary>
              <ul className="mt-2 divide-y divide-line/50">
                {gameLedgerEvents.slice(0, 10).map(ev => (
                  <li key={ev.id} className="flex items-center justify-between gap-3 py-1.5 text-xs">
                    <span className="truncate text-slate-300">{ev.title}</span>
                    <span className={`shrink-0 font-semibold tabular-nums ${Number(ev.delta_minutes) >= 0 ? "text-emerald-400" : "text-coral"}`}>
                      {Number(ev.delta_minutes) >= 0 ? "+" : ""}
                      {formatShortMinutes(Number(ev.delta_minutes))} 分
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {/* Tab 4: Yesterday Battle Report */}
      {activeTab === "report" && (
        <div className="mt-4 space-y-3">
          <div className={`rounded-lg border p-4 ${gradeStyles[yesterdayReport.grade].border} ${gradeStyles[yesterdayReport.grade].bg}`}>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-xs text-slate-400">{yesterdayReport.yesterdayLabel} 结算战报</p>
                <p className={`mt-1 text-xl font-bold ${gradeStyles[yesterdayReport.grade].text}`}>
                  {yesterdayReport.gradeTitle}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  较前日{" "}
                  <span className={yesterdayReport.pointsDelta >= 0 ? "text-emerald-400" : "text-coral"}>
                    {yesterdayReport.pointsDelta >= 0 ? "+" : ""}
                    {yesterdayReport.pointsDelta} 积分
                  </span>
                </p>
              </div>
              <div className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border-2 text-3xl font-black ${gradeStyles[yesterdayReport.grade].border} ${gradeStyles[yesterdayReport.grade].text}`}>
                {yesterdayReport.grade}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-line bg-elevated/50 p-3">
              <p className="text-[11px] text-slate-500">昨日积分</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-aqua">{yesterdayReport.points}</p>
            </div>
            <div className="rounded-lg border border-line bg-elevated/50 p-3">
              <p className="text-[11px] text-slate-500">成长 / 游玩</p>
              <p className="mt-1 text-sm font-semibold tabular-nums text-slate-100">
                {yesterdayReport.growthMinutes}m / {yesterdayReport.playMinutes}m
              </p>
            </div>
            <div className="rounded-lg border border-line bg-elevated/50 p-3">
              <p className="text-[11px] text-slate-500">昨日手气</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-amber-300">
                {yesterdayReport.avgLuckIndex != null ? `${yesterdayReport.avgLuckIndex}%` : "暂无"}
              </p>
            </div>
            <div className="rounded-lg border border-line bg-elevated/50 p-3">
              <p className="text-[11px] text-slate-500">时间复利</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-emerald-400">
                +{yesterdayReport.interestMinutes}m
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-line bg-elevated/40 p-3.5 text-xs leading-6 text-slate-300">
            <p>
              昨日综合密度：
              <span className={`font-semibold ${yesterdayLifeDps.rank.tone}`}>
                {yesterdayLifeDps.lifeDps} /10（{yesterdayLifeDps.rank.label}）
              </span>
              {" · "}娱乐积分 <span className="font-semibold text-coral">+{yesterdayLifeDps.joyPoints}</span>
              {yesterdayLifeDps.synergyActive && (
                <span className="ml-1.5 rounded bg-amber-400/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300">
                  黄金平衡日 ×1.15
                </span>
              )}
            </p>
            {yesterdaySynergyBonus.bonusMinutes > 0 && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5">
                <span className="text-[11px] font-semibold text-amber-200">
                  昨日双翼共振加奖：+{yesterdaySynergyBonus.bonusPoints} 人生分（+{yesterdaySynergyBonus.bonusMinutes} 分钟）
                </span>
                {yesterdaySynergyClaimed ? (
                  <span className="shrink-0 text-[11px] font-semibold text-amber-300">已领取</span>
                ) : (
                  <button
                    type="button"
                    disabled={!gameSchemaReady || busyKey !== null}
                    onClick={() => void onClaimSynergy(yesterdaySynergyBonus)}
                    className="h-7 shrink-0 rounded bg-amber-400 px-2.5 text-[11px] font-bold text-ink"
                  >
                    {busyKey === yesterdaySynergyBonus.eventKey ? "领取中..." : `领 +${yesterdaySynergyBonus.bonusMinutes}m`}
                  </button>
                )}
              </div>
            )}
            <p>
              MVP 技能：
              <span className="font-semibold text-aqua">
                {yesterdayReport.mvpSkill ? `${yesterdayReport.mvpSkill}（${yesterdayReport.mvpMinutes} 分钟）` : "昨日未记录成长"}
              </span>
            </p>
            <p>
              暴击次数：<span className="font-semibold text-amber-300">{yesterdayReport.critCount} 次</span> · 自动游玩触发：
              <span className={`font-semibold ${yesterdayReport.idleTriggerCount === 0 ? "text-emerald-400" : "text-coral"}`}>
                {yesterdayReport.idleTriggerCount} 次
              </span>
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
