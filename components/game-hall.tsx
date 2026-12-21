"use client";

import {
  Award,
  CheckCircle2,
  Crown,
  Flame,
  Gamepad2,
  Gauge,
  Gift,
  ShieldCheck,
  Trophy,
} from "lucide-react";
import { PolarAngleAxis, PolarGrid, Radar, RadarChart, ResponsiveContainer, Tooltip } from "recharts";
import {
  ZERO_IDLE_REWARD_MINUTES,
  type CharacterProgress,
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
import type { GameLedgerEvent } from "@/lib/types";

export type GameHallTab = "dps" | "rpg" | "report";

type Props = {
  activeTab: GameHallTab;
  onTabChange: (tab: GameHallTab) => void;
  gameSchemaReady: boolean;
  balanceMinutes: number;
  character: CharacterProgress;
  skills: SkillNode[];
  streak: DailyStreakSummary;
  claimedEventKeys: Set<string>;
  gameLedgerEvents: GameLedgerEvent[];
  yesterdayReport: YesterdayReport;
  yesterdayLifeDps: LifeDpsSummary;
  monthlySeason: MonthlySeasonSummary;
  pastMonthlySeasons: PastMonthlySeason[];
  personalRecords: PersonalRecords;
  growthLeaderboard: ActivityDpsRankingRow[];
  joyLeaderboard: ActivityDpsRankingRow[];
  idleTriggersToday: number;
  busyKey: string | null;
  onClaimZeroIdle: (report: YesterdayReport) => Promise<void>;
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
  claimedEventKeys,
  gameLedgerEvents,
  yesterdayReport,
  yesterdayLifeDps,
  monthlySeason,
  pastMonthlySeasons,
  personalRecords,
  growthLeaderboard,
  joyLeaderboard,
  idleTriggersToday,
  busyKey,
  onClaimZeroIdle,
}: Props) {
  const zeroIdleClaimed = claimedEventKeys.has(yesterdayReport.zeroIdleEventKey);
  const zeroIdleClaimable = yesterdayReport.zeroIdleEligible && !zeroIdleClaimed;
  const pendingRewardsCount = zeroIdleClaimable ? 1 : 0;

  const radarData = skills.slice(0, 6).map(skill => ({
    subject: skill.name,
    value: skill.radarScore,
    hours: skill.totalHours,
    effectiveHours: skill.effectiveHours,
    level: skill.level,
  }));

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
      className="surface-card scroll-mt-24 p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-400/30 bg-amber-400/10 text-amber-400">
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
          <button
            type="button"
            onClick={() => onTabChange("report")}
            className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-400/15 px-2.5 py-1 text-xs font-semibold text-emerald-300 transition hover:brightness-110"
          >
            <Gift size={13} />
            昨日零闲置 +{ZERO_IDLE_REWARD_MINUTES}m 待领
          </button>
        )}
      </div>

      {/* Sub-tabs (Streamlined 3 core modules) */}
      <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-elevated p-1" role="tablist" aria-label="游戏大厅板块">
        {([
          { key: "dps" as const, label: "密度榜", icon: Gauge },
          { key: "rpg" as const, label: "角色与技能", icon: Crown },
          { key: "report" as const, label: "昨日战报", icon: Trophy, badge: pendingRewardsCount },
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
              className={`relative flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition ${
                active ? "bg-panel text-aqua shadow-soft" : "text-slate-500 hover:text-slate-200"
              }`}
            >
              <Icon size={15} className="shrink-0" />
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

      {/* Tab 1: Life DPS & Happiness Formula Leaderboards */}
      {activeTab === "dps" && (
        <div className="mt-4 space-y-4">
          <div className={`rounded-xl border p-4 ${monthlySeason.summary.rank.border} bg-elevated/55`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md bg-canvas/70 px-1.5 py-0.5 font-mono text-[11px] font-bold text-aqua">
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
            <div className="rounded-xl border border-line bg-elevated/45 p-3">
              <p className="text-[11px] text-slate-500">本月最高单日密度</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-amber-300">{personalRecords.bestDayLifeDps} /10</p>
              {personalRecords.bestDayLifeDpsDate && (
                <p className="mt-0.5 text-[10px] text-slate-500">{personalRecords.bestDayLifeDpsDate}</p>
              )}
            </div>
            <div className="rounded-xl border border-line bg-elevated/45 p-3">
              <p className="text-[11px] text-slate-500">本月最高单日总分</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-aqua">{personalRecords.bestDayLifePoints}</p>
              {personalRecords.bestDayLifePointsDate && (
                <p className="mt-0.5 text-[10px] text-slate-500">{personalRecords.bestDayLifePointsDate}</p>
              )}
            </div>
            <div className="rounded-xl border border-line bg-elevated/45 p-3">
              <p className="text-[11px] text-slate-500">本月单次最高成长</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-sky-400">{personalRecords.bestGrowthSessionDps} /10</p>
              <p className="mt-0.5 text-[10px] text-slate-500">≥20 分钟场次</p>
            </div>
            <div className="rounded-xl border border-line bg-elevated/45 p-3">
              <p className="text-[11px] text-slate-500">本月单次最高娱乐</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-coral">{personalRecords.bestJoySessionDps} /10</p>
              <p className="mt-0.5 text-[10px] text-slate-500">≥15 分钟场次</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-elevated/40 p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <p className="text-sm font-semibold text-coral">顶级快乐配方榜</p>
                <span className="text-[11px] text-slate-500">10 分制均分</span>
              </div>
              {joyLeaderboard.length === 0 ? (
                <p className="py-5 text-center text-xs text-slate-500">开始记录分类游玩后生成快乐排行</p>
              ) : (
                <ul className="space-y-2">
                  {joyLeaderboard.slice(0, 6).map((row, idx) => (
                    <li key={row.name} className="flex items-center justify-between gap-2 rounded-lg border border-line/60 bg-canvas/35 px-2.5 py-2 text-xs">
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

            <div className="rounded-xl border border-line bg-elevated/40 p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <p className="text-sm font-semibold text-aqua">高能成长效率榜</p>
                <span className="text-[11px] text-slate-500">10 分制均分</span>
              </div>
              {growthLeaderboard.length === 0 ? (
                <p className="py-5 text-center text-xs text-slate-500">完成一次成长计时后生成效率排行</p>
              ) : (
                <ul className="space-y-2">
                  {growthLeaderboard.slice(0, 6).map((row, idx) => (
                    <li key={row.name} className="flex items-center justify-between gap-2 rounded-lg border border-line/60 bg-canvas/35 px-2.5 py-2 text-xs">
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
            <div className="rounded-xl border border-line bg-elevated/35 p-3.5">
              <div className="mb-2.5 flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-300">历史月度赛季荣誉墙</p>
                <span className="text-[11px] text-slate-500">近 {pastMonthlySeasons.length} 个自然月</span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {pastMonthlySeasons.map(season => (
                  <div
                    key={season.monthKey}
                    className={`rounded-lg border bg-canvas/40 px-2.5 py-2 text-xs ${season.summary.rank.border}`}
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

      {/* Tab 2: Character & Skill Tree */}
      {activeTab === "rpg" && (
        <div className="mt-4 space-y-4">
          <div className="rounded-xl border border-aqua/25 bg-aqua/[0.06] p-4">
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
            <div className="rounded-xl border border-line bg-elevated/55 p-3.5">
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
            </div>

            <div className="rounded-xl border border-line bg-elevated/55 p-3.5">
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
          <div className="rounded-xl border border-line bg-elevated/40 p-4">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-200">技能树与六维属性</p>
              <span className="text-xs text-slate-500">{skills.length} 个成长领域</span>
            </div>

            {radarData.length >= 3 ? (
              <div className="mb-4 h-56 w-full rounded-xl border border-line/60 bg-canvas/30">
                <ResponsiveContainer width="100%" height="100%">
                  <RadarChart data={radarData} outerRadius="72%">
                    <PolarGrid stroke="rgb(var(--chart-grid-rgb))" />
                    <PolarAngleAxis dataKey="subject" tick={{ fill: "rgb(var(--slate-300-rgb))", fontSize: 12 }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "rgb(var(--panel-rgb))",
                        border: "1px solid rgb(var(--line-rgb))",
                        borderRadius: 10,
                      }}
                      formatter={(val: number, _name, item) => [
                        `${item.payload.effectiveHours} 有效h · Lv.${item.payload.level}（实计 ${item.payload.hours}h · 强度 ${val}）`,
                        "技能熟练度",
                      ]}
                    />
                    <Radar dataKey="value" stroke="rgb(var(--aqua-rgb))" fill="rgb(var(--aqua-rgb))" fillOpacity={0.28} />
                  </RadarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="mb-3 text-xs text-slate-500">积累至少 3 个成长分类后将解锁六维属性雷达图</p>
            )}

            {skills.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">完成第一段成长计时后即可点亮技能树</p>
            ) : (
              <div className="space-y-3">
                {skills.slice(0, 8).map(skill => (
                  <div key={skill.name}>
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: skill.color }} />
                        <span className="truncate font-semibold text-slate-100">{skill.name}</span>
                        <span className="rounded bg-elevated px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-aqua">
                          Lv.{skill.level}
                        </span>
                      </div>
                      <span className="shrink-0 tabular-nums text-slate-400">
                        {skill.effectiveHours} 有效h · {skill.currentLevelHours}/{skill.nextLevelHours}h
                      </span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-canvas/60">
                      <div
                        className="h-full rounded-full transition-[width]"
                        style={{ width: `${Math.round(skill.progressRatio * 100)}%`, backgroundColor: skill.color }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Yesterday Battle Report & Zero-Idle Bonus */}
      {activeTab === "report" && (
        <div className="mt-4 space-y-3">
          {/* Yesterday Zero-Idle Master Bonus */}
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/[0.07] p-3.5">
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
                <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-400/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-300">
                  <CheckCircle2 size={14} />已领取
                </span>
              ) : yesterdayReport.zeroIdleEligible ? (
                <button
                  type="button"
                  disabled={!gameSchemaReady || busyKey !== null}
                  onClick={() => void onClaimZeroIdle(yesterdayReport)}
                  className="h-9 shrink-0 rounded-lg bg-emerald-400 px-3 text-xs font-bold text-ink transition hover:brightness-105 disabled:opacity-50"
                >
                  {busyKey === yesterdayReport.zeroIdleEventKey ? "领取中..." : `领 +${ZERO_IDLE_REWARD_MINUTES} 分钟`}
                </button>
              ) : (
                <span className="shrink-0 text-xs text-slate-500">未达成</span>
              )}
            </div>
          </div>

          <div className={`rounded-xl border p-4 ${gradeStyles[yesterdayReport.grade].border} ${gradeStyles[yesterdayReport.grade].bg}`}>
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
            <div className="rounded-xl border border-line bg-elevated/50 p-3">
              <p className="text-[11px] text-slate-500">昨日积分</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-aqua">{yesterdayReport.points}</p>
            </div>
            <div className="rounded-xl border border-line bg-elevated/50 p-3">
              <p className="text-[11px] text-slate-500">成长 / 游玩</p>
              <p className="mt-1 text-sm font-semibold tabular-nums text-slate-100">
                {yesterdayReport.growthMinutes}m / {yesterdayReport.playMinutes}m
              </p>
            </div>
            <div className="rounded-xl border border-line bg-elevated/50 p-3">
              <p className="text-[11px] text-slate-500">昨日手气</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-amber-300">
                {yesterdayReport.avgLuckIndex != null ? `${yesterdayReport.avgLuckIndex}%` : "暂无"}
              </p>
            </div>
            <div className="rounded-xl border border-line bg-elevated/50 p-3">
              <p className="text-[11px] text-slate-500">时间复利</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-emerald-400">
                +{yesterdayReport.interestMinutes}m
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-elevated/40 p-3.5 text-xs leading-6 text-slate-300">
            <p>
              昨日综合密度：
              <span className={`font-semibold ${yesterdayLifeDps.rank.tone}`}>
                {yesterdayLifeDps.lifeDps} /10（{yesterdayLifeDps.rank.label}）
              </span>
              {" · "}娱乐积分 <span className="font-semibold text-coral">+{yesterdayLifeDps.joyPoints}</span>
              {yesterdayLifeDps.synergyActive && (
                <span className="ml-1.5 rounded bg-amber-400/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-300">
                  ✦ 黄金平衡日
                </span>
              )}
            </p>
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
            {yesterdayReport.dailyNetSettlementMinutes !== null && (
              <p>
                每日净收支 1 倍结算：
                <span className={`font-semibold tabular-nums ${yesterdayReport.dailyNetSettlementMinutes >= 0 ? "text-emerald-400" : "text-coral"}`}>
                  {yesterdayReport.dailyNetSettlementMinutes >= 0 ? "+" : ""}
                  {formatShortMinutes(yesterdayReport.dailyNetSettlementMinutes)} 分钟（
                  {yesterdayReport.dailyNetSettlementMinutes >= 0 ? "净挣再赠 1 倍" : "净耗多扣 1 倍"}）
                </span>
              </p>
            )}
          </div>

          {gameLedgerEvents.length > 0 && (
            <details className="rounded-xl border border-line/70 bg-elevated/30 px-3.5 py-2.5">
              <summary className="cursor-pointer list-none text-xs font-semibold text-slate-400">
                最近奖惩与任务赏金流水 · {gameLedgerEvents.length}
              </summary>
              <ul className="mt-2 divide-y divide-line/50">
                {gameLedgerEvents.slice(0, 12).map(ev => (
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
    </section>
  );
}
