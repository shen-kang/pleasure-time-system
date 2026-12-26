"use client";

import { parseISO } from "date-fns";
import { ListChecks } from "lucide-react";
import { LifeChecklist } from "@/components/life-checklist";
import { GameHall, type GameHallTab } from "@/components/game-hall";
import { TwoFactorSettings } from "@/components/two-factor-settings";
import { CircadianCoachPanel } from "@/components/circadian-coach-panel";
import { calculateChecklistEffectiveReward, checklistRestoreRows, checklistRewardEventKey, fetchChecklistItems, type ChecklistCategory, type ChecklistItem } from "@/lib/checklist";
import { buildAiCoachBrief, buildCircadianHeatmap, evaluateMonthlyBackupReminder } from "@/lib/insights";
import { BarChart3, Bike, CalendarDays, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CircleStop, Clock3, DatabaseBackup, Dices, Download, FileCheck2, Flame, Gamepad2, Gauge, Gift, Info, LogOut, Moon, Percent, Play, Plus, RefreshCw, Route, Settings, ShieldAlert, ShieldCheck, Sparkles, Sun, Trash2, TreePine, TrendingUp, Trophy, Undo2, Upload, Volume2, VolumeX, Wallet, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Legend, Line, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipProps } from "recharts";
import { supabase } from "@/lib/supabase";
import { ActiveTimer, ActivityRecord, CategoryKind, colorPalette, EntertainmentSpend, GameLedgerEvent, GoalReward, GoalRewardType, IdleAutoTrigger, Period, ThemeMode, TimeInterestRatePeriod, TimerKind, TimerSyncResult, UserCategory, UserSettings } from "@/lib/types";
import { calculateActivityRewardRange, calculateEntertainmentCharge, calculateGoalBonusRange, calculateGoalRequiredDailyPoints, calculateLuckIndex, calculateQuotaBalances, calculateQuotaSupportDays, drawRewardRate, getCurrentTimeInterestAnnualRate, GOAL_DEFINITIONS, GOAL_DENSITY_TIER1_THRESHOLD, GOAL_DENSITY_TIER2_THRESHOLD, MAX_TIME_INTEREST_ANNUAL_RATE, resolveGoalEffectiveBonusRate, summarizeGoalRoundPoints } from "@/lib/calculations";
import { buildDailyNetHistory, buildYesterdayReport, calculateCharacterProgress, calculateDailyStreak, calculateFlowBoostedRange, calculateSkillTree, classifyRewardRarity, ZERO_IDLE_REWARD_MINUTES, type RewardRarityCode, type YesterdayReport } from "@/lib/gamification";
import {
  buildActivityDpsRankings,
  buildDailyLifeDpsMap,
  buildPastMonthlySeasons,
  calculateDpsRankProgress,
  calculateLifeDpsSummary,
  calculateMonthlyPersonalRecords,
  calculateMonthlySeasonSummary,
  calculatePlayPowerComparison,
  calculateQualityCritChance,
  detectNewPersonalRecords,
  spendJoyPoints,
  SYNERGY_MIN_GROWTH_DPS,
  SYNERGY_MIN_JOY_DPS,
  type BrokenPersonalRecord,
} from "@/lib/life-dps";
import { DEFAULT_IDLE_AUTO_PLAY_SECONDS, evaluateIdleSupervision, formatCountdownSeconds, formatIdleThresholdLabel, MAX_IDLE_AUTO_PLAY_SECONDS, MIN_IDLE_AUTO_PLAY_SECONDS, normalizeIdleThresholdSeconds, resolveIdleSince } from "@/lib/idle-supervision";
import { isTimerRolloverDue } from "@/lib/timer-rollover";
import { backupRecordCount, createPleasureBackup, parsePleasureBackup, type PleasureBackup } from "@/lib/backup";
import { buildPeriodReview, completedAnalyticsRange, type PeriodReview } from "@/lib/review";
import { buildTimelineDisplayMetadata, buildTimelineGaps, clipTimelineSpans, createTimelineSpan, timelineLabelHourStart, timelineLabelMinimumDurationMs, TimelineDisplayMetadata, TimelineGap, TimelineSpan } from "@/lib/timeline";
import { addBusinessDays, addBusinessMonths, businessDateParts, businessMonthStart, endOfBusinessDay, formatBusinessDate, isSameBusinessDay, parseBusinessDateKey, startOfBusinessDay, startOfBusinessMonth } from "@/lib/timezone";

const DAILY_TARGET = GOAL_DEFINITIONS.find(goal => goal.type === "daily")?.targetPoints ?? 75;
const ROLLING_WEEK_DAYS = 7;
const ROLLING_MONTH_DAYS = 30;
const DEFAULT_ESTIMATED_GROWTH_POINTS_PER_HOUR = 12;
const DEFAULT_TIME_INTEREST_ANNUAL_RATE = 36.5;
const DEFAULT_REWARD_RATE_MIN = 3;
const DEFAULT_REWARD_RATE_MAX = 7;
const DEFAULT_ENTERTAINMENT_ADJUSTMENT_PERCENT = 50;
const DEFAULT_NEUTRAL_CATEGORIES = [
  { name: "睡眠", color: "#6366F1" },
  { name: "饮食", color: "#F59E0B" },
] as const;
const DEFAULT_ENTERTAINMENT_CATEGORIES = [
  { name: "游戏", color: "#FF7664" },
  { name: "影视", color: "#EC4899" },
  { name: "运动社交", color: "#10B981" },
  { name: "刷手机", color: "#64748B" },
] as const;
const DAILY_POINT_TICK_STEP = 20;
const HOUR_TICK_STEP = 4;
const recordStoragePrefix = "pleasure-records-";
const spendStoragePrefix = "pleasure-spends-";
const goalRewardStoragePrefix = "pleasure-goal-rewards-";
const soundStorageKey = "pleasure-sounds-enabled";
const themeStorageKey = "pleasure-theme";
const growthPointsPerHourStorageKey = "pleasure-growth-points-per-hour";
const timeInterestRateStoragePrefix = "pleasure-time-interest-rates-";
const idleSupervisionEnabledStoragePrefix = "pleasure-idle-supervision-enabled-";
const idleThresholdSecondsStoragePrefix = "pleasure-idle-threshold-seconds-";
const idleSinceStoragePrefix = "pleasure-idle-since-";
const autoPlaySessionStoragePrefix = "pleasure-auto-play-session-";
const idleTriggerStoragePrefix = "pleasure-idle-triggers-";
const yesterdayReportSeenStoragePrefix = "pleasure-yesterday-report-seen-";
const chartTooltipStyle = {
  backgroundColor: "rgb(var(--panel-rgb))",
  border: "1px solid rgb(var(--line-rgb))",
  borderRadius: 8,
  boxShadow: "0 12px 30px rgba(0, 0, 0, 0.28)",
};
const chartLabelStyle = { color: "rgb(var(--slate-300-rgb))" };
const chartTick = { fill: "rgb(var(--slate-400-rgb))", fontSize: 12 };

function readLocal<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try { const v = window.localStorage.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; }
}

function writeLocal(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(key, JSON.stringify(value));
}

function validTimeInterestRates(value: unknown): TimeInterestRatePeriod[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is TimeInterestRatePeriod => {
    if (!item || typeof item !== "object") return false;
    const period = item as Partial<TimeInterestRatePeriod>;
    const rate = Number(period.annual_rate_percent);
    return typeof period.id === "string"
      && typeof period.effective_at === "string"
      && Number.isFinite(Date.parse(period.effective_at))
      && Number.isFinite(rate)
      && rate >= 0
      && rate <= MAX_TIME_INTEREST_ANNUAL_RATE;
  });
}

function createLocalTimeInterestRate(annualRate: number, effectiveAt = new Date().toISOString()): TimeInterestRatePeriod {
  return {
    id: globalThis.crypto?.randomUUID?.() || `local-${Date.now()}`,
    annual_rate_percent: annualRate,
    effective_at: effectiveAt,
    created_at: effectiveAt,
  };
}

function clampNumber(value: number, min: number, max: number) { return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min)); }
function halfPointScore(value: unknown, fallback: number) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.round(clampNumber(numeric, 0, 10) * 2) / 2;
}
function formatMinutes(value: number) { return Number(value.toFixed(1)).toLocaleString("zh-CN", { maximumFractionDigits: 1 }); }
function formatHoursOneDecimal(minutes: number, showPositiveSign = false) {
  const hours = minutes / 60;
  const rounded = Math.round(hours * 10) / 10;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const sign = normalized > 0 && showPositiveSign ? "+" : normalized < 0 ? "-" : "";
  return `${sign}${Math.abs(normalized).toFixed(1)}h`;
}
function formatSmartDuration(minutes: number, showPositiveSign = false) {
  const abs = Math.abs(minutes);
  if (abs < 0.05) return "0m";
  const sign = minutes > 0 ? (showPositiveSign ? "+" : "") : minutes < 0 ? "-" : "";
  if (abs >= 60) {
    return `${sign}${(abs / 60).toFixed(1)}h`;
  }
  const roundedMin = Math.round(abs);
  if (roundedMin >= 60) return `${sign}1.0h`;
  return `${sign}${roundedMin}m`;
}
function formatChartHours(value: unknown) {
  const hours = Number(value);
  return Number.isFinite(hours) ? hours.toLocaleString("zh-CN", { maximumFractionDigits: 2 }) : "0";
}

function CategoryChartTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;

  const entry = payload[0];
  const category = entry.payload as { name?: string; color?: string } | undefined;
  const color = category?.color || entry.color || "rgb(var(--slate-300-rgb))";

  return (
    <div className="px-3 py-2 text-sm font-semibold" style={chartTooltipStyle}>
      <span style={{ color }}>{category?.name || entry.name}：{formatChartHours(entry.value)} 小时</span>
    </div>
  );
}
function durationParts(value: number) {
  const roundedMinutes = Math.round(Math.abs(value));
  return {
    sign: value > 0 ? "+" : value < 0 ? "-" : "",
    hours: Math.floor(roundedMinutes / 60),
    minutes: roundedMinutes % 60,
  };
}
function formatHoursAndMinutes(value: number, showPositiveSign = false) {
  const parts = durationParts(value);
  const sign = parts.sign === "+" && !showPositiveSign ? "" : parts.sign;
  return `${sign}${parts.hours > 0 ? `${parts.hours}小时` : ""}${parts.minutes}分钟`;
}
function formatHoursMinutesAndSeconds(value: number) {
  const totalSeconds = Math.max(0, Math.round(Math.abs(value) * 60));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const sign = value < 0 ? "-" : "";
  return `${sign}${hours > 0 ? `${hours}小时` : ""}${minutes}分钟${seconds}秒`;
}
function formatPreciseInterest(minutes: number) {
  const totalSeconds = Math.max(0, Math.round(minutes * 60));
  if (totalSeconds < 60) return `${totalSeconds}秒`;
  const wholeMinutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (wholeMinutes < 60) return `${wholeMinutes}分${seconds > 0 ? `${seconds}秒` : ""}`;
  return formatHoursAndMinutes(totalSeconds / 60);
}
function estimateGrowthMinutes(remainingPoints: number, pointsPerHour: number) {
  if (!Number.isFinite(pointsPerHour) || pointsPerHour <= 0) return 0;
  return Math.max(0, remainingPoints) / pointsPerHour * 60;
}
function scoreSliderStyle(value: number, accent: "aqua" | "coral") {
  return {
    "--slider-progress": `${clampNumber(value, 0, 10) * 10}%`,
    "--slider-accent-rgb": `var(--${accent}-rgb)`,
  } as CSSProperties;
}
function formatRewardHours(minutes: number) { return Number((minutes / 60).toFixed(2)).toLocaleString("zh-CN", { maximumFractionDigits: 2 }); }
function formatRewardRange(minimum: number, maximum: number) {
  const lower = Math.min(minimum, maximum);
  const upper = Math.max(minimum, maximum);
  return lower === upper ? formatMinutes(lower) : `${formatMinutes(lower)}～${formatMinutes(upper)}`;
}
function actualSpendMinutes(spend: EntertainmentSpend) {
  if (spend.actual_minutes !== null && spend.actual_minutes !== undefined) return Number(spend.actual_minutes);
  if (spend.duration_seconds) return Number(spend.duration_seconds) / 60;
  return Number(spend.minutes);
}
function formatSignedPercent(value: number) {
  const rounded = Number(value.toFixed(1));
  return `${rounded > 0 ? "+" : ""}${formatMinutes(rounded)}%`;
}
function formatLuckIndex(rewardRate: number, minimumRewardRate: number, maximumRewardRate: number) {
  return `${formatMinutes(calculateLuckIndex(rewardRate, minimumRewardRate, maximumRewardRate))}%`;
}
function secureRandomValue() {
  if (typeof crypto === "undefined" || !crypto.getRandomValues) return Math.random();
  const value = new Uint32Array(1);
  crypto.getRandomValues(value);
  return value[0] / 4294967296;
}
function createSteppedTicks(minimum: number, maximum: number, step: number) {
  const count = Math.round((maximum - minimum) / step);
  return Array.from({ length: count + 1 }, (_, index) => minimum + index * step);
}

function NetBarValueLabel({ x = 0, y = 0, width = 0, value = 0, index = 0 }: { x?: number; y?: number; width?: number; value?: number | string; index?: number }) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue) || Math.abs(numericValue) < 0.005) return null;

  const label = `${numericValue > 0 ? "+" : ""}${formatChartHours(numericValue)}`;
  const laneOffset = index % 2 === 0 ? 0 : 12;
  const labelY = numericValue >= 0 ? y - 7 - laneOffset : y + 13 + laneOffset;
  const color = numericValue > 0 ? "#16A34A" : numericValue < 0 ? "#EF5B52" : "rgb(var(--slate-400-rgb))";

  return (
    <text x={x + width / 2} y={labelY} textAnchor="middle" fill={color} stroke="rgb(var(--panel-rgb))" strokeWidth={2.5} paintOrder="stroke" fontSize={10} fontWeight={700}>
      {label}
    </text>
  );
}
function formatElapsed(totalSeconds: number) {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return [hours, minutes, seconds].map(value => String(value).padStart(2, "0")).join(":");
}
function elapsedSeconds(startedAt: string, endedAt = Date.now()) {
  return Math.max(0, Math.floor((endedAt - parseISO(startedAt).getTime()) / 1000));
}
let cueAudioContext: AudioContext | null = null;

function unlockAudio(enabled: boolean) {
  if (!enabled || typeof window === "undefined") return;
  const AudioContextCtor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) return null;
  cueAudioContext ??= new AudioContextCtor();

  if (cueAudioContext.state !== "running") void cueAudioContext.resume().catch(() => undefined);

  // iOS Safari only unlocks Web Audio when a source starts during a direct tap.
  const source = cueAudioContext.createBufferSource();
  const gain = cueAudioContext.createGain();
  gain.gain.value = 0;
  source.buffer = cueAudioContext.createBuffer(1, 1, cueAudioContext.sampleRate);
  source.connect(gain).connect(cueAudioContext.destination);
  source.start();
  return cueAudioContext;
}

function playCue(kind: TimerKind, enabled: boolean, rarity?: RewardRarityCode) {
  if (kind === "neutral") return;
  const context = unlockAudio(enabled);
  if (!context) return;

  if (rarity === "UR" && typeof navigator !== "undefined" && "vibrate" in navigator) {
    try { navigator.vibrate([30, 40, 70]); } catch { /* ignore unsupported */ }
  }

  const scheduleNotes = () => {
    const notes = rarity === "UR"
      ? [523.25, 659.25, 783.99, 1046.5]
      : rarity === "SSR"
        ? [587.33, 739.99, 880, 1174.66]
        : kind === "activity"
          ? [523.25, 659.25, 783.99]
          : [246.94, 196, 164.81];
    const start = context.currentTime + 0.01;
    notes.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const noteStart = start + index * 0.09;
      oscillator.type = rarity === "UR" ? "triangle" : kind === "activity" ? "sine" : "triangle";
      oscillator.frequency.setValueAtTime(frequency, noteStart);
      gain.gain.setValueAtTime(0.0001, noteStart);
      gain.gain.exponentialRampToValueAtTime(rarity === "UR" ? 0.14 : kind === "activity" ? 0.12 : 0.075, noteStart + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + 0.18);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(noteStart);
      oscillator.stop(noteStart + 0.2);
    });
  };

  if (context.state === "running") scheduleNotes();
  else void context.resume().then(scheduleNotes).catch(() => undefined);
}
function fallbackCategoryColor(name: string) {
  const hash = Array.from(name).reduce((total, character) => total + character.charCodeAt(0), 0);
  return colorPalette[hash % colorPalette.length];
}
function chartLabel(date: Date, period: Period) {
  const parts = businessDateParts(date);
  if (period === "week") return ["日","一","二","三","四","五","六"][parts.weekday];
  if (period === "month") return formatBusinessDate(date, "month-day-slash");
  return `${String(parts.month).padStart(2, "0")}月`;
}
function mergeGoalRewards(current: GoalReward[], incoming: GoalReward[]) {
  return Array.from(new Map([...incoming, ...current].map(reward => [reward.id, reward])).values())
    .sort((a, b) => parseISO(b.awarded_at).getTime() - parseISO(a.awarded_at).getTime());
}
function goalRewardLabel(type: GoalRewardType) {
  return GOAL_DEFINITIONS.find(goal => goal.type === type)?.label || "目标奖励";
}

const lastBackupAtStorageKey = "pleasure-last-backup-at-v1";
const dismissedBackupMonthStorageKey = "pleasure-dismissed-backup-month-v1";

type HistoryItem = {
  id: string;
  kind: "activity" | "spend" | "neutral" | "reward";
  created_at: string;
  category?: string;
  hours?: number;
  minutes?: number;
  focus_score?: number;
  points?: number;
  earned_minutes?: number;
  amount?: number;
  actual_minutes?: number | null;
  enjoyment_score?: number | null;
  joy_points?: number | null;
  adjustment_percent?: number | null;
  duration_seconds?: number | null;
  reward_type?: GoalRewardType;
  bonus_points?: number;
  reward_rate?: number | null;
  note?: string | null;
};

type SettlementReveal = {
  activity: ActivityRecord;
  goalRewards: GoalReward[];
  rangeMinimum: number;
  rangeMaximum: number;
  revealed: boolean;
  brokenRecords?: BrokenPersonalRecord[];
};

type NewRecordCelebration = {
  title: string;
  subtitle: string;
  records: BrokenPersonalRecord[];
};

type MetricExplanation = {
  title: string;
  formula: string;
  details: string[];
};

type NavigationSection = "workspace" | "checklist" | "hall" | "timeline" | "data";

type ToastState = {
  msg: string;
  type: "success" | "error";
  action?: { label: string; run: () => void | Promise<void> };
};

function historyDurationSeconds(item: HistoryItem) {
  if (item.kind === "reward") return 0;
  if (Number(item.duration_seconds) > 0) return Number(item.duration_seconds);
  if (item.kind === "activity" || item.kind === "neutral") return (Number(item.hours) * 60 + Number(item.minutes)) * 60;
  return Number(item.actual_minutes ?? item.amount ?? 0) * 60;
}

function formatTimelineDuration(seconds: number) {
  if (seconds <= 0) return "0分钟";
  const totalMinutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}分钟`;
  if (minutes === 0) return `${hours}小时`;
  return `${hours}小时${minutes}分钟`;
}

function summarizeTimelineDay(spans: TimelineSpan[], date: Date) {
  const dayStartMs = startOfBusinessDay(date).getTime();
  const dayEndMs = addBusinessDays(date, 1).getTime();
  const clipped = clipTimelineSpans(spans, dayStartMs, dayEndMs);
  const growthSeconds = clipped
    .filter(span => span.kind === "activity")
    .reduce((sum, span) => sum + (span.endMs - span.startMs) / 1000, 0);
  const playSeconds = clipped
    .filter(span => span.kind === "spend")
    .reduce((sum, span) => sum + (span.endMs - span.startMs) / 1000, 0);
  const neutralSeconds = clipped
    .filter(span => span.kind === "neutral")
    .reduce((sum, span) => sum + (span.endMs - span.startMs) / 1000, 0);
  return { clipped, growthSeconds, playSeconds, neutralSeconds };
}

function HistoricalDatePicker({
  value,
  min,
  max,
  goldenDates,
  onChange,
}: {
  value: string;
  min: string;
  max: string;
  goldenDates?: Set<string>;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const initial = value || max || min;
    return startOfBusinessMonth(initial ? parseBusinessDateKey(initial) : new Date());
  });
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!value) return;
    setVisibleMonth(startOfBusinessMonth(parseBusinessDateKey(value)));
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePress);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePress);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const minDate = parseBusinessDateKey(min);
  const maxDate = parseBusinessDateKey(max);
  const monthStart = startOfBusinessMonth(visibleMonth);
  const gridStart = addBusinessDays(monthStart, -businessDateParts(monthStart).weekday);
  const calendarDays = Array.from({ length: 42 }, (_, index) => addBusinessDays(gridStart, index));
  const previousMonth = addBusinessMonths(visibleMonth, -1);
  const nextMonth = addBusinessMonths(visibleMonth, 1);
  const minMonthKey = formatBusinessDate(minDate, "month-key");
  const maxMonthKey = formatBusinessDate(maxDate, "month-key");
  const previousDisabled = formatBusinessDate(previousMonth, "month-key") < minMonthKey;
  const nextDisabled = formatBusinessDate(nextMonth, "month-key") > maxMonthKey;

  return (
    <div ref={rootRef} className="relative min-w-0 flex-1">
      <button
        type="button"
        aria-label={`选择历史日期 ${value}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
        className={`flex h-11 w-full min-w-0 items-center gap-2 rounded-lg border bg-canvas px-3 text-left transition ${open ? "border-aqua/60 text-slate-100" : "border-line text-slate-300 hover:border-aqua/40"}`}
      >
        <CalendarDays size={17} className="shrink-0 text-aqua" />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold tabular-nums">{value ? formatBusinessDate(parseBusinessDateKey(value), "date-slash") : "选择日期"}</span>
        {value && goldenDates?.has(value) && (
          <span className="shrink-0 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300" title="黄金平衡日（成长 ≥6.0 且娱乐 ≥7.0）">
            ✦ 金日
          </span>
        )}
        <ChevronDown size={16} className={`shrink-0 text-slate-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div role="dialog" aria-label="历史日期日历" className="absolute left-1/2 top-[calc(100%+0.5rem)] z-[70] w-[min(19rem,calc(100vw-2.5rem))] -translate-x-1/2 rounded-lg border border-line bg-panel p-3 shadow-deep">
          <div className="flex items-center justify-between gap-3">
            <p className="px-1 text-sm font-semibold tabular-nums text-slate-100">{formatBusinessDate(visibleMonth, "month-label")}</p>
            <div className="flex gap-1">
              <button type="button" aria-label="上个月" disabled={previousDisabled} onClick={() => setVisibleMonth(previousMonth)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition hover:bg-elevated hover:text-aqua disabled:cursor-not-allowed disabled:opacity-25"><ChevronLeft size={17} /></button>
              <button type="button" aria-label="下个月" disabled={nextDisabled} onClick={() => setVisibleMonth(nextMonth)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition hover:bg-elevated hover:text-aqua disabled:cursor-not-allowed disabled:opacity-25"><ChevronRight size={17} /></button>
            </div>
          </div>
          <div className="mt-2 grid grid-cols-7 text-center text-[10px] font-medium text-slate-500">
            {["日", "一", "二", "三", "四", "五", "六"].map(day => <span key={day} className="py-1.5">{day}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {calendarDays.map(day => {
              const dateValue = formatBusinessDate(day, "date-key");
              const disabled = dateValue < min || dateValue > max;
              const selected = dateValue === value;
              const outsideMonth = formatBusinessDate(day, "month-key") !== formatBusinessDate(visibleMonth, "month-key");
              const isGolden = !disabled && Boolean(goldenDates?.has(dateValue));
              return (
                <button
                  type="button"
                  key={dateValue}
                  aria-label={`${formatBusinessDate(day, "full-date-label")}${isGolden ? "（黄金平衡日）" : ""}`}
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => { onChange(dateValue); setOpen(false); }}
                  className={`relative flex aspect-square min-h-8 items-center justify-center rounded-md text-xs tabular-nums transition ${
                    selected
                      ? isGolden
                        ? "bg-amber-400 font-bold text-ink ring-1 ring-amber-300"
                        : "bg-aqua font-bold text-ink"
                      : isGolden
                        ? "border border-amber-400/50 bg-amber-400/15 font-semibold text-amber-200 hover:bg-amber-400/25"
                        : outsideMonth
                          ? "text-slate-600 hover:bg-elevated hover:text-slate-300"
                          : "text-slate-300 hover:bg-elevated hover:text-aqua"
                  } disabled:cursor-not-allowed disabled:opacity-20`}
                >
                  {businessDateParts(day).day}
                  {isGolden && (
                    <span
                      aria-hidden="true"
                      className={`absolute right-0.5 top-0 text-[9px] leading-none ${selected ? "text-ink" : "text-amber-300"}`}
                    >
                      ✦
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {goldenDates && goldenDates.size > 0 && (
            <p className="mt-2 flex items-center justify-between border-t border-line/70 pt-2 text-[10px] text-amber-300/90">
              <span>✦ 金标 = 黄金平衡日（成长 ≥6 · 娱乐 ≥7）</span>
              <span className="tabular-nums text-slate-400">累计 {goldenDates.size} 天</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default function Home() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState("");
  const [authLoading, setAuthLoading] = useState(true);

  // ---------- auth ----------
  useEffect(() => {
    const client = supabase;
    if (!client) { setAuthLoading(false); return; }
    let active = true;

    async function syncAuthorizedSession(session: { user: { id: string; email?: string } } | null) {
      if (!active) return;
      if (!session) {
        setUserId(null);
        setUserEmail("");
        setAuthLoading(false);
        router.replace("/login");
        return;
      }
      const { data: aalData } = await client!.auth.mfa.getAuthenticatorAssuranceLevel();
      if (!active) return;
      if (aalData?.nextLevel === "aal2" && aalData.currentLevel !== "aal2") {
        setUserId(null);
        setUserEmail("");
        setAuthLoading(false);
        router.replace("/login");
        return;
      }
      setUserId(session.user.id);
      setUserEmail(session.user.email || "");
      setAuthLoading(false);
    }

    client.auth.getSession().then(({ data: { session } }) => {
      void syncAuthorizedSession(session);
    });
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      void syncAuthorizedSession(session);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [router]);

  // ---------- state ----------
  const [categories, setCategories] = useState<UserCategory[]>([]);
  const [records, setRecords] = useState<ActivityRecord[]>([]);
  const [spends, setSpends] = useState<EntertainmentSpend[]>([]);
  const [goalRewards, setGoalRewards] = useState<GoalReward[]>([]);
  const [activeTimer, setActiveTimer] = useState<ActiveTimer | null>(null);
  const [selectedNeutralCat, setSelectedNeutralCat] = useState("");
  const [focusScore, setFocusScore] = useState(10);
  const [spendMinutes, setSpendMinutes] = useState("");
  const [entertainmentScore, setEntertainmentScore] = useState(5);
  const [period, setPeriod] = useState<Period>("week");
  const [trendView, setTrendView] = useState<"overview" | "net">("overview");
  const [settingsTab, setSettingsTab] = useState<"appearance" | "rules" | "categories" | "data">("appearance");
  const [syncState, setSyncState] = useState<"cloud" | "local">("local");
  const [showCatModal, setShowCatModal] = useState(false);
  const [showLongGoals, setShowLongGoals] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState<string>(colorPalette[0]);
  const [newNeutralName, setNewNeutralName] = useState("");
  const [newNeutralColor, setNewNeutralColor] = useState<string>(colorPalette[10]);
  const [newPlayName, setNewPlayName] = useState("");
  const [newPlayColor, setNewPlayColor] = useState<string>(colorPalette[1]);
  const [selectedSpendCategory, setSelectedSpendCategory] = useState("");
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [savingCategoryId, setSavingCategoryId] = useState<string | null>(null);
  const [catMsg, setCatMsg] = useState("");
  const [highlightedLine, setHighlightedLine] = useState<string | null>(null);
  const [expandedTimelineId, setExpandedTimelineId] = useState<string | null>(null);
  const [selectedHistoricalDate, setSelectedHistoricalDate] = useState("");
  const [saving, setSaving] = useState<"spend" | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [timerAction, setTimerAction] = useState<"starting" | "finishing" | null>(null);
  const [timerNow, setTimerNow] = useState(() => Date.now());
  const [timerSchemaReady, setTimerSchemaReady] = useState(true);
  const [neutralSchemaReady, setNeutralSchemaReady] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [rewardRateMin, setRewardRateMin] = useState(DEFAULT_REWARD_RATE_MIN);
  const [rewardRateMax, setRewardRateMax] = useState(DEFAULT_REWARD_RATE_MAX);
  const [rewardRateMinInput, setRewardRateMinInput] = useState(String(DEFAULT_REWARD_RATE_MIN));
  const [rewardRateMaxInput, setRewardRateMaxInput] = useState(String(DEFAULT_REWARD_RATE_MAX));
  const [entertainmentAdjustmentPercent, setEntertainmentAdjustmentPercent] = useState(DEFAULT_ENTERTAINMENT_ADJUSTMENT_PERCENT);
  const [entertainmentAdjustmentInput, setEntertainmentAdjustmentInput] = useState(String(DEFAULT_ENTERTAINMENT_ADJUSTMENT_PERCENT));
  const [estimatedGrowthPointsPerHour, setEstimatedGrowthPointsPerHour] = useState(DEFAULT_ESTIMATED_GROWTH_POINTS_PER_HOUR);
  const [estimatedGrowthPointsPerHourInput, setEstimatedGrowthPointsPerHourInput] = useState(String(DEFAULT_ESTIMATED_GROWTH_POINTS_PER_HOUR));
  const [timeInterestRates, setTimeInterestRates] = useState<TimeInterestRatePeriod[]>([]);
  const [timeInterestAnnualRate, setTimeInterestAnnualRate] = useState(DEFAULT_TIME_INTEREST_ANNUAL_RATE);
  const [timeInterestAnnualRateInput, setTimeInterestAnnualRateInput] = useState(String(DEFAULT_TIME_INTEREST_ANNUAL_RATE));
  const [settingsSchemaReady, setSettingsSchemaReady] = useState(true);
  const [entertainmentRatingSchemaReady, setEntertainmentRatingSchemaReady] = useState(true);
  const [growthEstimateSchemaReady, setGrowthEstimateSchemaReady] = useState(true);
  const [timeInterestSchemaReady, setTimeInterestSchemaReady] = useState(true);
  const [goalSchemaReady, setGoalSchemaReady] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settlementReveal, setSettlementReveal] = useState<SettlementReveal | null>(null);
  const [newRecordCelebration, setNewRecordCelebration] = useState<NewRecordCelebration | null>(null);
  const [pendingRecordCelebration, setPendingRecordCelebration] = useState<NewRecordCelebration | null>(null);
  const [metricExplanation, setMetricExplanation] = useState<MetricExplanation | null>(null);
  const [activeSection, setActiveSection] = useState<NavigationSection>("workspace");
  const [timerConsoleTab, setTimerConsoleTab] = useState<TimerKind>("activity");
  const [mobileReviewTab, setMobileReviewTab] = useState<"timeline" | "data" | "goals">("timeline");
  const [backupPreview, setBackupPreview] = useState<PleasureBackup | null>(null);
  const [backupError, setBackupError] = useState("");
  const [backupBusy, setBackupBusy] = useState<"export" | "restore" | null>(null);
  const [initialSyncDone, setInitialSyncDone] = useState(false);
  const [idleSupervisionEnabled, setIdleSupervisionEnabled] = useState(true);
  const [idleThresholdSeconds, setIdleThresholdSeconds] = useState(DEFAULT_IDLE_AUTO_PLAY_SECONDS);
  const [idleThresholdMinutesInput, setIdleThresholdMinutesInput] = useState(String(DEFAULT_IDLE_AUTO_PLAY_SECONDS / 60));
  const [idleSince, setIdleSince] = useState<number | null>(null);
  const [autoStartedPlaySessionId, setAutoStartedPlaySessionId] = useState<string | null>(null);
  const [gameLedgerEvents, setGameLedgerEvents] = useState<GameLedgerEvent[]>([]);
  const [idleAutoTriggers, setIdleAutoTriggers] = useState<IdleAutoTrigger[]>([]);
  const [gameSchemaReady, setGameSchemaReady] = useState(true);
  const [gameHallTab, setGameHallTab] = useState<GameHallTab>("dps");
  const [gameBusyKey, setGameBusyKey] = useState<string | null>(null);
  const [yesterdayReportModalOpen, setYesterdayReportModalOpen] = useState(false);
  const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>([]);
  const [requestedChecklistCat, setRequestedChecklistCat] = useState<ChecklistCategory | null>(null);
  const [timerNote, setTimerNote] = useState("");
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [dismissedBackupMonth, setDismissedBackupMonth] = useState<string | null>(null);
  const goalClaimInFlight = useRef(false);
  const revealTimeoutRef = useRef<number | null>(null);
  const toastTimeoutRef = useRef<number | null>(null);
  const rememberedScoresUserRef = useRef<string | null>(null);
  const timerMutationVersionRef = useRef(0);
  const timerMutationsRef = useRef(0);
  const timerScoreQueueRef = useRef<Promise<void>>(Promise.resolve());
  const refreshTimerDataRef = useRef<(() => Promise<void>) | null>(null);
  const lastRolloverRefreshRef = useRef(0);
  const lastAutoStartAttemptRef = useRef(0);
  const autoStartInFlightRef = useRef(false);
  const previousActiveTimerRef = useRef<ActiveTimer | null>(null);
  const settledDailyNetCheckKeyRef = useRef<string | null>(null);
  const growthCategories = useMemo(
    () => categories.filter(category => category.kind !== "neutral" && category.kind !== "entertainment"),
    [categories],
  );
  const neutralCategories = useMemo(() => categories.filter(category => category.kind === "neutral"), [categories]);
  const entertainmentCategories = useMemo(
    () => categories.filter(category => category.kind === "entertainment"),
    [categories],
  );

  // ---------- toast ----------
  const [toast, setToast] = useState<ToastState | null>(null);
  function showToast(msg: string, type: "success" | "error" = "success", action?: ToastState["action"]) {
    if (toastTimeoutRef.current !== null) window.clearTimeout(toastTimeoutRef.current);
    setToast({ msg, type, action });
    toastTimeoutRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimeoutRef.current = null;
    }, action ? 8000 : 2200);
  }

  useEffect(() => {
    setSoundEnabled(readLocal(soundStorageKey, true));
    setTheme(readLocal<ThemeMode>(themeStorageKey, "dark"));
    setLastBackupAt(readLocal<string | null>(lastBackupAtStorageKey, null));
    setDismissedBackupMonth(readLocal<string | null>(dismissedBackupMonthStorageKey, null));
    const storedGrowthPointsPerHour = Number(readLocal(growthPointsPerHourStorageKey, DEFAULT_ESTIMATED_GROWTH_POINTS_PER_HOUR));
    const validGrowthPointsPerHour = Number.isFinite(storedGrowthPointsPerHour) && storedGrowthPointsPerHour > 0 && storedGrowthPointsPerHour <= 100
      ? storedGrowthPointsPerHour
      : DEFAULT_ESTIMATED_GROWTH_POINTS_PER_HOUR;
    setEstimatedGrowthPointsPerHour(validGrowthPointsPerHour);
    setEstimatedGrowthPointsPerHourInput(String(validGrowthPointsPerHour));
  }, []);

  useEffect(() => {
    const storageKey = timeInterestRateStoragePrefix + (userId || "local");
    const storedRates = validTimeInterestRates(readLocal<unknown>(storageKey, []));
    const rates = storedRates.length > 0
      ? storedRates
      : [createLocalTimeInterestRate(DEFAULT_TIME_INTEREST_ANNUAL_RATE)];
    const latest = [...rates].sort((a, b) => Date.parse(b.effective_at) - Date.parse(a.effective_at))[0];
    const annualRate = Number(latest?.annual_rate_percent ?? DEFAULT_TIME_INTEREST_ANNUAL_RATE);
    setTimeInterestRates(rates);
    setTimeInterestAnnualRate(annualRate);
    setTimeInterestAnnualRateInput(String(annualRate));
    writeLocal(storageKey, rates);
  }, [userId]);

  useEffect(() => {
    writeLocal(timeInterestRateStoragePrefix + (userId || "local"), timeInterestRates);
  }, [timeInterestRates, userId]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    themeMeta?.setAttribute("content", theme === "dark" ? "#0D0F0E" : "#F4F7F5");
    writeLocal(themeStorageKey, theme);
  }, [theme]);

  useEffect(() => {
    const scope = userId || "local";
    const storedEnabled = readLocal<unknown>(idleSupervisionEnabledStoragePrefix + scope, true);
    const enabled = typeof storedEnabled === "boolean" ? storedEnabled : true;
    const storedThreshold = normalizeIdleThresholdSeconds(
      readLocal<unknown>(idleThresholdSecondsStoragePrefix + scope, DEFAULT_IDLE_AUTO_PLAY_SECONDS),
    );
    const storedAutoSession = readLocal<unknown>(autoPlaySessionStoragePrefix + scope, null);
    const storedTriggers = readLocal<IdleAutoTrigger[]>(idleTriggerStoragePrefix + scope, []);
    setIdleSupervisionEnabled(enabled);
    setIdleThresholdSeconds(storedThreshold);
    setIdleThresholdMinutesInput(String(Number((storedThreshold / 60).toFixed(1))));
    setAutoStartedPlaySessionId(typeof storedAutoSession === "string" && storedAutoSession ? storedAutoSession : null);
    setIdleAutoTriggers(Array.isArray(storedTriggers) ? storedTriggers : []);
    setInitialSyncDone(false);
    setIdleSince(null);
    previousActiveTimerRef.current = null;
  }, [userId]);

  useEffect(() => {
    const shouldTickFast = Boolean(
      (activeTimer && timerAction !== "finishing")
      || (idleSupervisionEnabled && initialSyncDone && !activeTimer && !timerAction && timerSchemaReady),
    );
    const updateNow = () => setTimerNow(Date.now());
    updateNow();
    const interval = window.setInterval(updateNow, shouldTickFast ? 1000 : 60_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") updateNow();
    };
    window.addEventListener("focus", updateNow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", updateNow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [activeTimer, idleSupervisionEnabled, initialSyncDone, timerAction, timerSchemaReady]);

  useEffect(() => () => {
    if (revealTimeoutRef.current !== null) window.clearTimeout(revealTimeoutRef.current);
    if (toastTimeoutRef.current !== null) window.clearTimeout(toastTimeoutRef.current);
  }, []);

  useEffect(() => {
    if (neutralCategories.length === 0) setSelectedNeutralCat("");
    else if (!neutralCategories.some(category => category.name === selectedNeutralCat)) setSelectedNeutralCat(neutralCategories[0].name);
  }, [neutralCategories, selectedNeutralCat]);

  useEffect(() => {
    if (entertainmentCategories.length === 0) setSelectedSpendCategory("");
    else if (!entertainmentCategories.some(category => category.name === selectedSpendCategory)) setSelectedSpendCategory(entertainmentCategories[0].name);
  }, [entertainmentCategories, selectedSpendCategory]);

  const claimGoalRewards = useCallback(async () => {
    if (!supabase || !userId || !timeInterestSchemaReady || goalClaimInFlight.current) return [] as GoalReward[];
    goalClaimInFlight.current = true;
    try {
      const { data, error } = await supabase.rpc("claim_goal_rewards");
      if (error) {
        const missingSchema = ["42P01", "42883", "PGRST202"].includes(error.code)
          || error.message.toLowerCase().includes("goal_rewards")
          || error.message.toLowerCase().includes("claim_goal_rewards");
        if (missingSchema) setGoalSchemaReady(false);
        return [];
      }
      const claimed = (data || []) as GoalReward[];
      setGoalSchemaReady(true);
      if (claimed.length > 0) setGoalRewards(current => mergeGoalRewards(current, claimed));
      return claimed;
    } finally {
      goalClaimInFlight.current = false;
    }
  }, [timeInterestSchemaReady, userId]);

  // ---------- load records ----------
  useEffect(() => {
    const rk = recordStoragePrefix + (userId || "local");
    const sk = spendStoragePrefix + (userId || "local");
    const gk = goalRewardStoragePrefix + (userId || "local");
    setRecords(readLocal(rk, [])); setSpends(readLocal(sk, [])); setGoalRewards(readLocal(gk, []));
   const recClient = supabase;
   if (!recClient || !userId) {
     setInitialSyncDone(true);
     return;
   }
   setSyncState("cloud");
   const uid = userId;
   let disposed = false;
   let loading = false;
   let reloadRequested = false;
   const timerSignature = (timer: ActiveTimer | null) => JSON.stringify(timer
     ? [timer.id, timer.session_id, timer.started_at, Number(timer.score)] : null);
   let loadedTimerSignature = "";

   const load = async () => {
     if (disposed) return;
     if (loading) { reloadRequested = true; return; }
     loading = true;
     const timerVersion = timerMutationVersionRef.current;
     try {
     // The database also runs this independently when every device is asleep.
     await recClient.rpc("sync_active_timer");
     // Settle any completed days since 2026-12-21 (1x bonus on net gain / 1x extra deduction on net loss).
     const settlementCheckKey = `${uid}:${formatBusinessDate(Date.now(), "date-key")}`;
     let newlySettledDailyNet: GameLedgerEvent[] = [];
     if (settledDailyNetCheckKeyRef.current !== settlementCheckKey) {
       settledDailyNetCheckKeyRef.current = settlementCheckKey;
       const { data: settlementData, error: settlementError } = await recClient.rpc("settle_daily_net_balance");
       if (!settlementError && settlementData && Array.isArray((settlementData as { settled?: unknown }).settled)) {
         newlySettledDailyNet = (settlementData as { settled: GameLedgerEvent[] }).settled;
       } else if (settlementError) {
         // Allow retry if transient error occurred
         settledDailyNetCheckKeyRef.current = null;
       }
     }
     const [{ data: rd }, { data: sd }, { data: td, error: timerError }, { data: cd }, { error: categoryKindError }, { data: settingsData, error: settingsError }, { data: adjustmentData, error: adjustmentError }, { data: growthEstimateData, error: growthEstimateError }, { data: interestSettingsData, error: interestSettingsError }, { data: interestHistoryData, error: interestHistoryError }, { data: goalData, error: goalError }, { data: ledgerData, error: ledgerError }, { data: triggerData, error: triggerError }] = await Promise.all([
       recClient.from("activity_records").select("*").eq("user_id", uid).order("created_at", { ascending: false }),
       recClient.from("entertainment_spends").select("*").eq("user_id", uid).order("created_at", { ascending: false }),
       recClient.from("active_timers").select("*").eq("user_id", uid).eq("is_running", true).maybeSingle(),
       recClient.from("categories").select("*").eq("user_id", uid).is("archived_at", null).order("created_at"),
       recClient.from("categories").select("kind").eq("user_id", uid).limit(1),
       recClient.from("user_settings").select("user_id, entertainment_minutes_per_point, reward_rate_min, reward_rate_max, theme, sound_enabled, updated_at").eq("user_id", uid).maybeSingle(),
       recClient.from("user_settings").select("entertainment_adjustment_percent").eq("user_id", uid).maybeSingle(),
       recClient.from("user_settings").select("estimated_growth_points_per_hour").eq("user_id", uid).maybeSingle(),
       recClient.from("user_settings").select("time_interest_annual_rate").eq("user_id", uid).maybeSingle(),
       recClient.from("time_interest_rate_history").select("*").eq("user_id", uid).order("effective_at", { ascending: true }),
       recClient.from("goal_rewards").select("*").eq("user_id", uid).order("awarded_at", { ascending: false }),
       recClient.from("game_ledger_events").select("*").eq("user_id", uid).order("created_at", { ascending: false }),
       recClient.from("idle_auto_triggers").select("*").eq("user_id", uid).order("triggered_at", { ascending: false }).limit(200),
     ]);
      if (disposed) return;
      if (rd) { setRecords(rd as ActivityRecord[]); writeLocal(rk, rd); }
      if (sd) { setSpends(sd as EntertainmentSpend[]); writeLocal(sk, sd); }
      if (rd && sd && rememberedScoresUserRef.current !== uid) {
        const latestGrowth = (rd as ActivityRecord[]).find(record => record.record_kind !== "neutral" && Number.isFinite(Number(record.focus_score)));
        const latestPlay = (sd as EntertainmentSpend[]).find(spend => spend.enjoyment_score !== null && spend.enjoyment_score !== undefined);
        if (latestGrowth) setFocusScore(halfPointScore(latestGrowth.focus_score, 10));
        if (latestPlay) setEntertainmentScore(halfPointScore(latestPlay.enjoyment_score, 5));
        rememberedScoresUserRef.current = uid;
      }
      if (newlySettledDailyNet.length > 0 && !disposed) {
        const totalDelta = newlySettledDailyNet.reduce((sum, ev) => sum + Number(ev.delta_minutes || 0), 0);
        const latestDate = String(newlySettledDailyNet[newlySettledDailyNet.length - 1]?.metadata?.business_date || "昨日");
        const countSuffix = newlySettledDailyNet.length > 1 ? `（共结算 ${newlySettledDailyNet.length} 天）` : `（${latestDate}）`;
        if (totalDelta > 0) {
          showToast(`⚖️ 每日净挣 0.5 倍赠时${countSuffix}：额外入账 +${formatMinutes(totalDelta)} 分钟`);
        } else if (totalDelta < 0) {
          showToast(`⚠️ 每日净耗 0.5 倍追扣${countSuffix}：额外扣除 -${formatMinutes(Math.abs(totalDelta))} 分钟`, "error");
        }
      }
      if (!timerError) {
        if (timerVersion === timerMutationVersionRef.current && timerMutationsRef.current === 0) {
          const timer = (td as ActiveTimer | null) ?? null;
          setActiveTimer(timer);
          loadedTimerSignature = timerSignature(timer);
          if (timer?.kind === "activity" && timer.score != null) setFocusScore(Number(timer.score));
          if (timer?.kind === "entertainment" && timer.score != null) setEntertainmentScore(Number(timer.score));
        }
        setTimerSchemaReady(true);
        setInitialSyncDone(true);
      }
      else if (timerError.code === "42P01" || timerError.message.toLowerCase().includes("active_timers")) {
        setTimerSchemaReady(false);
        setInitialSyncDone(true);
      }
      if (cd) {
        const loadedCategories = (cd as UserCategory[]).map(category => ({ ...category, kind: category.kind || "growth" as const }));
        if (categoryKindError) {
          setNeutralSchemaReady(false);
          setCategories(loadedCategories);
        } else {
          setNeutralSchemaReady(true);
          let nextCategories: UserCategory[] = loadedCategories;
          const seedRows: Array<{ name: string; color: string; user_id: string; kind: CategoryKind }> = [];
          if (!nextCategories.some(category => category.kind === "neutral")) {
            seedRows.push(...DEFAULT_NEUTRAL_CATEGORIES.map(category => ({ ...category, user_id: uid, kind: "neutral" as const })));
          }
          if (!nextCategories.some(category => category.kind === "entertainment")) {
            seedRows.push(...DEFAULT_ENTERTAINMENT_CATEGORIES.map(category => ({ ...category, user_id: uid, kind: "entertainment" as const })));
          }
          if (seedRows.length > 0) {
            const { data: seeded, error: seedError } = await recClient.from("categories").insert(seedRows).select("*");
            if (!seedError && seeded) nextCategories = [...nextCategories, ...(seeded as UserCategory[])];
          }
          setCategories(nextCategories);
        }
      }
      if (!goalError) {
        const loadedRewards = (goalData || []) as GoalReward[];
        setGoalRewards(loadedRewards); writeLocal(gk, loadedRewards);
        const goalTargetsReady = !interestSettingsError && !interestHistoryError;
        setGoalSchemaReady(goalTargetsReady);
        if (goalTargetsReady) await claimGoalRewards();
      } else if (["42P01", "PGRST205"].includes(goalError.code) || goalError.message.toLowerCase().includes("goal_rewards")) {
        setGoalSchemaReady(false);
      }
      if (!settingsError) {
        setSettingsSchemaReady(true);
        if (settingsData) {
          const settings = settingsData as UserSettings;
          const minimum = Number(settings.reward_rate_min ?? DEFAULT_REWARD_RATE_MIN);
          const maximum = Number(settings.reward_rate_max ?? DEFAULT_REWARD_RATE_MAX);
          setRewardRateMin(minimum); setRewardRateMax(maximum);
          setRewardRateMinInput(String(minimum)); setRewardRateMaxInput(String(maximum));
          setTheme(settings.theme); setSoundEnabled(settings.sound_enabled);
          writeLocal(soundStorageKey, settings.sound_enabled);
        } else {
          const initialSettings: Record<string, string | number | boolean> = {
            user_id: uid,
            entertainment_minutes_per_point: (DEFAULT_REWARD_RATE_MIN + DEFAULT_REWARD_RATE_MAX) / 2,
            reward_rate_min: DEFAULT_REWARD_RATE_MIN,
            reward_rate_max: DEFAULT_REWARD_RATE_MAX,
            theme: "dark", sound_enabled: true,
          };
          if (!adjustmentError) initialSettings.entertainment_adjustment_percent = DEFAULT_ENTERTAINMENT_ADJUSTMENT_PERCENT;
          if (!growthEstimateError) initialSettings.estimated_growth_points_per_hour = DEFAULT_ESTIMATED_GROWTH_POINTS_PER_HOUR;
          if (!interestSettingsError) initialSettings.time_interest_annual_rate = DEFAULT_TIME_INTEREST_ANNUAL_RATE;
          await recClient.from("user_settings").insert(initialSettings);
        }
      } else {
        setSettingsSchemaReady(false);
      }
      if (!adjustmentError) {
        const adjustment = Number(adjustmentData?.entertainment_adjustment_percent ?? DEFAULT_ENTERTAINMENT_ADJUSTMENT_PERCENT);
        setEntertainmentAdjustmentPercent(adjustment);
        setEntertainmentAdjustmentInput(String(adjustment));
        setEntertainmentRatingSchemaReady(true);
      } else {
        setEntertainmentRatingSchemaReady(false);
      }
      if (!growthEstimateError) {
        const pointsPerHour = Number(growthEstimateData?.estimated_growth_points_per_hour ?? DEFAULT_ESTIMATED_GROWTH_POINTS_PER_HOUR);
        setEstimatedGrowthPointsPerHour(pointsPerHour);
        setEstimatedGrowthPointsPerHourInput(String(pointsPerHour));
        writeLocal(growthPointsPerHourStorageKey, pointsPerHour);
        setGrowthEstimateSchemaReady(true);
      } else {
        setGrowthEstimateSchemaReady(false);
      }
      if (!interestSettingsError && !interestHistoryError) {
        const annualRate = Number(interestSettingsData?.time_interest_annual_rate ?? DEFAULT_TIME_INTEREST_ANNUAL_RATE);
        const loadedRates = validTimeInterestRates(interestHistoryData || []);
        setTimeInterestAnnualRate(annualRate);
        setTimeInterestAnnualRateInput(String(annualRate));
        if (loadedRates.length > 0) {
          setTimeInterestRates(loadedRates);
          writeLocal(timeInterestRateStoragePrefix + uid, loadedRates);
        }
        setTimeInterestSchemaReady(true);
      } else {
        setTimeInterestSchemaReady(false);
      }
      const missingGameTable = [ledgerError, triggerError].some(
        err => err && (["42P01", "PGRST205"].includes(err.code) || err.message.toLowerCase().includes("game_") || err.message.toLowerCase().includes("idle_auto_triggers")),
      );
      if (missingGameTable) {
        setGameSchemaReady(false);
      } else {
        setGameSchemaReady(true);
        if (ledgerData) setGameLedgerEvents(ledgerData as GameLedgerEvent[]);
        if (triggerData) {
          setIdleAutoTriggers(triggerData as IdleAutoTrigger[]);
          writeLocal(idleTriggerStoragePrefix + uid, triggerData);
        }
      }
     } finally {
       loading = false;
       if (reloadRequested && !disposed) { reloadRequested = false; void load(); }
     }
    };
    refreshTimerDataRef.current = load;
    load();

    const channel = recClient.channel(`pleasure-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "activity_records", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "entertainment_spends", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "active_timers", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "categories", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "user_settings", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "time_interest_rate_history", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "goal_rewards", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "game_ledger_events", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "idle_auto_triggers", filter: `user_id=eq.${userId}` }, load)
      .subscribe();
    const refreshVisible = () => { if (document.visibilityState === "visible") void load(); };
    const refreshTimer = async () => {
      if (disposed || document.visibilityState !== "visible" || timerMutationsRef.current > 0) return;
      const { data, error } = await recClient.rpc("sync_active_timer");
      if (!error && data && timerSignature((data as TimerSyncResult).timer) !== loadedTimerSignature) void load();
    };
    const refreshInterval = window.setInterval(() => void refreshTimer(), 30_000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      disposed = true;
      refreshTimerDataRef.current = null;
      window.clearInterval(refreshInterval);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
      recClient.removeChannel(channel);
    };
  }, [claimGoalRewards, userId]);

  useEffect(() => {
    if (!activeTimer || timerAction || !isTimerRolloverDue(activeTimer.started_at, timerNow)) return;
    if (timerNow - lastRolloverRefreshRef.current < 15_000) return;
    lastRolloverRefreshRef.current = timerNow;
    void refreshTimerDataRef.current?.();
  }, [activeTimer, timerAction, timerNow]);

  // ---------- persist to localStorage ----------
  useEffect(() => { writeLocal(recordStoragePrefix + (userId || "local"), records); }, [records, userId]);
  useEffect(() => { writeLocal(spendStoragePrefix + (userId || "local"), spends); }, [spends, userId]);
  useEffect(() => { writeLocal(goalRewardStoragePrefix + (userId || "local"), goalRewards); }, [goalRewards, userId]);

  // ---------- service worker ----------
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") navigator.serviceWorker.register("/sw.js").catch(() => undefined);
      else navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach(r => r.unregister()))?.then(() => caches?.keys?.().then(ks => ks.forEach(k => caches.delete(k))));
    }
  }, []);

  // ---------- calculations ----------
  const totals = useMemo(() => {
    const activityEarned = records
      .filter(record => record.record_kind !== "neutral")
      .reduce((sum, record) => sum + Number(record.earned_minutes), 0);
    const rewardEarned = goalRewards.reduce((s, i) => s + Number(i.earned_minutes), 0);
    const gameBonusEarned = gameLedgerEvents
      .filter(ev => Number(ev.delta_minutes) > 0)
      .reduce((s, ev) => s + Number(ev.delta_minutes), 0);
    const gameCostSpent = gameLedgerEvents
      .filter(ev => Number(ev.delta_minutes) < 0)
      .reduce((s, ev) => s + Math.abs(Number(ev.delta_minutes)), 0);
    const spent = spends.reduce((s, i) => s + i.minutes, 0) + gameCostSpent;
    const today = records.filter(i => i.record_kind !== "neutral" && isSameBusinessDay(i.created_at, timerNow));
    const earned = activityEarned + rewardEarned + gameBonusEarned;
    const ledgerEvents = [
      ...records
        .filter(record => record.record_kind !== "neutral")
        .map(record => ({ at: record.created_at, kind: "activity" as const, minutes: Number(record.earned_minutes) })),
      ...goalRewards.map(reward => ({ at: reward.awarded_at, kind: "reward" as const, minutes: Number(reward.earned_minutes) })),
      ...spends.map(spend => ({ at: spend.created_at, kind: "spend" as const, minutes: Number(spend.minutes) })),
      ...gameLedgerEvents.map(ev => ({
        at: ev.created_at,
        kind: Number(ev.delta_minutes) >= 0 ? ("reward" as const) : ("spend" as const),
        minutes: Math.abs(Number(ev.delta_minutes)),
      })),
    ];
    const quotaBalances = calculateQuotaBalances(ledgerEvents, timeInterestRates, new Date(timerNow));
    const startOfTodayBalances = calculateQuotaBalances(ledgerEvents, timeInterestRates, startOfBusinessDay(timerNow));
    return {
      activityEarned,
      rewardEarned,
      earned,
      spent,
      balance: quotaBalances.totalMinutes,
      principalBalance: quotaBalances.principalMinutes,
      interestEarned: quotaBalances.interestEarnedMinutes,
      interestEarnedToday: Math.max(0, quotaBalances.interestEarnedMinutes - startOfTodayBalances.interestEarnedMinutes),
      todayPoints: today.reduce((s, i) => s + i.points, 0),
    };
  }, [gameLedgerEvents, goalRewards, records, spends, timeInterestRates, timerNow]);
  const currentTimeInterestAnnualRate = useMemo(
    () => getCurrentTimeInterestAnnualRate(timeInterestRates, timeInterestAnnualRate, new Date(timerNow)),
    [timeInterestAnnualRate, timeInterestRates, timerNow],
  );

  const liveElapsedSeconds = activeTimer ? elapsedSeconds(activeTimer.started_at, timerNow) : 0;
  const latestCompletedAtMs = useMemo(() => {
    let latest = 0;
    for (const record of records) {
      const ts = Date.parse(record.created_at);
      if (Number.isFinite(ts) && ts > latest) latest = ts;
    }
    for (const spend of spends) {
      const ts = Date.parse(spend.created_at);
      if (Number.isFinite(ts) && ts > latest) latest = ts;
    }
    return latest > 0 ? latest : null;
  }, [records, spends]);
  const idleSupervision = useMemo(
    () => evaluateIdleSupervision({
      enabled: idleSupervisionEnabled && initialSyncDone && timerSchemaReady,
      hasActiveTimer: activeTimer !== null,
      idleSince,
      thresholdSeconds: idleThresholdSeconds,
      now: timerNow,
    }),
    [activeTimer, idleSince, idleSupervisionEnabled, idleThresholdSeconds, initialSyncDone, timerNow, timerSchemaReady],
  );
  const isAutoStartedPlay = useMemo(() => {
    if (activeTimer?.kind !== "entertainment" || !autoStartedPlaySessionId) return false;
    return activeTimer.session_id === autoStartedPlaySessionId || activeTimer.id === autoStartedPlaySessionId;
  }, [activeTimer, autoStartedPlaySessionId]);

  useEffect(() => {
    if (!initialSyncDone || !timerSchemaReady) return;
    const scope = userId || "local";
    const idleKey = idleSinceStoragePrefix + scope;
    const autoSessionKey = autoPlaySessionStoragePrefix + scope;

    if (activeTimer !== null) {
      lastAutoStartAttemptRef.current = 0;
      setIdleSince(null);
      if (typeof window !== "undefined") window.localStorage.removeItem(idleKey);
      previousActiveTimerRef.current = activeTimer;
      return;
    }

    const prevTimer = previousActiveTimerRef.current;
    if (prevTimer !== null) {
      const now = Date.now();
      setIdleSince(now);
      writeLocal(idleKey, now);
      if (
        autoStartedPlaySessionId
        && (prevTimer.session_id === autoStartedPlaySessionId || prevTimer.id === autoStartedPlaySessionId)
      ) {
        setAutoStartedPlaySessionId(null);
        if (typeof window !== "undefined") window.localStorage.removeItem(autoSessionKey);
      }
      previousActiveTimerRef.current = null;
      return;
    }

    if (idleSince === null) {
      const storedRaw = readLocal<unknown>(idleKey, null);
      const storedIdleSince = typeof storedRaw === "number" && Number.isFinite(storedRaw) ? storedRaw : null;
      const resolved = resolveIdleSince({
        hasActiveTimer: false,
        storedIdleSince,
        latestCompletedAtMs,
        now: Date.now(),
      });
      setIdleSince(resolved);
      if (resolved !== null) writeLocal(idleKey, resolved);
    }
    previousActiveTimerRef.current = null;
  }, [activeTimer, autoStartedPlaySessionId, idleSince, initialSyncDone, latestCompletedAtMs, timerSchemaReady, userId]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (activeTimer) {
      const label = activeTimer.kind === "entertainment"
        ? isAutoStartedPlay ? "自动游玩" : "游玩"
        : activeTimer.category || (activeTimer.kind === "neutral" ? "中性" : "成长");
      document.title = `[${label} ${formatElapsed(liveElapsedSeconds)}] 人生游戏系统`;
      return;
    }
    if (idleSupervision.status === "counting") {
      document.title = `[待机 ${formatCountdownSeconds(idleSupervision.remainingSeconds)}] 人生游戏系统`;
      return;
    }
    document.title = "人生游戏系统";
  }, [activeTimer, idleSupervision.remainingSeconds, idleSupervision.status, isAutoStartedPlay, liveElapsedSeconds]);
  const flowBoostedRange = useMemo(
    () => calculateFlowBoostedRange(
      rewardRateMin,
      rewardRateMax,
      activeTimer?.kind === "activity" ? liveElapsedSeconds : 0,
      false,
    ),
    [activeTimer?.kind, liveElapsedSeconds, rewardRateMax, rewardRateMin],
  );
  const timerPreview = useMemo(() => {
    const result = calculateActivityRewardRange(
      liveElapsedSeconds,
      focusScore,
      flowBoostedRange.effectiveMinimum,
      flowBoostedRange.effectiveMaximum,
    );
    return {
      decimal: result.decimalHours,
      points: result.points,
      earnedMinimum: result.minimumEarnedMinutes,
      earnedMaximum: result.maximumEarnedMinutes,
    };
  }, [flowBoostedRange.effectiveMaximum, flowBoostedRange.effectiveMinimum, focusScore, liveElapsedSeconds]);

  const entertainmentTimerPreview = useMemo(() => {
    const charge = calculateEntertainmentCharge(liveElapsedSeconds / 60, entertainmentScore, entertainmentAdjustmentPercent);
    const joyPoints = (liveElapsedSeconds / 3600) * entertainmentScore * 2;
    return {
      ...charge,
      joyPoints: Number(joyPoints.toFixed(1)),
      dps: Number(entertainmentScore.toFixed(1)),
    };
  }, [entertainmentAdjustmentPercent, entertainmentScore, liveElapsedSeconds]);
  const manualEntertainmentPreview = useMemo(() => {
    const actualMins = Number(spendMinutes) || 0;
    const charge = calculateEntertainmentCharge(actualMins, entertainmentScore, entertainmentAdjustmentPercent);
    const joyPoints = (actualMins / 60) * entertainmentScore * 2;
    return {
      ...charge,
      joyPoints: Number(joyPoints.toFixed(1)),
      dps: Number((entertainmentScore * 2).toFixed(1)),
    };
  }, [entertainmentAdjustmentPercent, entertainmentScore, spendMinutes]);
  const liveQualityCritChance = calculateQualityCritChance(focusScore);
  const liveActivityPoints = activeTimer?.kind === "activity" ? timerPreview.points : 0;
  const displayTodayPoints = totals.todayPoints + liveActivityPoints;

  const goalProgress = useMemo(() => {
    const growthRecords = records.filter(record => record.record_kind !== "neutral");
    const todaySettledHours = growthRecords
      .filter(record => isSameBusinessDay(record.created_at, timerNow))
      .reduce((sum, record) => sum + Math.max(0, Number(record.decimal_hours) || 0), 0);
    const liveActivityHours = activeTimer?.kind === "activity" ? liveElapsedSeconds / 3600 : 0;

    return GOAL_DEFINITIONS.map(goal => {
      const latestReward = goalRewards.find(reward => reward.reward_type === goal.type);
      const dailyClaimed = goal.type === "daily"
        && Boolean(latestReward)
        && isSameBusinessDay(latestReward!.awarded_at, timerNow);
      const roundSummary = goal.type === "daily"
        ? null
        : summarizeGoalRoundPoints(growthRecords, goal.days, latestReward?.awarded_at, new Date(timerNow));
      const settledPoints = goal.type === "daily"
        ? totals.todayPoints
        : roundSummary!.points;
      const settledHours = goal.type === "daily"
        ? todaySettledHours
        : roundSummary!.hours;
      const currentPoints = settledPoints + liveActivityPoints;
      const currentHours = settledHours + liveActivityHours;
      const roundGrowthDps = currentHours > 0 ? Number((currentPoints / currentHours / 2).toFixed(1)) : 0;
      const densityBonus = resolveGoalEffectiveBonusRate(goal, roundGrowthDps);
      const recordedDays = goal.type === "daily"
        ? 1
        : roundSummary!.activeDays + (liveActivityPoints > 0 && !roundSummary!.includesToday ? 1 : 0);
      const requiredDailyPlan = calculateGoalRequiredDailyPoints(
        goal.targetPoints,
        currentPoints,
        goal.days,
        recordedDays,
      );
      const previewBonus = calculateGoalBonusRange(goal.targetPoints, densityBonus.effectiveRate, rewardRateMin, rewardRateMax);
      return {
        ...goal,
        currentPoints,
        roundGrowthDps,
        densityTier: densityBonus.tier,
        densityBonusRate: densityBonus.densityBonusRate,
        effectiveBonusRate: densityBonus.effectiveRate,
        recordedDays,
        currentDailyAverage: recordedDays > 0 ? currentPoints / recordedDays : 0,
        remainingDays: requiredDailyPlan.remainingDays,
        remainingPoints: requiredDailyPlan.remainingPoints,
        requiredDailyPoints: requiredDailyPlan.requiredDailyPoints,
        latestReward,
        dailyClaimed,
        bonusPoints: previewBonus.bonusPoints,
        minimumEarnedMinutes: previewBonus.minimumEarnedMinutes,
        maximumEarnedMinutes: previewBonus.maximumEarnedMinutes,
      };
    });
  }, [activeTimer?.kind, goalRewards, liveActivityPoints, liveElapsedSeconds, records, rewardRateMax, rewardRateMin, timerNow, totals.todayPoints]);
  const todayQuotaFlow = useMemo(() => {
    const activityEarned = records
      .filter(record => record.record_kind !== "neutral" && isSameBusinessDay(record.created_at, timerNow))
      .reduce((sum, record) => sum + Number(record.earned_minutes), 0);
    const goalRewardEarned = goalRewards
      .filter(reward => isSameBusinessDay(reward.awarded_at, timerNow))
      .reduce((sum, reward) => sum + Number(reward.earned_minutes), 0);
    // Exclude daily_net_bonus / daily_net_penalty (which settle yesterday at 00:00) so yesterday's
    // leveraged settlement never feeds back into today's reserve/consumption base.
    const todayNonSettlementLedger = gameLedgerEvents.filter(
      ev =>
        ev.event_type !== "daily_net_bonus"
        && ev.event_type !== "daily_net_penalty"
        && isSameBusinessDay(ev.created_at, timerNow),
    );
    const dailyBonusEarned = todayNonSettlementLedger
      .filter(ev => (ev.event_type === "checklist_reward" || ev.event_type === "zero_idle_reward") && Number(ev.delta_minutes) > 0)
      .reduce((sum, ev) => sum + Number(ev.delta_minutes), 0);
    const gameRewardEarned = todayNonSettlementLedger
      .filter(ev => Number(ev.delta_minutes) > 0)
      .reduce((sum, ev) => sum + Number(ev.delta_minutes), 0);
    const gameCostDeducted = todayNonSettlementLedger
      .filter(ev => Number(ev.delta_minutes) < 0)
      .reduce((sum, ev) => sum + Math.abs(Number(ev.delta_minutes)), 0);
    const rewardEarned = goalRewardEarned + gameRewardEarned;
    const spendsDeducted = spends
      .filter(spend => isSameBusinessDay(spend.created_at, timerNow))
      .reduce((sum, spend) => sum + Number(spend.minutes), 0);
    const deducted = spendsDeducted + gameCostDeducted;
    // Exact daily leveraged settlement base: growth earned + task/zero-idle bonuses - entertainment spent
    // (excludes periodic blind boxes and prior-day settlement events).
    const battleReserved = activityEarned + dailyBonusEarned;
    const battleNet = battleReserved - spendsDeducted;
    return {
      activityEarned,
      dailyBonusEarned,
      rewardEarned,
      deducted,
      spendsDeducted,
      net: activityEarned - deducted,
      totalReserved: battleReserved,
      totalNet: battleNet,
    };
  }, [gameLedgerEvents, goalRewards, records, spends, timerNow]);

  const todayDateKey = formatBusinessDate(timerNow, "date-key");
  // If the page stays open past Shanghai midnight (00:00), automatically trigger settlement for the day that just ended.
  useEffect(() => {
    if (!initialSyncDone || !userId || !supabase) return;
    const key = `${userId}:${todayDateKey}`;
    if (settledDailyNetCheckKeyRef.current === key) return;
    void refreshTimerDataRef.current?.();
  }, [initialSyncDone, todayDateKey, userId]);
  const idleTriggersToday = useMemo(
    () => idleAutoTriggers.filter(item => item.business_date === todayDateKey).length,
    [idleAutoTriggers, todayDateKey],
  );
  const characterProgress = useMemo(() => calculateCharacterProgress(records), [records]);
  const skillTree = useMemo(() => calculateSkillTree(records, categories), [categories, records]);
  const dailyStreak = useMemo(
    () => calculateDailyStreak(records, [], DAILY_TARGET, new Date(timerNow)),
    [records, timerNow],
  );
  const todayLifeDps = useMemo(() => {
    const todayRecords = records.filter(r => r.record_kind !== "neutral" && isSameBusinessDay(r.created_at, timerNow));
    const todaySpends = spends.filter(s => isSameBusinessDay(s.created_at, timerNow));
    const liveRecs = activeTimer?.kind === "activity" && liveElapsedSeconds > 0
      ? [
          ...todayRecords,
          {
            id: "live-act",
            profile_id: userId || "",
            category: activeTimer.category || "成长",
            hours: 0,
            minutes: 0,
            decimal_hours: liveElapsedSeconds / 3600,
            focus_score: focusScore,
            points: timerPreview.points,
            earned_minutes: 0,
            record_kind: "growth" as const,
            created_at: activeTimer.started_at,
          },
        ]
      : todayRecords;
    const liveSpends = activeTimer?.kind === "entertainment" && liveElapsedSeconds > 0
      ? [
          ...todaySpends,
          {
            id: "live-play",
            profile_id: userId || "",
            category: activeTimer.category || null,
            minutes: entertainmentTimerPreview.chargedMinutes,
            actual_minutes: entertainmentTimerPreview.actualMinutes,
            enjoyment_score: entertainmentScore,
            joy_points: (liveElapsedSeconds / 3600) * entertainmentScore * 2,
            created_at: activeTimer.started_at,
          },
        ]
      : todaySpends;
    return calculateLifeDpsSummary(liveRecs, liveSpends);
  }, [activeTimer, entertainmentScore, entertainmentTimerPreview.actualMinutes, entertainmentTimerPreview.chargedMinutes, focusScore, liveElapsedSeconds, records, spends, timerNow, timerPreview.points, userId]);
  const yesterdayDateKey = useMemo(
    () => formatBusinessDate(addBusinessDays(startOfBusinessDay(timerNow), -1), "date-key"),
    [timerNow],
  );
  const yesterdayLifeDps = useMemo(() => {
    return calculateLifeDpsSummary(
      records.filter(r => r.record_kind !== "neutral" && formatBusinessDate(r.created_at, "date-key") === yesterdayDateKey),
      spends.filter(s => formatBusinessDate(s.created_at, "date-key") === yesterdayDateKey),
    );
  }, [records, spends, yesterdayDateKey]);
  const monthlySeason = useMemo(
    () => calculateMonthlySeasonSummary(records, spends, timerNow),
    [records, spends, timerNow],
  );
  const pastMonthlySeasons = useMemo(
    () => buildPastMonthlySeasons(records, spends, timerNow, 6),
    [records, spends, timerNow],
  );
  const dailyLifeDpsMap = useMemo(
    () => buildDailyLifeDpsMap(records, spends),
    [records, spends],
  );
  const goldenBalanceDates = useMemo(() => {
    const set = new Set<string>();
    for (const [dateKey, summary] of dailyLifeDpsMap.entries()) {
      if (summary.synergyActive) set.add(dateKey);
    }
    return set;
  }, [dailyLifeDpsMap]);
  const rewardRateMid = useMemo(
    () => Math.max(1, (rewardRateMin + rewardRateMax) / 2),
    [rewardRateMax, rewardRateMin],
  );
  const todayRankProgress = useMemo(
    () => calculateDpsRankProgress(todayLifeDps.lifeDps),
    [todayLifeDps.lifeDps],
  );
  const energyPoolPoints = useMemo(
    () => Number((totals.balance / rewardRateMid).toFixed(1)),
    [rewardRateMid, totals.balance],
  );
  const playPower = useMemo(
    () => calculatePlayPowerComparison(totals.balance, entertainmentAdjustmentPercent),
    [entertainmentAdjustmentPercent, totals.balance],
  );
  const dpsRankings = useMemo(
    () => buildActivityDpsRankings(records, spends, categories),
    [categories, records, spends],
  );
  const personalRecords = useMemo(
    () => calculateMonthlyPersonalRecords(records, spends, timerNow),
    [records, spends, timerNow],
  );
  const claimedGameEventKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const ev of gameLedgerEvents) {
      if (ev.event_key) keys.add(ev.event_key);
    }
    return keys;
  }, [gameLedgerEvents]);
  const yesterdayReport = useMemo(
    () => buildYesterdayReport({
      records,
      spends,
      goalRewards,
      gameLedgerEvents,
      timeInterestRates,
      idleTriggers: idleAutoTriggers,
      rewardRateMin,
      rewardRateMax,
      now: new Date(timerNow),
    }),
    [gameLedgerEvents, goalRewards, idleAutoTriggers, records, rewardRateMax, rewardRateMin, spends, timeInterestRates, timerNow],
  );
  const pendingGameRewardsCount = useMemo(() => {
    const zeroIdleReady = yesterdayReport.zeroIdleEligible && !claimedGameEventKeys.has(yesterdayReport.zeroIdleEventKey);
    return zeroIdleReady ? 1 : 0;
  }, [claimedGameEventKeys, yesterdayReport.zeroIdleEligible, yesterdayReport.zeroIdleEventKey]);

  useEffect(() => {
    if (!initialSyncDone || !yesterdayReport.hasAnyActivity) return;
    const scope = userId || "local";
    const seenKey = yesterdayReportSeenStoragePrefix + scope;
    const seenDate = readLocal<string>(seenKey, "");
    if (seenDate !== todayDateKey) {
      writeLocal(seenKey, todayDateKey);
      setYesterdayReportModalOpen(true);
    }
  }, [initialSyncDone, todayDateKey, userId, yesterdayReport.hasAnyActivity]);

  const quotaSupportDays = useMemo(() => {
    const { start, end } = completedAnalyticsRange("week", new Date(timerNow));
    const rollingSpentMinutes = spends
      .filter(spend => {
        const spentAt = parseISO(spend.created_at);
        return spentAt.getTime() >= start.getTime() && spentAt.getTime() <= end.getTime();
      })
      .reduce((sum, spend) => sum + Number(spend.minutes), 0);
    return calculateQuotaSupportDays(
      totals.balance,
      rollingSpentMinutes,
      ROLLING_WEEK_DAYS,
    );
  }, [spends, timerNow, totals.balance]);

  const monthlyInterestPreviewMinutes = useMemo(() => {
    const annualRate = Number(timeInterestAnnualRateInput);
    if (!Number.isFinite(annualRate) || annualRate < 0 || annualRate > MAX_TIME_INTEREST_ANNUAL_RATE || totals.balance <= 0) return 0;
    return totals.balance * (Math.pow(1 + annualRate / 100, 1 / 12) - 1);
  }, [timeInterestAnnualRateInput, totals.balance]);

  const dashboardAverages = useMemo(() => {
    const { start, end, days: dayCount } = completedAnalyticsRange(period, new Date(timerNow));
    const inPeriod = (value: string) => {
      const date = parseISO(value);
      return date.getTime() >= start.getTime() && date.getTime() <= end.getTime();
    };
    const periodRecords = records.filter(record => record.record_kind !== "neutral" && inPeriod(record.created_at));
    const periodSpends = spends.filter(spend => inPeriod(spend.created_at));
    const points = periodRecords.reduce((sum, record) => sum + Number(record.points), 0);
    const earnedMinutes = periodRecords.reduce((sum, record) => sum + Number(record.earned_minutes), 0);
    const deductedMinutes = periodSpends.reduce((sum, spend) => sum + Number(spend.minutes), 0);
    if (dayCount <= 0) return { points: 0, growthMinutes: 0, playedMinutes: 0, netMinutes: 0 };
    return {
      points: points / dayCount,
      growthMinutes: earnedMinutes / dayCount,
      playedMinutes: deductedMinutes / dayCount,
      netMinutes: (earnedMinutes - deductedMinutes) / dayCount,
    };
  }, [period, records, spends, timerNow]);

  const dailyNetHistory = useMemo(
    () => buildDailyNetHistory({
      records,
      spends,
      gameLedgerEvents,
      days: 30,
      now: new Date(timerNow),
    }),
    [gameLedgerEvents, records, spends, timerNow],
  );

  const circadianHeatmap = useMemo(
    () => buildCircadianHeatmap({ records, spends, days: 30, now: new Date(timerNow) }),
    [records, spends, timerNow],
  );

  const aiCoachBrief = useMemo(
    () => buildAiCoachBrief({
      records,
      spends,
      checklistItems,
      categories,
      gameLedgerEvents,
      heatmap: circadianHeatmap,
      days: 14,
      now: new Date(timerNow),
    }),
    [categories, checklistItems, circadianHeatmap, gameLedgerEvents, records, spends, timerNow],
  );

  const monthlyBackupReminder = useMemo(
    () => evaluateMonthlyBackupReminder({
      lastBackupAt,
      dismissedMonthKey: dismissedBackupMonth,
      hasAnyRecords: records.length > 0 || spends.length > 0,
      now: new Date(timerNow),
    }),
    [dismissedBackupMonth, lastBackupAt, records.length, spends.length, timerNow],
  );

  const openJoyChecklistItems = useMemo(
    () => checklistItems.filter(item => item.category === "joy" && !item.completed_at && !item.deleted_at),
    [checklistItems],
  );

  const highScoreJoyCategories = useMemo(
    () => dpsRankings.joyLeaderboard.filter(row => row.avgDps >= 6.5).slice(0, 4),
    [dpsRankings.joyLeaderboard],
  );

  const reviewDayKey = formatBusinessDate(timerNow, "date-key");
  const periodReview = useMemo(
    () => buildPeriodReview(records, spends, goalRewards, period, new Date(timerNow), DAILY_TARGET, timeInterestRates, gameLedgerEvents),
    [gameLedgerEvents, goalRewards, period, records, reviewDayKey, spends, timeInterestRates],
  );

  const trendData = useMemo(() => {
    const now = new Date(timerNow);
    const { start, end, days: completedDays } = completedAnalyticsRange(period, now);
    const currentYear = businessDateParts(now).year;
    const days = period === "week" ? ROLLING_WEEK_DAYS : period === "month" ? ROLLING_MONTH_DAYS : completedDays > 0 ? businessDateParts(end).month : 0;
    return Array.from({ length: days }).map((_, i) => {
      const date = period === "year" ? businessMonthStart(currentYear, i) : addBusinessDays(start, i);
      const matchesDate = (value: string) => {
        const timestamp = parseISO(value).getTime();
        if (timestamp < start.getTime() || timestamp > end.getTime()) return false;
        return period === "year"
          ? businessDateParts(value).month === i + 1
          : isSameBusinessDay(value, date);
      };
      const periodRecords = records.filter(record => record.record_kind !== "neutral" && matchesDate(record.created_at));
      const periodSpends = spends.filter(spend => matchesDate(spend.created_at));
      const pts = periodRecords.reduce((sum, record) => sum + Number(record.points), 0);
      const deductedMins = periodSpends.reduce((s, spend) => s + Number(spend.minutes), 0);
      const earnedMins = periodRecords.reduce((sum, record) => sum + Number(record.earned_minutes), 0);
      const netMins = earnedMins - deductedMins;
      const growthHours = Number((earnedMins / 60).toFixed(2));
      const playedHours = Number((deductedMins / 60).toFixed(2));
      return {
        label: chartLabel(date, period),
        积分: Number(pts.toFixed(1)),
        成长: growthHours,
        游玩: playedHours,
        结余: Number((netMins / 60).toFixed(2)),
      };
    });
  }, [period, records, spends, timerNow]);

  const trendAxisScale = useMemo(() => {
    if (period === "year") return null;

    const pointMaximum = Math.max(100, ...trendData.map(item => item.积分));
    const pointDomainMaximum = Math.ceil(pointMaximum / DAILY_POINT_TICK_STEP) * DAILY_POINT_TICK_STEP;
    const hourValues = trendData.flatMap(item => [item.成长, item.游玩]);
    let hourDomainMaximum = Math.ceil(Math.max(HOUR_TICK_STEP, ...hourValues) / HOUR_TICK_STEP) * HOUR_TICK_STEP;
    if (hourDomainMaximum === 0) hourDomainMaximum = HOUR_TICK_STEP;

    return {
      pointDomain: [0, pointDomainMaximum] as [number, number],
      pointTicks: createSteppedTicks(0, pointDomainMaximum, DAILY_POINT_TICK_STEP),
      hourDomain: [0, hourDomainMaximum] as [number, number],
      hourTicks: createSteppedTicks(0, hourDomainMaximum, HOUR_TICK_STEP),
    };
  }, [period, trendData]);

  const trendNetScale = useMemo(() => {
    const maximum = Math.max(1, ...trendData.map(item => Math.abs(item.结余)));
    const roughStep = Math.max(0.5, maximum / 3);
    const magnitude = 10 ** Math.floor(Math.log10(roughStep));
    const normalizedStep = roughStep / magnitude;
    const factor = normalizedStep <= 1 ? 1 : normalizedStep <= 2 ? 2 : normalizedStep <= 5 ? 5 : 10;
    const step = factor * magnitude;
    const boundary = Math.ceil(maximum / step + 0.35) * step;
    return {
      domain: [-boundary, boundary] as [number, number],
      ticks: createSteppedTicks(-boundary, boundary, step),
    };
  }, [trendData]);

  const categoryData = useMemo(() => {
    const { start, end } = completedAnalyticsRange(period, new Date(timerNow));
    const periodRecords = records.filter(record => {
      const timestamp = parseISO(record.created_at).getTime();
      return timestamp >= start.getTime() && timestamp <= end.getTime();
    });
    const categoryNames = Array.from(new Set([
      ...categories.filter(category => category.kind !== "entertainment").map(category => category.name),
      ...periodRecords.map(record => record.category),
    ]));
    return categoryNames.map(name => ({
      name,
      value: Number(periodRecords.filter(record => record.category === name).reduce((sum, record) => sum + record.decimal_hours, 0).toFixed(2)),
      color: categories.find(category => category.name === name)?.color || fallbackCategoryColor(name),
    }));
  }, [records, categories, period, timerNow]);

  // ---------- unified history ----------
  const history = useMemo<HistoryItem[]>(() => {
    const acts: HistoryItem[] = records.map(r => ({
      id: r.id, kind: r.record_kind === "neutral" ? "neutral" as const : "activity" as const, created_at: r.created_at,
      category: r.category, hours: r.hours, minutes: r.minutes,
      focus_score: r.focus_score, points: r.points, earned_minutes: r.earned_minutes,
      duration_seconds: r.duration_seconds,
      note: r.note ?? null,
      reward_rate: r.entertainment_minutes_per_point
        ?? (Number(r.points) > 0 ? Number(r.earned_minutes) / Number(r.points) : null),
    }));
    const sps: HistoryItem[] = spends.map(s => ({
      id: s.id + "-spend", kind: "spend" as const, created_at: s.created_at,
      category: s.category || undefined,
      amount: s.minutes, actual_minutes: actualSpendMinutes(s), duration_seconds: s.duration_seconds,
      enjoyment_score: s.enjoyment_score, joy_points: spendJoyPoints(s), adjustment_percent: s.adjustment_percent,
      note: s.note ?? null,
    }));
    const rewards: HistoryItem[] = goalRewards.map(reward => ({
      id: reward.id + "-reward", kind: "reward" as const, created_at: reward.awarded_at,
      amount: Number(reward.earned_minutes), reward_type: reward.reward_type, bonus_points: Number(reward.bonus_points),
      reward_rate: Number(reward.entertainment_minutes_per_point),
    }));
    return [...acts, ...sps, ...rewards].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [goalRewards, records, spends]);

  const completedTimelineSpans = useMemo(() => {
    const categoryColors = new Map(categories.map(category => [category.name, category.color]));
    return history.flatMap(item => {
      if (item.kind === "reward") return [];
      const span = createTimelineSpan({
        id: item.id,
        kind: item.kind,
        label: item.kind === "activity" ? item.category || "成长" : item.kind === "neutral" ? item.category || "中性" : item.category || "游玩",
        color: item.kind === "activity" || item.kind === "neutral"
          ? categoryColors.get(item.category || "") || fallbackCategoryColor(item.category || "成长")
          : (item.category ? categoryColors.get(item.category) || (item.category === "闲置自动" ? "#FF7664" : fallbackCategoryColor(item.category)) : "#FF7464"),
        rating: item.kind === "activity" ? item.focus_score : item.kind === "spend" ? item.enjoyment_score : null,
        endedAt: item.created_at,
        durationSeconds: historyDurationSeconds(item),
      });
      return span ? [span] : [];
    });
  }, [categories, history]);

  const timelineSpans = useMemo(() => {
    if (!activeTimer) return completedTimelineSpans;
    const categoryColor = categories.find(category => category.name === activeTimer.category)?.color;
    const liveSpan = createTimelineSpan({
      id: `active-${activeTimer.id}`,
      kind: activeTimer.kind === "neutral" ? "neutral" : activeTimer.kind === "activity" ? "activity" : "spend",
      label: activeTimer.kind === "neutral" ? activeTimer.category || "中性" : activeTimer.kind === "activity" ? activeTimer.category || "成长" : activeTimer.category || "游玩",
      color: activeTimer.kind === "neutral" || activeTimer.kind === "activity"
        ? categoryColor || fallbackCategoryColor(activeTimer.category || "成长")
        : (activeTimer.category ? categoryColor || (activeTimer.category === "闲置自动" ? "#FF7664" : fallbackCategoryColor(activeTimer.category)) : "#FF7464"),
      rating: activeTimer.kind === "activity" ? focusScore : activeTimer.kind === "entertainment" ? entertainmentScore : null,
      endedAt: timerNow,
      durationSeconds: Math.max(1, elapsedSeconds(activeTimer.started_at, timerNow)),
      isLive: true,
    });
    return liveSpan ? [...completedTimelineSpans, liveSpan] : completedTimelineSpans;
  }, [activeTimer, categories, completedTimelineSpans, entertainmentScore, focusScore, timerNow]);

  const timelineItemById = useMemo(() => new Map(history.map(item => [item.id, item])), [history]);
  const timelineToday = startOfBusinessDay(timerNow);
  const timelineYesterday = addBusinessDays(timelineToday, -1);
  const todayRewards = useMemo(
    () => history.filter(item => item.kind === "reward" && isSameBusinessDay(item.created_at, timelineToday)),
    [history, timelineToday.getTime()],
  );
  const yesterdayRewards = useMemo(
    () => history.filter(item => item.kind === "reward" && isSameBusinessDay(item.created_at, timelineYesterday)),
    [history, timelineYesterday.getTime()],
  );
  const olderHistory = useMemo(
    () => history.filter(item => parseISO(item.created_at).getTime() < timelineYesterday.getTime()),
    [history, timelineYesterday.getTime()],
  );
  const historicalDateMin = useMemo(() => {
    const historicalTimes = [
      ...completedTimelineSpans
        .filter(span => span.startMs < timelineYesterday.getTime())
        .map(span => span.startMs),
      ...olderHistory
        .filter(item => item.kind === "reward")
        .map(item => parseISO(item.created_at).getTime()),
    ];
    if (historicalTimes.length === 0) return "";
    return formatBusinessDate(Math.min(...historicalTimes), "date-key");
  }, [completedTimelineSpans, olderHistory, timelineYesterday.getTime()]);
  const historicalDateMax = formatBusinessDate(addBusinessDays(timelineToday, -2), "date-key");
  const latestHistoricalDate = olderHistory.length > 0
    ? formatBusinessDate(olderHistory[0].created_at, "date-key")
    : "";

  useEffect(() => {
    if (!latestHistoricalDate) {
      setSelectedHistoricalDate("");
      return;
    }
    setSelectedHistoricalDate(current => (
      !current || current < historicalDateMin || current > historicalDateMax
        ? latestHistoricalDate
        : current
    ));
  }, [historicalDateMax, historicalDateMin, latestHistoricalDate]);

  const selectedHistoricalDay = useMemo(
    () => selectedHistoricalDate ? parseBusinessDateKey(selectedHistoricalDate) : null,
    [selectedHistoricalDate],
  );
  const selectedHistoricalRewards = useMemo(
    () => selectedHistoricalDay
      ? history.filter(item => item.kind === "reward" && isSameBusinessDay(item.created_at, selectedHistoricalDay))
      : [],
    [history, selectedHistoricalDay?.getTime()],
  );

  // ---------- actions ----------
  async function loadExistingTimer() {
    if (!supabase || !userId) return;
    const { data } = await supabase.from("active_timers").select("*").eq("user_id", userId).eq("is_running", true).maybeSingle();
    setActiveTimer((data as ActiveTimer | null) ?? null);
  }

  async function startTimer(
    kind: TimerKind,
    category: string | null = null,
    withCue = true,
    options?: { startedAt?: string; autoTriggered?: boolean; overrideScore?: number },
  ) {
    if (timerAction || saving) return;
    const autoTriggered = Boolean(options?.autoTriggered);
    if (activeTimer) {
      if (!autoTriggered) {
        showToast(activeTimer.kind === "entertainment" ? `${activeTimer.category || "游玩"}正在计时` : `${activeTimer.category}正在计时`, "error");
      }
      return;
    }
    if (!supabase || !userId) {
      if (!autoTriggered) showToast("云端连接不可用，无法开始计时", "error");
      return;
    }
    if (!timerSchemaReady) {
      if (!autoTriggered) showToast("请先完成计时功能的数据库升级", "error");
      return;
    }
    if ((kind === "activity" || kind === "neutral") && !category) { showToast("请先选择项目", "error"); return; }
    if (kind === "neutral" && !neutralSchemaReady) { showToast("请先完成中性时间数据库升级", "error"); return; }
    if (kind === "entertainment" && !autoTriggered && totals.balance <= 0) { showToast("当前没有可用游玩时间", "error"); return; }

    const nowIso = new Date().toISOString();
    const startedAtIso = options?.startedAt || nowIso;
    const resolvedScore = options?.overrideScore !== undefined
      ? options.overrideScore
      : kind === "activity" ? focusScore : kind === "entertainment" ? entertainmentScore : 0;
    const item: ActiveTimer = {
      id: crypto.randomUUID(), user_id: userId, kind,
      category: kind === "activity" || kind === "neutral" ? category : (category?.trim() || null),
      started_at: startedAtIso, is_running: true, created_at: nowIso,
      score: resolvedScore,
    };
    item.session_id = item.id;
    if (withCue) playCue(kind, soundEnabled);
    setTimerAction("starting");
    timerMutationsRef.current += 1;
    timerMutationVersionRef.current += 1;
    const scope = userId || "local";
    const autoSessionKey = autoPlaySessionStoragePrefix + scope;
    try {
      await supabase.from("active_timers").delete().eq("user_id", userId).eq("is_running", false);
      const { data, error } = await supabase.from("active_timers").insert(item).select("*").single();
      if (error) {
        if (error.code === "23505") {
          await loadExistingTimer();
          if (!autoTriggered) showToast("另一台设备已有计时任务", "error");
        } else {
          if (error.code === "42P01" || error.message.toLowerCase().includes("active_timers")) setTimerSchemaReady(false);
          if (kind === "neutral" && error.code === "23514") setNeutralSchemaReady(false);
          showToast(`开始失败：${error.message}`, "error");
        }
        return;
      }
      const inserted = data as ActiveTimer;
      setActiveTimer(inserted);
      if (inserted.kind === "entertainment" && inserted.score != null) {
        setEntertainmentScore(Number(inserted.score));
      }
      setTimerNow(Date.now());
      if (autoTriggered && kind === "entertainment") {
        const sessionKey = inserted.session_id || inserted.id;
        setAutoStartedPlaySessionId(sessionKey);
        writeLocal(autoSessionKey, sessionKey);
        const businessDate = formatBusinessDate(startedAtIso, "date-key");
        const triggerEntry: IdleAutoTrigger = {
          id: crypto.randomUUID(),
          user_id: userId,
          business_date: businessDate,
          triggered_at: startedAtIso,
        };
        setIdleAutoTriggers(current => {
          const next = [triggerEntry, ...current].slice(0, 200);
          writeLocal(idleTriggerStoragePrefix + scope, next);
          return next;
        });
        if (gameSchemaReady && supabase) {
          void supabase.from("idle_auto_triggers").insert({
            id: triggerEntry.id,
            user_id: userId,
            business_date: businessDate,
            triggered_at: startedAtIso,
          });
        }
        showToast(`超过 ${formatIdleThresholdLabel(idleThresholdSeconds)} 未计时，已自动启动「闲置自动」(2分垃圾税惩罚)`, "error");
      } else {
        setAutoStartedPlaySessionId(null);
        if (typeof window !== "undefined") window.localStorage.removeItem(autoSessionKey);
        showToast(kind === "entertainment" ? `${inserted.category || "游玩"}已开始` : `${category}开始计时`);
      }
      return true;
    } catch {
      if (!autoTriggered) showToast("网络连接失败，计时尚未开始", "error");
    } finally {
      timerMutationsRef.current -= 1;
      timerMutationVersionRef.current += 1;
      setTimerAction(null);
    }
  }

  async function insertOrLoadActivity(item: ActivityRecord) {
    if (!supabase || !userId) return { record: item, error: null as { code?: string; message: string } | null };
    const { record_kind: _recordKind, ...legacyItem } = item;
    const values = neutralSchemaReady ? item : legacyItem;
    const inserted = await supabase.from("activity_records").insert({ ...values, user_id: userId }).select("*").single();
    if (!inserted.error) return { record: inserted.data as ActivityRecord, error: null };
    if (inserted.error.code !== "23505") return { record: null, error: inserted.error };

    const existing = await supabase.from("activity_records").select("*").eq("id", item.id).eq("user_id", userId).single();
    return existing.error
      ? { record: null, error: existing.error }
      : { record: existing.data as ActivityRecord, error: null };
  }

  async function insertOrLoadSpend(item: EntertainmentSpend) {
    if (!supabase || !userId) return { spend: item, error: null as { code?: string; message: string } | null };
    const inserted = await supabase.from("entertainment_spends").insert({ ...item, user_id: userId }).select("*").single();
    if (!inserted.error) return { spend: inserted.data as EntertainmentSpend, error: null };
    if (inserted.error.code !== "23505") return { spend: null, error: inserted.error };

    const existing = await supabase.from("entertainment_spends").select("*").eq("id", item.id).eq("user_id", userId).single();
    return existing.error
      ? { spend: null, error: existing.error }
      : { spend: existing.data as EntertainmentSpend, error: null };
  }

  function presentSettlement(
    activity: ActivityRecord,
    claimedRewards: GoalReward[],
    brokenRecords: BrokenPersonalRecord[] = [],
  ) {
    if (revealTimeoutRef.current !== null) window.clearTimeout(revealTimeoutRef.current);
    const rarity = classifyRewardRarity(
      Number(activity.entertainment_minutes_per_point || 0),
      rewardRateMin,
      rewardRateMax,
      Boolean(activity.is_crit),
    );
    setSettlementReveal({
      activity,
      goalRewards: claimedRewards,
      rangeMinimum: rewardRateMin,
      rangeMaximum: rewardRateMax,
      revealed: false,
      brokenRecords,
    });
    if (brokenRecords.length > 0) {
      setPendingRecordCelebration({
        title: `${activity.category} · 打破个人纪录！`,
        subtitle: `本次成长以 ${Number(activity.focus_score).toFixed(1)} 分效率刷新了你的生命密度上限`,
        records: brokenRecords,
      });
    } else {
      setPendingRecordCelebration(null);
    }
    revealTimeoutRef.current = window.setTimeout(() => {
      setSettlementReveal(current => current ? { ...current, revealed: true } : null);
      playCue("activity", soundEnabled, rarity.code);
      revealTimeoutRef.current = null;
    }, 1200);
  }

  function closeSettlementReveal() {
    setSettlementReveal(null);
    if (pendingRecordCelebration) {
      setNewRecordCelebration(pendingRecordCelebration);
      setPendingRecordCelebration(null);
      playCue("activity", soundEnabled, "UR");
    }
  }

  function applyTimerResult(result: TimerSyncResult) {
    setActiveTimer(result.timer);
    setTimerNow(Date.now());
    if (result.record) {
      setRecords(current => [result.record!, ...current.filter(row => row.id !== result.record!.id)]);
    }
    if (result.spend) setSpends(current => [result.spend!, ...current.filter(row => row.id !== result.spend!.id)]);
    if (result.goal_rewards?.length) setGoalRewards(current => {
      const incoming = new Set(result.goal_rewards!.map(row => row.id));
      return [...result.goal_rewards!, ...current.filter(row => !incoming.has(row.id))];
    });
  }

  function updateTimerScore(kind: "activity" | "entertainment", score: number) {
    if (kind === "activity") setFocusScore(score);
    else setEntertainmentScore(score);
    if (!supabase || !activeTimer || activeTimer.kind !== kind || timerAction) return;
    const client = supabase;
    const sessionId = activeTimer.session_id || activeTimer.id;
    timerMutationsRef.current += 1;
    timerMutationVersionRef.current += 1;
    // Keep slider writes ordered so an older response cannot replace a newer score.
    timerScoreQueueRef.current = timerScoreQueueRef.current.then(async () => {
      try {
        const { error } = await client.rpc("sync_active_timer", { p_session_id: sessionId, p_score: score });
        if (error) throw error;
      } catch {
        showToast("评分同步失败，自动结算暂用上次已保存的评分，请联网后重试", "error");
      } finally {
        timerMutationsRef.current -= 1;
        timerMutationVersionRef.current += 1;
        if (timerMutationsRef.current === 0) void refreshTimerDataRef.current?.();
      }
    });
  }

  async function finishTimer(kind: TimerKind) {
    if (!activeTimer || activeTimer.kind !== kind || timerAction || !supabase || !userId) return;
    const sessionId = activeTimer.session_id || activeTimer.id;
    const score = kind === "activity" ? focusScore : kind === "entertainment" ? entertainmentScore : 0;
    setTimerAction("finishing");
    timerMutationsRef.current += 1;
    timerMutationVersionRef.current += 1;
    try {
      await timerScoreQueueRef.current;
      const { data, error } = await supabase.rpc("sync_active_timer", {
        p_session_id: sessionId, p_score: score, p_finish: true,
      });
      if (error) throw error;
      const result = data as TimerSyncResult;
      const cleanNote = timerNote.trim().slice(0, 200);
      if (cleanNote && (kind === "activity" || kind === "entertainment")) {
        const targetId = kind === "activity" ? result.record?.id : result.spend?.id;
        if (targetId) {
          const { error: noteError } = await supabase.rpc("set_record_note", {
            p_kind: kind === "activity" ? "activity" : "spend",
            p_record_id: targetId,
            p_note: cleanNote,
          });
          if (!noteError) {
            if (kind === "activity" && result.record) result.record = { ...result.record, note: cleanNote };
            if (kind === "entertainment" && result.spend) result.spend = { ...result.spend, note: cleanNote };
          }
        }
      }
      setTimerNote("");
      const nextRecordsForCheck = result.record
        ? [result.record, ...records.filter(row => row.id !== result.record!.id)]
        : records;
      const nextSpendsForCheck = result.spend
        ? [result.spend, ...spends.filter(row => row.id !== result.spend!.id)]
        : spends;
      const brokenRecords = detectNewPersonalRecords(
        personalRecords,
        calculateMonthlyPersonalRecords(nextRecordsForCheck, nextSpendsForCheck, timerNow),
      );
      applyTimerResult(result);
      if (kind === "activity" && result.record) {
        presentSettlement(result.record, result.goal_rewards || [], brokenRecords);
      } else if (kind === "entertainment" && result.spend) {
        playCue("entertainment", soundEnabled);
        const earnedJoy = spendJoyPoints(result.spend);
        const actualHrs = Math.max(1e-6, Number(result.spend.actual_minutes || result.spend.minutes) / 60);
        const sessionDps = earnedJoy / actualHrs / 2;
        if (brokenRecords.length > 0) {
          setNewRecordCelebration({
            title: `${result.spend.category || "高质量游玩"} · 打破个人纪录！`,
            subtitle: `本场游玩狂赚 +${formatMinutes(earnedJoy)} 娱乐分（密度 ${sessionDps.toFixed(1)} /10）`,
            records: brokenRecords,
          });
          playCue("activity", soundEnabled, "UR");
        }
        showToast(
          `${brokenRecords.length > 0 ? "🏆 新纪录！" : ""}+${formatMinutes(earnedJoy)} 娱乐分（${sessionDps.toFixed(1)} /10）· 抵消 ${formatMinutes(Number(result.spend.minutes))} 分钟`,
        );
      } else if (result.record) {
        showToast(`${result.record.category} ${formatTimelineDuration(Number(result.record.duration_seconds))}，余额不变`);
      }
    } catch (error) {
      showToast(`结算未确认，请重试；不会重复记账：${error instanceof Error ? error.message : (error as { message?: string })?.message || "网络连接失败"}`, "error");
    } finally {
      timerMutationsRef.current -= 1;
      timerMutationVersionRef.current += 1;
      setTimerAction(null);
      void refreshTimerDataRef.current?.();
    }
  }

  async function finishActivityTimer() { await finishTimer("activity"); }
  async function finishNeutralTimer() { await finishTimer("neutral"); }
  async function finishEntertainmentTimer() { await finishTimer("entertainment"); }

  async function claimGameLedgerReward(
    eventType: "zero_idle_reward" | "checklist_reward",
    eventKey: string,
    title: string,
    minutes: number,
    metadata: Record<string, unknown> = {},
  ) {
    if (!supabase || !userId || !gameSchemaReady || gameBusyKey) return false;
    setGameBusyKey(eventKey);
    try {
      const { data, error } = await supabase.rpc("claim_game_reward", {
        p_event_type: eventType,
        p_event_key: eventKey,
        p_title: title,
        p_minutes: minutes,
        p_metadata: metadata,
      });
      if (error) throw error;
      const payload = data as { event: GameLedgerEvent; already_claimed: boolean };
      setGameLedgerEvents(current => [payload.event, ...current.filter(e => e.id !== payload.event.id)]);
      if (payload.already_claimed) {
        showToast("该项奖励已经领取过了");
      } else {
        playCue("activity", soundEnabled, "SSR");
        showToast(`${title} · 额度 +${formatMinutes(minutes)} 分钟`);
      }
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : (error as { message?: string })?.message || "领奖失败", "error");
      return false;
    } finally {
      setGameBusyKey(null);
    }
  }

  async function handleClaimZeroIdle(report: YesterdayReport) {
    await claimGameLedgerReward(
      "zero_idle_reward",
      report.zeroIdleEventKey,
      `全天掌控者（${report.yesterdayLabel}）`,
      ZERO_IDLE_REWARD_MINUTES,
      { date_key: report.yesterdayDateKey },
    );
  }

  async function handleChecklistItemCompleted(item: ChecklistItem) {
    const baseReward = Math.max(0, Number(item.reward_minutes || 0));
    if (baseReward <= 0) return;
    const eff = calculateChecklistEffectiveReward(baseReward, item.deadline_at);
    const rewardMins = eff.effectiveReward;
    if (rewardMins <= 0) return;
    const evKey = checklistRewardEventKey(item.id);
    if (claimedGameEventKeys.has(evKey)) return;
    if (!gameSchemaReady) {
      showToast(`🎁 完成「${item.title}」（升级数据库后将自动入账 +${formatMinutes(rewardMins)} 分钟娱乐时间）`);
      return;
    }
    const overdueTag = eff.overdueDays > 0 ? `（超期${eff.overdueDays}天·${Math.round(eff.multiplier * 100)}%）` : "";
    await claimGameLedgerReward(
      "checklist_reward",
      evKey,
      `完成任务：${item.title}${overdueTag}`,
      rewardMins,
      {
        checklist_item_id: item.id,
        category: item.category,
        base_reward_minutes: baseReward,
        overdue_days: eff.overdueDays,
        multiplier: eff.multiplier,
      },
    );
  }

  function handleIdleSupervisionToggle(nextEnabled: boolean) {
    const scope = userId || "local";
    setIdleSupervisionEnabled(nextEnabled);
    writeLocal(idleSupervisionEnabledStoragePrefix + scope, nextEnabled);
    if (nextEnabled && !activeTimer) {
      const now = Date.now();
      setIdleSince(now);
      writeLocal(idleSinceStoragePrefix + scope, now);
      setTimerNow(now);
      showToast(`已开启闲置督促（${formatIdleThresholdLabel(idleThresholdSeconds)}未计时自动游玩）`);
    } else if (!nextEnabled) {
      showToast("已暂停闲置自动游玩督促");
    }
  }

  function saveIdleThresholdMinutes() {
    const minutes = Number(idleThresholdMinutesInput);
    if (!Number.isFinite(minutes) || minutes < MIN_IDLE_AUTO_PLAY_SECONDS / 60 || minutes > MAX_IDLE_AUTO_PLAY_SECONDS / 60) {
      showToast("闲置触发时长需在 0.5 到 60 分钟之间", "error");
      return;
    }
    const nextSeconds = normalizeIdleThresholdSeconds(minutes * 60);
    const displayMinutes = Number((nextSeconds / 60).toFixed(1));
    const scope = userId || "local";
    setIdleThresholdSeconds(nextSeconds);
    setIdleThresholdMinutesInput(String(displayMinutes));
    writeLocal(idleThresholdSecondsStoragePrefix + scope, nextSeconds);
    if (idleSupervisionEnabled && !activeTimer) {
      const now = Date.now();
      setIdleSince(now);
      writeLocal(idleSinceStoragePrefix + scope, now);
      setTimerNow(now);
    }
    showToast(`闲置自动游玩触发时长已设为 ${formatIdleThresholdLabel(nextSeconds)}`);
  }

  useEffect(() => {
    if (
      !initialSyncDone
      || !timerSchemaReady
      || !supabase
      || !userId
      || timerAction
      || saving
      || autoStartInFlightRef.current
      || idleSupervision.status !== "due"
      || idleSupervision.autoStartAtMs === null
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastAutoStartAttemptRef.current < 15_000) return;
    lastAutoStartAttemptRef.current = now;
    autoStartInFlightRef.current = true;
    const autoStartAtIso = new Date(idleSupervision.autoStartAtMs).toISOString();
    void startTimer("entertainment", "闲置自动", true, {
      startedAt: autoStartAtIso,
      autoTriggered: true,
      overrideScore: 2,
    }).finally(() => {
      autoStartInFlightRef.current = false;
    });
  }, [idleSupervision.autoStartAtMs, idleSupervision.status, initialSyncDone, saving, timerAction, timerSchemaReady, userId]);

  async function persistSettings(
    nextMinimum: number,
    nextMaximum: number,
    nextTheme: ThemeMode,
    nextSoundEnabled: boolean,
    nextEntertainmentAdjustmentPercent: number,
    nextEstimatedGrowthPointsPerHour = estimatedGrowthPointsPerHour,
    nextTimeInterestAnnualRate = timeInterestAnnualRate,
  ) {
    if (!supabase || !userId || !settingsSchemaReady) {
      if (!settingsSchemaReady) showToast("请先完成个人设置的数据库升级", "error");
      return false;
    }
    setSavingSettings(true);
    const settingsPayload: Record<string, string | number | boolean> = {
      user_id: userId,
      entertainment_minutes_per_point: Number(((nextMinimum + nextMaximum) / 2).toFixed(2)),
      reward_rate_min: nextMinimum,
      reward_rate_max: nextMaximum,
      theme: nextTheme,
      sound_enabled: nextSoundEnabled,
      updated_at: new Date().toISOString(),
    };
    if (entertainmentRatingSchemaReady) settingsPayload.entertainment_adjustment_percent = nextEntertainmentAdjustmentPercent;
    if (growthEstimateSchemaReady) settingsPayload.estimated_growth_points_per_hour = nextEstimatedGrowthPointsPerHour;
    if (timeInterestSchemaReady) settingsPayload.time_interest_annual_rate = nextTimeInterestAnnualRate;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8_000);
    try {
      let { error } = await supabase.from("user_settings").upsert(settingsPayload).abortSignal(controller.signal);
      const missingTimeInterestColumn = error && (
        ["42703", "PGRST204"].includes(error.code)
        || error.message.toLowerCase().includes("time_interest_annual_rate")
      );
      if (missingTimeInterestColumn) {
        setTimeInterestSchemaReady(false);
        delete settingsPayload.time_interest_annual_rate;
        ({ error } = await supabase.from("user_settings").upsert(settingsPayload).abortSignal(controller.signal));
      }
      if (error) { showToast(`设置保存失败：${error.message}`, "error"); return false; }
      return true;
    } catch {
      showToast("设置保存失败：网络连接异常", "error");
      return false;
    } finally {
      window.clearTimeout(timeout);
      setSavingSettings(false);
    }
  }

  function handleSoundToggle() {
    const next = !soundEnabled;
    if (next) playCue("activity", true);
    setSoundEnabled(next);
    writeLocal(soundStorageKey, next);
    void persistSettings(rewardRateMin, rewardRateMax, theme, next, entertainmentAdjustmentPercent);
  }

  function handleThemeToggle() {
    const next: ThemeMode = theme === "dark" ? "light" : "dark";
    setTheme(next);
    void persistSettings(rewardRateMin, rewardRateMax, next, soundEnabled, entertainmentAdjustmentPercent);
  }

  async function saveRewardRange() {
    const nextMinimum = Number(rewardRateMinInput);
    const nextMaximum = Number(rewardRateMaxInput);
    if (![nextMinimum, nextMaximum].every(value => Number.isFinite(value) && value >= 0.1 && value <= 60)) {
      showToast("兑换范围需在0.1到60之间", "error");
      return;
    }
    if (nextMinimum > nextMaximum) {
      showToast("最低值不能高于最高值", "error");
      return;
    }
    const roundedMinimum = Number(nextMinimum.toFixed(1));
    const roundedMaximum = Number(nextMaximum.toFixed(1));
    const saved = await persistSettings(roundedMinimum, roundedMaximum, theme, soundEnabled, entertainmentAdjustmentPercent);
    if (!saved) return;
    setRewardRateMin(roundedMinimum); setRewardRateMax(roundedMaximum);
    setRewardRateMinInput(String(roundedMinimum)); setRewardRateMaxInput(String(roundedMaximum));
    showToast(`随机范围已改为 ${roundedMinimum}～${roundedMaximum}`);
  }

  async function saveEntertainmentAdjustment() {
    if (!entertainmentRatingSchemaReady) { showToast("请先完成游玩体验数据库升级", "error"); return; }
    const nextAdjustment = Number(entertainmentAdjustmentInput);
    if (!Number.isFinite(nextAdjustment) || nextAdjustment < 0 || nextAdjustment > 100) {
      showToast("游玩奖惩比例需在0%到100%之间", "error");
      return;
    }
    const roundedAdjustment = Number(nextAdjustment.toFixed(1));
    const saved = await persistSettings(rewardRateMin, rewardRateMax, theme, soundEnabled, roundedAdjustment);
    if (!saved) return;
    setEntertainmentAdjustmentPercent(roundedAdjustment);
    setEntertainmentAdjustmentInput(String(roundedAdjustment));
    showToast(`游玩奖惩上限已改为 ${formatMinutes(roundedAdjustment)}%`);
  }

  function updateGrowthPointsPerHourInput(value: string) {
    setEstimatedGrowthPointsPerHourInput(value);
    const numericValue = Number(value);
    if (Number.isFinite(numericValue) && numericValue >= 0.1 && numericValue <= 100) {
      setEstimatedGrowthPointsPerHour(numericValue);
    }
  }

  async function saveGrowthPointsPerHour() {
    const nextPointsPerHour = Number(estimatedGrowthPointsPerHourInput);
    if (!Number.isFinite(nextPointsPerHour) || nextPointsPerHour < 0.1 || nextPointsPerHour > 100) {
      showToast("每小时平均积分需在0.1到100之间", "error");
      return;
    }
    const roundedPointsPerHour = Number(nextPointsPerHour.toFixed(1));
    setEstimatedGrowthPointsPerHour(roundedPointsPerHour);
    setEstimatedGrowthPointsPerHourInput(String(roundedPointsPerHour));
    writeLocal(growthPointsPerHourStorageKey, roundedPointsPerHour);
    if (!growthEstimateSchemaReady || !supabase || !userId) {
      showToast(`已在本设备改为每小时 ${formatMinutes(roundedPointsPerHour)} 积分`);
      return;
    }
    const saved = await persistSettings(
      rewardRateMin,
      rewardRateMax,
      theme,
      soundEnabled,
      entertainmentAdjustmentPercent,
      roundedPointsPerHour,
    );
    if (!saved) return;
    showToast(`每小时平均积分已改为 ${formatMinutes(roundedPointsPerHour)}`);
  }

  async function saveTimeInterestAnnualRate() {
    const nextRate = Number(timeInterestAnnualRateInput);
    if (!Number.isFinite(nextRate) || nextRate < 0 || nextRate > MAX_TIME_INTEREST_ANNUAL_RATE) {
      showToast(`时间年利率需在0%到${MAX_TIME_INTEREST_ANNUAL_RATE}%之间`, "error");
      return;
    }
    const roundedRate = Number(nextRate.toFixed(1));
    if (roundedRate === timeInterestAnnualRate) {
      setTimeInterestAnnualRateInput(String(roundedRate));
      showToast(`时间年利率保持 ${formatMinutes(roundedRate)}%`);
      return;
    }

    const effectiveAt = new Date().toISOString();
    const nextPeriod = createLocalTimeInterestRate(roundedRate, effectiveAt);
    setTimeInterestRates(current => [...current, nextPeriod]);
    setTimeInterestAnnualRate(roundedRate);
    setTimeInterestAnnualRateInput(String(roundedRate));

    if (timeInterestSchemaReady && supabase && userId) {
      const saved = await persistSettings(
        rewardRateMin,
        rewardRateMax,
        theme,
        soundEnabled,
        entertainmentAdjustmentPercent,
        estimatedGrowthPointsPerHour,
        roundedRate,
      );
      if (!saved) {
        showToast(`云端同步失败，${formatMinutes(roundedRate)}% 已保存在本设备`, "error");
        return;
      }
    }
    showToast(timeInterestSchemaReady ? `时间年利率已改为 ${formatMinutes(roundedRate)}%` : `已在本设备改为年利率 ${formatMinutes(roundedRate)}%`);
  }

  async function addSpend() {
    if (saving) return;
    if (!entertainmentRatingSchemaReady) { showToast("请先完成游玩体验数据库升级", "error"); return; }
    unlockAudio(soundEnabled);
    const rawActualMinutes = Math.floor(Number(spendMinutes));
    if (!Number.isFinite(rawActualMinutes) || rawActualMinutes <= 0) { showToast("请输入正确的分钟数", "error"); return; }
    const actualMinutes = clampNumber(rawActualMinutes, 1, 1440);
    const charge = calculateEntertainmentCharge(actualMinutes, entertainmentScore, entertainmentAdjustmentPercent);
    const amount = Number(charge.chargedMinutes.toFixed(4));
    const joyPoints = Number(((actualMinutes / 60) * entertainmentScore * 2).toFixed(4));
    if (amount > totals.balance) { showToast(`折算后需扣 ${formatMinutes(amount)} 分钟，当前只有 ${formatMinutes(totals.balance)} 分钟可用`, "error"); return; }
    const item: EntertainmentSpend = {
      id: crypto.randomUUID(), user_id: userId || undefined, profile_id: userId || "",
      category: selectedSpendCategory || null,
      minutes: amount, actual_minutes: actualMinutes, enjoyment_score: entertainmentScore,
      joy_points: joyPoints,
      adjustment_percent: Number(charge.adjustmentPercent.toFixed(2)), created_at: new Date().toISOString(),
    };
    setSaving("spend");
    try {
      if (supabase && userId) {
        const { error } = await supabase.from("entertainment_spends").insert({ ...item, user_id: userId });
        if (error) { showToast(`保存失败：${error.message}`, "error"); return; }
      }
      const nextSpends = [item, ...spends.filter(spend => spend.id !== item.id)];
      const brokenRecords = detectNewPersonalRecords(
        personalRecords,
        calculateMonthlyPersonalRecords(records, nextSpends, timerNow),
      );
      setSpends(nextSpends);
      playCue("entertainment", soundEnabled);
      setSpendMinutes("");
      if (brokenRecords.length > 0) {
        const sessionDps = joyPoints / (actualMinutes / 60) / 2;
        setNewRecordCelebration({
          title: `${item.category || "高质量游玩"} · 打破个人纪录！`,
          subtitle: `本次记录获得 +${formatMinutes(joyPoints)} 娱乐分（密度 ${sessionDps.toFixed(1)} /10）`,
          records: brokenRecords,
        });
        playCue("activity", soundEnabled, "UR");
      }
      showToast(`${brokenRecords.length > 0 ? "🏆 新纪录！" : ""}+${formatMinutes(joyPoints)} 娱乐分 · 抵消 ${formatMinutes(amount)} 分钟`);
    } catch {
      showToast("网络连接失败，本次游玩尚未保存", "error");
    } finally {
      setSaving(null);
    }
  }

  function settingsSnapshot(): UserSettings | null {
    if (!userId) return null;
    return {
      user_id: userId,
      entertainment_minutes_per_point: (rewardRateMin + rewardRateMax) / 2,
      reward_rate_min: rewardRateMin,
      reward_rate_max: rewardRateMax,
      entertainment_adjustment_percent: entertainmentAdjustmentPercent,
      estimated_growth_points_per_hour: estimatedGrowthPointsPerHour,
      time_interest_annual_rate: timeInterestAnnualRate,
      theme,
      sound_enabled: soundEnabled,
      updated_at: new Date().toISOString(),
    };
  }

  async function exportDataBackup() {
    if (backupBusy) return;
    setBackupBusy("export");
    setBackupError("");
    try {
      let backupCategories = categories;
      if (supabase && userId) {
        const { data, error } = await supabase.from("categories").select("*").eq("user_id", userId).order("created_at");
        if (error) throw new Error(`读取项目失败：${error.message}`);
        if (data) backupCategories = data as UserCategory[];
      }
      const backup = createPleasureBackup({
        activityRecords: records,
        entertainmentSpends: spends,
        categories: backupCategories,
        goalRewards,
        timeInterestRates,
        checklistItems: supabase && userId ? await fetchChecklistItems(supabase, userId) : [],
        settings: settingsSnapshot(),
      });
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `人生游戏系统备份-${formatBusinessDate(new Date(), "file-timestamp")}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      const backedUpAt = new Date().toISOString();
      setLastBackupAt(backedUpAt);
      writeLocal(lastBackupAtStorageKey, backedUpAt);
      showToast(`已导出 ${backupRecordCount(backup)} 条记录，本月备份已完成`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "导出失败";
      setBackupError(message);
      showToast(message, "error");
    } finally {
      setBackupBusy(null);
    }
  }

  async function selectBackupFile(file: File | null) {
    setBackupPreview(null);
    setBackupError("");
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      setBackupError("备份文件超过 20MB，请确认文件是否正确");
      return;
    }
    try {
      setBackupPreview(parsePleasureBackup(await file.text()));
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : "无法读取这个备份文件");
    }
  }

  async function restoreDataBackup() {
    if (!backupPreview || backupBusy) return;
    if (!supabase || !userId) { setBackupError("云端未连接，暂时无法恢复"); return; }
    if (activeTimer) { setBackupError("请先结束当前计时，再恢复备份"); return; }
    if (!neutralSchemaReady && backupPreview.data.activityRecords.some(record => record.record_kind === "neutral")) {
      setBackupError("备份包含中性记录，请先完成中性时间数据库升级");
      return;
    }
    if (!timeInterestSchemaReady && (backupPreview.data.timeInterestRates?.length || 0) > 0) {
      setBackupError("备份包含时间利率记录，请先完成时间利率数据库升级");
      return;
    }

    setBackupBusy("restore");
    setBackupError("");
    try {
      const restoredChecklist = checklistRestoreRows(backupPreview.data.checklistItems || [], userId);
      for (let index = 0; index < restoredChecklist.length; index += 200) {
        const { error } = await supabase.from("life_checklist_items").upsert(restoredChecklist.slice(index, index + 200), { onConflict: "id", ignoreDuplicates: true });
        if (error) throw new Error(`生活清单恢复失败：${error.message}`);
      }
      if (restoredChecklist.length) window.dispatchEvent(new Event("checklist-restored"));
      const restoredRewards = backupPreview.data.goalRewards.map(({ user_id: _oldUserId, ...reward }) => reward);
      if (restoredRewards.length > 0) {
        const { error } = await supabase.rpc("restore_goal_rewards", { p_rewards: restoredRewards });
        if (error) {
          const missingFunction = ["42883", "PGRST202"].includes(error.code) || error.message.includes("restore_goal_rewards");
          throw new Error(missingFunction ? "请先执行备份恢复数据库升级脚本" : `目标奖励恢复失败：${error.message}`);
        }
      }

      const restoredInterestRates = (backupPreview.data.timeInterestRates || []).map(period => ({
        ...period,
        user_id: userId,
      }));
      if (restoredInterestRates.length > 0) {
        const { error } = await supabase.from("time_interest_rate_history").upsert(restoredInterestRates, { onConflict: "id", ignoreDuplicates: true });
        if (error) throw new Error(`时间利率恢复失败：${error.message}`);
      }

      const restoredRecords = backupPreview.data.activityRecords.map(record => ({ ...record, user_id: userId, profile_id: userId }));
      for (let index = 0; index < restoredRecords.length; index += 200) {
        const { error } = await supabase.from("activity_records").upsert(restoredRecords.slice(index, index + 200), { onConflict: "id", ignoreDuplicates: true });
        if (error) throw new Error(`成长记录恢复失败：${error.message}`);
      }

      const restoredSpends = backupPreview.data.entertainmentSpends.map(spend => ({ ...spend, user_id: userId, profile_id: userId }));
      for (let index = 0; index < restoredSpends.length; index += 200) {
        const { error } = await supabase.from("entertainment_spends").upsert(restoredSpends.slice(index, index + 200), { onConflict: "id", ignoreDuplicates: true });
        if (error) throw new Error(`游玩记录恢复失败：${error.message}`);
      }

      const { data: existingCategoryData, error: categoryReadError } = await supabase.from("categories").select("name").eq("user_id", userId);
      if (categoryReadError) throw new Error(`项目读取失败：${categoryReadError.message}`);
      const existingNames = new Set((existingCategoryData || []).map(item => String(item.name)));
      const restoredCategories = backupPreview.data.categories
        .filter(category => !existingNames.has(category.name))
        .map(category => ({ ...category, user_id: userId }));
      if (restoredCategories.length > 0) {
        const { error } = await supabase.from("categories").insert(restoredCategories);
        if (error) throw new Error(`项目恢复失败：${error.message}`);
      }

      const restoredSettings = backupPreview.data.settings;
      if (restoredSettings) {
        const restoredGrowthPointsPerHour = Number(restoredSettings.estimated_growth_points_per_hour ?? DEFAULT_ESTIMATED_GROWTH_POINTS_PER_HOUR);
        const restoredTimeInterestAnnualRate = Number(restoredSettings.time_interest_annual_rate ?? DEFAULT_TIME_INTEREST_ANNUAL_RATE);
        const values = {
          user_id: userId,
          entertainment_minutes_per_point: Number(restoredSettings.entertainment_minutes_per_point),
          reward_rate_min: Number(restoredSettings.reward_rate_min),
          reward_rate_max: Number(restoredSettings.reward_rate_max),
          entertainment_adjustment_percent: Number(restoredSettings.entertainment_adjustment_percent),
          theme: restoredSettings.theme,
          sound_enabled: restoredSettings.sound_enabled,
          updated_at: new Date().toISOString(),
        };
        const settingsValues = {
          ...values,
          ...(growthEstimateSchemaReady ? { estimated_growth_points_per_hour: restoredGrowthPointsPerHour } : {}),
          ...(timeInterestSchemaReady ? { time_interest_annual_rate: restoredTimeInterestAnnualRate } : {}),
        };
        const { error } = await supabase.from("user_settings").upsert(settingsValues, { onConflict: "user_id" });
        if (error) throw new Error(`设置恢复失败：${error.message}`);
        setRewardRateMin(values.reward_rate_min); setRewardRateMax(values.reward_rate_max);
        setRewardRateMinInput(String(values.reward_rate_min)); setRewardRateMaxInput(String(values.reward_rate_max));
        setEntertainmentAdjustmentPercent(values.entertainment_adjustment_percent);
        setEntertainmentAdjustmentInput(String(values.entertainment_adjustment_percent));
        setEstimatedGrowthPointsPerHour(restoredGrowthPointsPerHour);
        setEstimatedGrowthPointsPerHourInput(String(restoredGrowthPointsPerHour));
        writeLocal(growthPointsPerHourStorageKey, restoredGrowthPointsPerHour);
        setTimeInterestAnnualRate(restoredTimeInterestAnnualRate);
        setTimeInterestAnnualRateInput(String(restoredTimeInterestAnnualRate));
        if (restoredInterestRates.length > 0) setTimeInterestRates(current => [
          ...new Map([...current, ...restoredInterestRates].map(period => [period.id, period])).values(),
        ]);
        else if (!timeInterestSchemaReady && restoredTimeInterestAnnualRate !== timeInterestAnnualRate) {
          setTimeInterestRates(current => [...current, createLocalTimeInterestRate(restoredTimeInterestAnnualRate)]);
        }
        setTheme(values.theme); setSoundEnabled(values.sound_enabled);
      }

      setRecords(current => Array.from(new Map([...restoredRecords, ...current].map(record => [record.id, record])).values()).sort((a, b) => parseISO(b.created_at).getTime() - parseISO(a.created_at).getTime()));
      setSpends(current => Array.from(new Map([...restoredSpends, ...current].map(spend => [spend.id, spend])).values()).sort((a, b) => parseISO(b.created_at).getTime() - parseISO(a.created_at).getTime()));
      setGoalRewards(current => mergeGoalRewards(current, backupPreview.data.goalRewards.map(reward => ({ ...reward, user_id: userId }))));
      setCategories(current => {
        const activeRestored = restoredCategories.filter(category => !category.archived_at) as UserCategory[];
        return [...current, ...activeRestored].sort((a, b) => parseISO(a.created_at).getTime() - parseISO(b.created_at).getTime());
      });
      const restoredCount = backupRecordCount(backupPreview);
      setBackupPreview(null);
      showToast(`备份合并完成，共核对 ${restoredCount} 条记录`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "恢复失败";
      setBackupError(message);
      showToast(message, "error");
    } finally {
      setBackupBusy(null);
    }
  }

  async function undoDeletedActivity(record: ActivityRecord) {
    const saved = await insertOrLoadActivity({ ...record, user_id: userId || record.user_id, profile_id: userId || record.profile_id });
    if (saved.error || !saved.record) { showToast(`撤销失败：${saved.error?.message || "未恢复记录"}`, "error"); return; }
    setRecords(current => [saved.record!, ...current.filter(item => item.id !== saved.record!.id)]);
    showToast("活动记录已恢复");
  }

  async function undoDeletedSpend(spend: EntertainmentSpend) {
    const saved = await insertOrLoadSpend({ ...spend, user_id: userId || spend.user_id, profile_id: userId || spend.profile_id });
    if (saved.error || !saved.spend) { showToast(`撤销失败：${saved.error?.message || "未恢复记录"}`, "error"); return; }
    setSpends(current => [saved.spend!, ...current.filter(item => item.id !== saved.spend!.id)]);
    showToast("游玩记录已恢复");
  }

  async function deleteItem(item: HistoryItem) {
    if (deletingId) return;
    setDeletingId(item.id);
    try {
      if (item.kind === "activity" || item.kind === "neutral") {
        const deletedRecord = records.find(record => record.id === item.id);
        if (supabase && userId) {
          const { data, error } = await supabase.from("activity_records").delete().eq("id", item.id).eq("user_id", userId).select("id").maybeSingle();
          if (error || !data) { showToast(error ? `删除失败：${error.message}` : "云端未删除这条活动记录", "error"); return; }
        }
        setRecords(current => current.filter(record => record.id !== item.id));
        showToast(
          item.kind === "neutral" ? "已删除中性记录，余额不变" : `已删除活动，可用游玩时间 -${formatMinutes(item.earned_minutes || 0)} 分钟`,
          "success",
          deletedRecord ? { label: "撤销", run: () => undoDeletedActivity(deletedRecord) } : undefined,
        );
      } else if (item.kind === "spend") {
        const spendId = item.id.replace("-spend", "");
        const deletedSpend = spends.find(spend => spend.id === spendId);
        if (supabase && userId) {
          const { data, error } = await supabase.from("entertainment_spends").delete().eq("id", spendId).eq("user_id", userId).select("id").maybeSingle();
          if (error || !data) { showToast(error ? `删除失败：${error.message}` : "请先执行数据库升级脚本", "error"); return; }
        }
        setSpends(current => current.filter(spend => spend.id !== spendId));
        showToast(
          `已删除游玩记录，可用游玩时间 +${formatMinutes(item.amount || 0)} 分钟`,
          "success",
          deletedSpend ? { label: "撤销", run: () => undoDeletedSpend(deletedSpend) } : undefined,
        );
      }
    } catch {
      showToast("网络连接失败，这条记录尚未删除", "error");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleAddCategory(kind: CategoryKind) {
    const nameInput = kind === "neutral" ? newNeutralName : kind === "entertainment" ? newPlayName : newCatName;
    const color = kind === "neutral" ? newNeutralColor : kind === "entertainment" ? newPlayColor : newCatColor;
    if (!nameInput.trim() || !supabase || !userId) return;
    setCatMsg("");
    if (kind !== "growth" && !neutralSchemaReady) { setCatMsg("请先执行数据库升级"); return; }
    const exists = categories.some(c => c.name === nameInput.trim());
    if (exists) { setCatMsg("已存在同名项目"); return; }
    const name = nameInput.trim();
    const { data: archived } = await supabase.from("categories").select("*").eq("user_id", userId).eq("name", name).maybeSingle();
    const item: UserCategory = archived
      ? { ...(archived as UserCategory), name, color, kind, archived_at: null }
      : { id: crypto.randomUUID(), name, color, kind, created_at: new Date().toISOString(), archived_at: null };
    const categoryValues = neutralSchemaReady
      ? { color, kind, archived_at: null }
      : { color, archived_at: null };
    const result = archived
      ? await supabase.from("categories").update(categoryValues).eq("id", item.id).eq("user_id", userId)
      : await supabase.from("categories").insert(neutralSchemaReady ? { ...item, user_id: userId } : { id: item.id, name, color, created_at: item.created_at, archived_at: null, user_id: userId });
    if (result.error) { setCatMsg("添加失败: " + result.error.message); return; }
    setCategories(current => [...current.filter(category => category.id !== item.id), item]);
    if (kind === "neutral") setNewNeutralName("");
    else if (kind === "entertainment") setNewPlayName("");
    else setNewCatName("");
    setCatMsg("");
    showToast("项目已添加");
  }

  async function handleCategoryColorChange(category: UserCategory, color: string) {
    if (!supabase || !userId || savingCategoryId) return;
    setSavingCategoryId(category.id);
    setCatMsg("");
    try {
      const { error } = await supabase.from("categories").update({ color }).eq("id", category.id).eq("user_id", userId);
      if (error) { setCatMsg(`颜色保存失败: ${error.message}`); return; }
      setCategories(current => current.map(item => item.id === category.id ? { ...item, color } : item));
      setEditingCategoryId(null);
      showToast(`${category.name}已更换颜色`);
    } catch {
      setCatMsg("网络连接失败，颜色尚未保存");
    } finally {
      setSavingCategoryId(null);
    }
  }

  async function handleDeleteCategory(cat: UserCategory) {
    if (!supabase || !userId) return;
    const categoryClient = supabase;
    const categoryUserId = userId;
    if (activeTimer?.kind !== "entertainment" && activeTimer?.category === cat.name) { setCatMsg("该项目正在计时，暂时无法删除"); return; }
    const { error } = await supabase.from("categories").update({ archived_at: new Date().toISOString() }).eq("id", cat.id).eq("user_id", userId);
    if (error) { setCatMsg("删除失败: " + error.message); return; }
    setCategories(c => c.filter(x => x.id !== cat.id));
    if (cat.kind === "neutral" && selectedNeutralCat === cat.name) setSelectedNeutralCat(neutralCategories.find(category => category.id !== cat.id)?.name || "");
    showToast("项目已删除，历史记录仍保留", "success", {
      label: "撤销",
      run: async () => {
        const { error: undoError } = await categoryClient.from("categories").update({ archived_at: null }).eq("id", cat.id).eq("user_id", categoryUserId);
        if (undoError) { showToast(`撤销失败：${undoError.message}`, "error"); return; }
        setCategories(current => [...current.filter(item => item.id !== cat.id), { ...cat, archived_at: null }].sort((a, b) => parseISO(a.created_at).getTime() - parseISO(b.created_at).getTime()));
        showToast("项目已恢复");
      },
    });
  }

 async function handleLogout() {
   if (supabase) await supabase.auth.signOut();
   router.replace("/login");
 }

  useEffect(() => {
    if (activeTimer) setTimerConsoleTab(activeTimer.kind);
  }, [activeTimer]);

  function navigateToView(view: NavigationSection, options?: { mobileSubTab?: "timeline" | "data" | "goals"; scrollTop?: boolean }) {
    const isDesktop = typeof window !== "undefined" && window.innerWidth >= 1024;
    const resolvedView: NavigationSection = isDesktop && view === "checklist" ? "workspace" : view;
    setActiveSection(resolvedView);
    if (options?.mobileSubTab) setMobileReviewTab(options.mobileSubTab);
    if (options?.scrollTop !== false && typeof window !== "undefined") {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }
  }

  function scrollToSection(id: string, expand?: () => void) {
    expand?.();
    if (id === "game-hall-section") {
      navigateToView("hall");
      return;
    }
    if (id === "checklist-section") {
      navigateToView("checklist");
      return;
    }
    if (id === "data-section") {
      navigateToView("data", { mobileSubTab: "data" });
      return;
    }
    if (id === "timeline-section") {
      navigateToView("timeline", { mobileSubTab: "timeline" });
      return;
    }
    navigateToView("workspace");
  }

  function chooseHistoricalDate(value: string) {
    setSelectedHistoricalDate(value);
    setExpandedTimelineId(null);
  }

  function shiftHistoricalDate(days: number) {
    if (!selectedHistoricalDate) return;
    const nextDate = formatBusinessDate(addBusinessDays(parseBusinessDateKey(selectedHistoricalDate), days), "date-key");
    if (nextDate < historicalDateMin || nextDate > historicalDateMax) return;
    chooseHistoricalDate(nextDate);
  }

  if (authLoading) return <main className="flex min-h-screen items-center justify-center"><p className="text-slate-400">加载中...</p></main>;

  const colorByCat = (name: string) => categories.find(c => c.name === name)?.color || fallbackCategoryColor(name);
  const displayNeutralCategories: UserCategory[] = neutralCategories.length > 0
    ? neutralCategories
    : DEFAULT_NEUTRAL_CATEGORIES.map((category, index) => ({ ...category, id: `default-neutral-${index}`, kind: "neutral", created_at: "" }));
  const displayEntertainmentCategories: UserCategory[] = entertainmentCategories.length > 0
    ? entertainmentCategories
    : DEFAULT_ENTERTAINMENT_CATEGORIES.map((category, index) => ({ ...category, id: `default-play-${index}`, kind: "entertainment", created_at: "" }));
  const yesterdayTimelineSummary = summarizeTimelineDay(timelineSpans, timelineYesterday);
  const revealedRewardRate = Number(settlementReveal?.activity.entertainment_minutes_per_point || 0);
  const revealedLuckIndex = formatLuckIndex(revealedRewardRate, settlementReveal?.rangeMinimum || DEFAULT_REWARD_RATE_MIN, settlementReveal?.rangeMaximum || DEFAULT_REWARD_RATE_MAX);
  const revealedRarity = classifyRewardRarity(
    revealedRewardRate,
    settlementReveal?.rangeMinimum || 0,
    settlementReveal?.rangeMaximum || 0,
    Boolean(settlementReveal?.activity.is_crit),
  );
  const revealedBonusMinutes = settlementReveal?.goalRewards.reduce((sum, reward) => sum + Number(reward.earned_minutes), 0) || 0;

  return (
    <>
      {settlementReveal && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md" onClick={() => settlementReveal.revealed && closeSettlementReveal()}>
          <div role="dialog" aria-modal="true" aria-labelledby="settlement-title" aria-live="polite" className={`reward-reveal-shell relative max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-lg border bg-panel p-5 shadow-deep ${settlementReveal.revealed ? revealedRarity.border : "border-aqua/30"}`} onClick={event => event.stopPropagation()}>
            {!settlementReveal.revealed ? (
              <div className="flex min-h-[360px] flex-col items-center justify-center text-center">
                <div className="reward-dice-stage flex h-24 w-24 items-center justify-center rounded-lg border border-aqua/30 bg-aqua/10 text-aqua">
                  <Dices size={46} strokeWidth={1.7} />
                </div>
                <p id="settlement-title" className="mt-7 text-xl font-semibold text-slate-100">正在开启成长奖励</p>
                <p className="mt-2 text-sm text-slate-500">本次奖池 {formatMinutes(settlementReveal.rangeMinimum)}～{formatMinutes(settlementReveal.rangeMaximum)} 分钟/积分</p>
                <div className="reward-scan mt-8 h-1.5 w-44 overflow-hidden rounded-full bg-elevated"><span className="block h-full w-1/2 rounded-full bg-aqua" /></div>
              </div>
            ) : (
              <div className="reward-result-enter">
                <button aria-label="关闭奖励结果" title="关闭" onClick={closeSettlementReveal} className="absolute right-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-lg bg-elevated/80 text-slate-400 transition hover:bg-line hover:text-slate-100"><X size={18} /></button>
                <div className={`reward-result-hero ${revealedRarity.glow} relative overflow-hidden rounded-lg border ${revealedRarity.border} bg-canvas px-5 py-7 text-center`}>
                  <Sparkles className={`absolute left-4 top-4 ${revealedRarity.tone}`} size={19} />
                  <Sparkles className={`absolute bottom-5 right-4 ${revealedRarity.tone}`} size={15} />
                  <span className={`inline-flex items-center gap-1 rounded-full border ${revealedRarity.border} bg-panel/70 px-3 py-1 text-xs font-bold ${revealedRarity.tone}`}>
                    {revealedRarity.badge}
                  </span>
                  <p className={`mt-2 text-xs font-semibold tracking-normal ${revealedRarity.tone}`}>{revealedRarity.label}</p>
                  <p id="settlement-title" className="mt-2.5 text-sm font-semibold text-slate-400">本次成长获得</p>
                  <div className={`mt-1 flex items-baseline justify-center gap-1 ${revealedRarity.code === "UR" ? "text-amber-300" : "text-aqua"}`}>
                    <span className="text-5xl font-semibold tabular-nums">+{formatMinutes(Number(settlementReveal.activity.earned_minutes))}</span>
                    <span className="text-sm font-semibold">分钟</span>
                  </div>
                  <div className="mx-auto mt-5 inline-flex items-center gap-2 rounded-lg border border-aqua/25 bg-aqua/10 px-3 py-2">
                    <Dices size={17} className="text-aqua" />
                    <span className="text-xs text-slate-400">本次幸运指数</span>
                    <span className="font-bold tabular-nums text-slate-100">{revealedLuckIndex}</span>
                  </div>
                  {Number(settlementReveal.activity.flow_stage || 0) > 0 && (
                    <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-semibold">
                      <span className="rounded-full border border-aqua/30 bg-aqua/10 px-2.5 py-0.5 text-aqua">
                        心流阶段 {settlementReveal.activity.flow_stage}
                      </span>
                    </div>
                  )}
                </div>

                <div className="mt-4 grid grid-cols-3 divide-x divide-line rounded-lg border border-line bg-elevated/60 py-3 text-center">
                  <Metric label="成长时间" value={`${formatMinutes(Number(settlementReveal.activity.decimal_hours) * 60)}分`} />
                  <Metric label="成长效率" value={String(settlementReveal.activity.focus_score)} />
                  <Metric label="本次积分" value={Number(settlementReveal.activity.points).toFixed(1)} />
                </div>

                {settlementReveal.goalRewards.length > 0 && (
                  <div className="mt-4 border-t border-line pt-4">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-emerald-300"><Gift size={17} /><p className="text-sm font-semibold">同时达成目标</p></div>
                      <p className="text-sm font-bold tabular-nums text-amber-300">余额 +{formatMinutes(revealedBonusMinutes)} 分钟</p>
                    </div>
                    <div className="space-y-2">
                      {settlementReveal.goalRewards.map(reward => (
                        <div key={reward.id} className="flex items-center justify-between gap-3 text-xs text-slate-500">
                          <span>{goalRewardLabel(reward.reward_type)}</span>
                          <span className="tabular-nums">幸运指数 {formatLuckIndex(Number(reward.entertainment_minutes_per_point), settlementReveal.rangeMinimum, settlementReveal.rangeMaximum)} · 余额 +{formatMinutes(Number(reward.earned_minutes))} 分钟</span>
                        </div>
                      ))}
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-sm font-semibold">
                      <span className="text-slate-400">目标奖励入账</span>
                      <span className="tabular-nums text-amber-300">+{formatMinutes(revealedBonusMinutes)} 分钟</span>
                    </div>
                  </div>
                )}

                {(settlementReveal.brokenRecords?.length ?? 0) > 0 && (
                  <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-amber-400/45 bg-amber-400/15 px-3 py-2.5 text-xs font-semibold text-amber-200">
                    <span className="inline-flex items-center gap-1.5">
                      <Trophy size={15} className="text-amber-300" />
                      同时打破 {settlementReveal.brokenRecords!.length} 项个人纪录！
                    </span>
                    <span className="rounded bg-amber-400/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">NEW RECORD</span>
                  </div>
                )}

                <button onClick={closeSettlementReveal} className="primary-button mt-5">
                  <CheckCircle2 size={19} />
                  {(settlementReveal.brokenRecords?.length ?? 0) > 0 ? "收下奖励并查看新纪录" : "收下奖励"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {newRecordCelebration && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md" onClick={() => setNewRecordCelebration(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="new-record-title" className="reward-result-enter relative w-full max-w-sm overflow-hidden rounded-xl border border-amber-400/55 bg-panel p-5 shadow-deep" onClick={e => e.stopPropagation()}>
            <button aria-label="关闭新纪录庆典" title="关闭" onClick={() => setNewRecordCelebration(null)} className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-lg bg-elevated/80 text-slate-400 transition hover:bg-line hover:text-slate-100">
              <X size={17} />
            </button>
            <div className="relative rounded-lg border border-amber-400/40 bg-amber-400/[0.08] px-4 py-5 text-center">
              <Sparkles className="absolute left-4 top-4 text-amber-300" size={18} />
              <Sparkles className="absolute bottom-4 right-4 text-amber-300" size={15} />
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-400/50 bg-amber-400/20 text-amber-300">
                <Trophy size={30} />
              </div>
              <span className="mt-3 inline-block rounded-full border border-amber-400/50 bg-amber-400/20 px-3 py-0.5 font-mono text-[11px] font-bold tracking-wider text-amber-200">
                NEW RECORD
              </span>
              <h3 id="new-record-title" className="mt-2 text-lg font-bold text-slate-100">
                {newRecordCelebration.title}
              </h3>
              <p className="mt-1 text-xs text-slate-400">{newRecordCelebration.subtitle}</p>
            </div>
            <div className="mt-4 space-y-2.5">
              {newRecordCelebration.records.map(rec => (
                <div key={rec.key} className="flex items-center justify-between gap-3 rounded-lg border border-amber-400/30 bg-elevated/65 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-200">{rec.label}</p>
                    <p className="mt-0.5 text-[11px] tabular-nums text-slate-500">
                      {rec.isFirstRecord
                        ? "首次创立个人纪录"
                        : `原纪录 ${rec.previousValue} ${rec.unit} → +${rec.delta} ${rec.unit}`}
                    </p>
                  </div>
                  <p className="shrink-0 text-base font-bold tabular-nums text-amber-300">
                    {rec.newValue} <span className="text-[11px] font-semibold">{rec.unit}</span>
                  </p>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setNewRecordCelebration(null)}
              className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-amber-400 text-sm font-bold text-ink transition hover:brightness-105"
            >
              <Sparkles size={17} />收入荣誉殿堂
            </button>
          </div>
        </div>
      )}

      {yesterdayReportModalOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm" onClick={() => setYesterdayReportModalOpen(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="yesterday-report-title" className="w-full max-w-sm rounded-lg border border-amber-400/35 bg-panel p-5 shadow-deep" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-slate-400">{yesterdayReport.yesterdayLabel} · 昨日战报结算</p>
                <h3 id="yesterday-report-title" className="mt-1 text-lg font-bold text-slate-100">{yesterdayReport.gradeTitle}</h3>
              </div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border-2 border-amber-400/45 bg-amber-400/15 text-2xl font-black text-amber-300">
                {yesterdayReport.grade}
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2.5 text-center">
              <div className="rounded-lg border border-line bg-elevated/60 p-3">
                <p className="text-[11px] text-slate-500">
                  昨日{yesterdayReport.dailyBaseNetMinutes >= 0 ? "净挣" : "净消耗"}
                </p>
                <p className={`mt-1 text-xl font-bold tabular-nums ${yesterdayReport.dailyBaseNetMinutes >= 0 ? "text-emerald-300" : "text-coral"}`}>
                  {yesterdayReport.dailyBaseNetMinutes >= 0 ? "+" : ""}
                  {formatMinutes(yesterdayReport.dailyBaseNetMinutes)}m
                </p>
                {yesterdayReport.dailyNetSettlementMinutes !== null && (
                  <p className="mt-0.5 text-[10px] tabular-nums text-slate-400">
                    含结算合计 {yesterdayReport.dailyTotalLeveragedNetMinutes >= 0 ? "+" : ""}{formatMinutes(yesterdayReport.dailyTotalLeveragedNetMinutes)}m
                  </p>
                )}
              </div>
              <div className="rounded-lg border border-line bg-elevated/60 p-3">
                <p className="text-[11px] text-slate-500">昨日积分</p>
                <p className="mt-1 text-xl font-bold tabular-nums text-aqua">{yesterdayReport.points}</p>
                <p className="mt-0.5 text-[10px] tabular-nums text-slate-400">
                  手气 {yesterdayReport.avgLuckIndex != null ? `${yesterdayReport.avgLuckIndex}%` : "暂无"}
                </p>
              </div>
            </div>
            <div className="mt-3 rounded-lg border border-line bg-canvas/40 px-3 py-2.5 text-xs leading-6 text-slate-300">
              <p>储备 +{formatMinutes(yesterdayReport.dailyBaseReserveMinutes)}m · 消耗 -{formatMinutes(yesterdayReport.dailyBaseSpentMinutes)}m · 复利 +{yesterdayReport.interestMinutes}m</p>
              <p>MVP 技能：<span className="font-semibold text-aqua">{yesterdayReport.mvpSkill || "暂无"}</span> · 自动游玩：<span className={yesterdayReport.idleTriggerCount === 0 ? "text-emerald-400" : "text-coral"}>{yesterdayReport.idleTriggerCount} 次</span></p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {yesterdayReport.zeroIdleEligible && !claimedGameEventKeys.has(yesterdayReport.zeroIdleEventKey) && gameSchemaReady && (
                <button
                  type="button"
                  disabled={gameBusyKey !== null}
                  onClick={() => { void handleClaimZeroIdle(yesterdayReport); setYesterdayReportModalOpen(false); }}
                  className="h-11 flex-1 rounded-lg bg-emerald-400 px-3 text-xs font-bold text-ink"
                >
                  领 +{ZERO_IDLE_REWARD_MINUTES}m 掌控奖
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setYesterdayReportModalOpen(false);
                  setGameHallTab("report");
                  navigateToView("hall");
                }}
                className="h-11 flex-1 rounded-lg bg-aqua px-3 text-sm font-bold text-ink"
              >
                查看战报与趋势
              </button>
            </div>
          </div>
        </div>
      )}

      {metricExplanation && (
        <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/55 p-4 backdrop-blur-sm sm:items-center" onClick={() => setMetricExplanation(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="metric-explanation-title" className="w-full max-w-md rounded-lg border border-line bg-panel p-5 shadow-deep" onClick={event => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <Info size={18} className="shrink-0 text-aqua" />
                <h3 id="metric-explanation-title" className="font-semibold text-slate-100">{metricExplanation.title}</h3>
              </div>
              <button aria-label="关闭指标说明" onClick={() => setMetricExplanation(null)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-elevated hover:text-slate-200"><X size={17} /></button>
            </div>
            <div className="mt-4 border-y border-line/70 bg-canvas/40 px-3 py-3">
              <p className="text-[11px] font-medium text-slate-500">计算方式</p>
              <p className="mt-1 text-sm font-semibold leading-6 text-slate-200">{metricExplanation.formula}</p>
            </div>
            <div className="mt-4 space-y-2 text-sm leading-6 text-slate-400">
              {metricExplanation.details.map(detail => <p key={detail}>{detail}</p>)}
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="toast-animate fixed left-1/2 top-[max(1rem,env(safe-area-inset-top))] z-[100] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2">
          <div className={`flex items-center gap-3 rounded-lg px-4 py-3 text-sm font-semibold shadow-lg backdrop-blur ${toast.type === "success" ? "bg-aqua/95 text-white" : "bg-coral/95 text-white"}`}>
            <span>{toast.msg}</span>
            {toast.action && (
              <button onClick={() => {
                const action = toast.action;
                if (!action) return;
                if (toastTimeoutRef.current !== null) window.clearTimeout(toastTimeoutRef.current);
                toastTimeoutRef.current = null;
                setToast(null);
                void action.run();
              }} className="flex h-8 shrink-0 items-center gap-1 rounded-md bg-white/18 px-2.5 text-xs transition hover:bg-white/28">
                <Undo2 size={13} />{toast.action.label}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top bar */}
      <header className="safe-top fixed left-0 right-0 top-0 z-50 border-b border-line/70 bg-canvas/85 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-[96rem] items-center justify-between gap-2 px-4 py-1.5 sm:px-6 lg:px-7">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => navigateToView("workspace")}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-aqua/30 bg-aqua/15 text-aqua shadow-soft transition hover:brightness-110 sm:h-10 sm:w-10"
              aria-label="回到专注工作台"
            >
              <Gamepad2 size={19} />
            </button>
            <div className={`min-w-0 shrink-0 ${activeTimer ? "hidden sm:block" : "block"}`}>
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <p className="text-sm font-bold tracking-tight text-slate-100">人生游戏</p>
                <span className="hidden rounded-md border border-aqua/25 bg-aqua/10 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-aqua sm:inline-block">
                  Lv.{characterProgress.level}
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] text-slate-500">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${syncState === "cloud" ? "bg-emerald-400" : "bg-amber-400"}`} />
                <span className="sm:hidden">{syncState === "cloud" ? "云同步" : "本地"}</span>
                <span className="hidden truncate sm:inline">{userEmail || "云端实时同步"}</span>
              </div>
            </div>

            {activeTimer && (
              <button
                type="button"
                onClick={() => navigateToView("workspace")}
                className={`inline-flex min-w-0 max-w-[11rem] items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums transition hover:brightness-110 sm:ml-1 sm:max-w-none ${
                  activeTimer.kind === "entertainment"
                    ? "border-coral/40 bg-coral/15 text-coral"
                    : activeTimer.kind === "neutral"
                      ? "border-indigo-400/40 bg-indigo-400/15 text-indigo-300"
                      : "border-aqua/40 bg-aqua/15 text-aqua"
                }`}
              >
                <span className="timer-dot h-2 w-2 shrink-0 rounded-full bg-current" />
                <span className="min-w-0 truncate sm:max-w-[7rem]">{activeTimer.category || "游玩"}</span>
                <span className="shrink-0">{formatElapsed(liveElapsedSeconds)}</span>
              </button>
            )}
          </div>

          <nav aria-label="电脑工作台导航" className="hidden items-center gap-1 rounded-xl border border-line/80 bg-elevated/85 p-1 lg:flex">
            {([
              { key: "workspace" as const, label: "工作台", icon: Clock3 },
              { key: "hall" as const, label: "游戏大厅", icon: Gamepad2, badge: pendingGameRewardsCount },
              { key: "timeline" as const, label: "时间轨迹", icon: Route },
              { key: "data" as const, label: "数据洞察", icon: BarChart3 },
            ]).map(item => {
              const Icon = item.icon;
              const selected =
                item.key === "workspace"
                  ? activeSection === "workspace" || activeSection === "checklist"
                  : activeSection === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-current={selected ? "page" : undefined}
                  onClick={() => navigateToView(item.key)}
                  className={`relative flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition ${
                    selected
                      ? "bg-panel text-aqua shadow-soft"
                      : "text-slate-400 hover:text-slate-100"
                  }`}
                >
                  <Icon size={15} />
                  <span>{item.label}</span>
                  {Boolean(item.badge) && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-coral px-1 text-[10px] font-bold text-white">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => navigateToView("workspace")}
              title="当前可用娱乐时间余额"
              className={`hidden h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold tabular-nums transition sm:inline-flex ${
                totals.balance < 0
                  ? "border-coral/40 bg-coral/15 text-coral"
                  : "border-line/80 bg-elevated/80 text-slate-200 hover:border-aqua/40"
              }`}
            >
              <Wallet size={13} className={totals.balance < 0 ? "text-coral" : "text-aqua"} />
              <span>{formatHoursOneDecimal(totals.balance, true)}</span>
            </button>
            <button aria-label="刷新数据" title="刷新数据" onClick={() => window.location.reload()} className="icon-button hidden sm:flex">
              <RefreshCw size={16} />
            </button>
            <button aria-label={theme === "dark" ? "切换到白天模式" : "切换到黑夜模式"} title={theme === "dark" ? "白天模式" : "黑夜模式"} onClick={handleThemeToggle} className="icon-button">
              {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <button
              aria-label="个人设置"
              title={monthlyBackupReminder.badgeActive ? "个人设置（本月建议导出一次 JSON 备份）" : "个人设置"}
              onClick={() => {
                if (monthlyBackupReminder.shouldRemind) setSettingsTab("data");
                setShowCatModal(true);
              }}
              className="icon-button relative"
            >
              <Settings size={16} />
              {monthlyBackupReminder.badgeActive && (
                <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400 ring-2 ring-canvas" />
              )}
            </button>
            <button aria-label="退出登录" title="退出登录" onClick={handleLogout} className="icon-button">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </header>

      {/* Category modal */}
      {showCatModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={() => setShowCatModal(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="settings-title" className="max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-lg border border-line bg-panel p-5 shadow-deep" onClick={e => e.stopPropagation()}>
            <div className="sticky top-0 z-20 -mx-5 -mt-5 mb-5 flex items-center justify-between border-b border-line bg-panel/95 px-5 py-3 backdrop-blur-xl">
              <h3 id="settings-title" className="text-lg font-semibold">设置</h3>
              <button aria-label="关闭设置" title="关闭设置" onClick={() => setShowCatModal(false)} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-line bg-elevated text-slate-300 transition hover:border-aqua/50 hover:text-aqua">
                <X size={19} />
              </button>
            </div>

            <div className="mb-5 grid grid-cols-4 gap-1 rounded-lg bg-elevated p-1" role="tablist" aria-label="设置分类">
              <button role="tab" aria-selected={settingsTab === "appearance"} onClick={() => setSettingsTab("appearance")} className={`flex h-11 items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition ${settingsTab === "appearance" ? "bg-panel text-aqua shadow-soft" : "text-slate-500"}`}><Sun size={15} />外观</button>
              <button role="tab" aria-selected={settingsTab === "rules"} onClick={() => setSettingsTab("rules")} className={`flex h-11 items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition ${settingsTab === "rules" ? "bg-panel text-aqua shadow-soft" : "text-slate-500"}`}><Gauge size={15} />规则</button>
              <button role="tab" aria-selected={settingsTab === "categories"} onClick={() => setSettingsTab("categories")} className={`flex h-11 items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition ${settingsTab === "categories" ? "bg-panel text-aqua shadow-soft" : "text-slate-500"}`}><TreePine size={15} />项目</button>
              <button role="tab" aria-selected={settingsTab === "data"} onClick={() => setSettingsTab("data")} className={`flex h-11 items-center justify-center gap-1.5 rounded-md text-xs font-semibold transition ${settingsTab === "data" ? "bg-panel text-aqua shadow-soft" : "text-slate-500"}`}><ShieldCheck size={15} />安全</button>
            </div>

            {settingsTab === "appearance" && <>
            <section>
              <p className="mb-3 text-sm font-semibold text-slate-300">显示模式</p>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-elevated p-1">
                <button onClick={() => { if (theme !== "light") handleThemeToggle(); }} className={`flex h-11 items-center justify-center gap-2 rounded-md text-sm font-semibold ${theme === "light" ? "bg-panel text-aqua shadow-soft" : "text-slate-500"}`}><Sun size={17} />白天</button>
                <button onClick={() => { if (theme !== "dark") handleThemeToggle(); }} className={`flex h-11 items-center justify-center gap-2 rounded-md text-sm font-semibold ${theme === "dark" ? "bg-panel text-aqua shadow-soft" : "text-slate-500"}`}><Moon size={17} />黑夜</button>
              </div>
            </section>

            <section className="mt-5 border-t border-line pt-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-300">提示音</p>
                  <p className="mt-1 text-xs text-slate-500">{soundEnabled ? "已开启" : "已关闭"}</p>
                </div>
                <button role="switch" aria-checked={soundEnabled} aria-label="提示音" onClick={handleSoundToggle} className={`relative h-8 w-14 rounded-full transition ${soundEnabled ? "bg-aqua" : "bg-line"}`}>
                  <span className={`absolute top-1 flex h-6 w-6 items-center justify-center rounded-full bg-white text-ink shadow-sm transition-all ${soundEnabled ? "left-7" : "left-1"}`}>{soundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}</span>
                </button>
              </div>
            </section>
            </>}

            {settingsTab === "rules" && <>
            <section>
              <div className="flex items-center gap-2">
                <Dices size={17} className="text-aqua" />
                <p className="text-sm font-semibold text-slate-300">随机兑换范围</p>
              </div>
              {!settingsSchemaReady && <p className="mt-3 rounded-lg border border-coral/30 bg-coral/10 px-3 py-2 text-xs leading-5 text-coral">随机奖励数据库尚未升级，升级前不会产生新的活动结算。</p>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="min-w-0">
                  <span className="mb-1.5 block text-xs text-slate-500">最低值</span>
                  <div className="relative">
                    <input aria-label="最低兑换值" type="number" inputMode="decimal" min="0.1" max="60" step="0.1" value={rewardRateMinInput} onChange={event => setRewardRateMinInput(event.target.value)} className="h-12 w-full rounded-lg border border-line bg-canvas px-3 pr-8 text-lg font-semibold tabular-nums text-slate-100 outline-none focus:border-aqua" />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">分</span>
                  </div>
                </label>
                <label className="min-w-0">
                  <span className="mb-1.5 block text-xs text-slate-500">最高值</span>
                  <div className="relative">
                    <input aria-label="最高兑换值" type="number" inputMode="decimal" min="0.1" max="60" step="0.1" value={rewardRateMaxInput} onChange={event => setRewardRateMaxInput(event.target.value)} className="h-12 w-full rounded-lg border border-line bg-canvas px-3 pr-8 text-lg font-semibold tabular-nums text-slate-100 outline-none focus:border-aqua" />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">分</span>
                  </div>
                </label>
              </div>
              <div className="mt-3 rounded-lg border border-line bg-elevated px-3 py-2.5 text-xs leading-5 text-slate-500">
                <p>每 1 积分随机兑换 {formatRewardRange(Number(rewardRateMinInput) || 0, Number(rewardRateMaxInput) || 0)} 分钟 · {Number(rewardRateMinInput) === Number(rewardRateMaxInput) ? "固定值" : "101档等概率"}</p>
                <p className="tabular-nums">10 积分奖池 {formatRewardRange((Number(rewardRateMinInput) || 0) * 10, (Number(rewardRateMaxInput) || 0) * 10)} 分钟 · 长期均值 {formatMinutes(((Number(rewardRateMinInput) || 0) + (Number(rewardRateMaxInput) || 0)) * 5)} 分钟</p>
              </div>
              <button disabled={savingSettings || !settingsSchemaReady} onClick={saveRewardRange} className="mt-3 h-12 w-full rounded-lg bg-aqua text-sm font-bold text-ink disabled:opacity-50">{savingSettings ? "正在保存" : "保存随机范围"}</button>
            </section>

            <section className="mt-5 border-t border-line pt-4">
              <div className="flex items-center gap-2">
                <Gauge size={17} className="text-coral" />
                <p className="text-sm font-semibold text-slate-300">游玩体验奖惩</p>
              </div>
              {!entertainmentRatingSchemaReady && <p className="mt-3 rounded-lg border border-coral/30 bg-coral/10 px-3 py-2 text-xs leading-5 text-coral">游玩体验数据库尚未升级，升级前不会产生新的游玩结算。</p>}
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs text-slate-500">最大奖惩比例</span>
                <div className="relative">
                  <input aria-label="游玩最大奖惩比例" type="number" inputMode="decimal" min="0" max="100" step="1" value={entertainmentAdjustmentInput} onChange={event => setEntertainmentAdjustmentInput(event.target.value)} className="h-12 w-full rounded-lg border border-line bg-canvas px-3 pr-10 text-lg font-semibold tabular-nums text-slate-100 outline-none focus:border-coral/70" />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">%</span>
                </div>
              </label>
              <div className="mt-3 grid grid-cols-3 divide-x divide-line rounded-lg border border-line bg-elevated px-2 py-3 text-center">
                <Metric compact label="0 分" value={`多扣除${formatMinutes(Number(entertainmentAdjustmentInput) || 0)}%`} />
                <Metric compact label="5 分" value="原时长" />
                <Metric compact label="10 分" value={`少扣除${formatMinutes(Number(entertainmentAdjustmentInput) || 0)}%`} />
              </div>
              <button disabled={savingSettings || !settingsSchemaReady || !entertainmentRatingSchemaReady} onClick={saveEntertainmentAdjustment} className="mt-3 h-12 w-full rounded-lg border border-coral/30 bg-coral/15 text-sm font-bold text-coral transition hover:bg-coral hover:text-white disabled:opacity-50">{savingSettings ? "正在保存" : "保存奖惩比例"}</button>
            </section>

            <section className="mt-5 border-t border-line pt-4">
              <div className="flex items-center gap-2">
                <Clock3 size={17} className="text-sky-400" />
                <p className="text-sm font-semibold text-slate-300">成长空间估算</p>
              </div>
              <p className="mt-1.5 text-xs leading-5 text-slate-500">用于把距离目标的积分换算成参考时长，不影响实际积分结算。</p>
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs text-slate-500">每小时平均积分</span>
                <div className="relative">
                  <input aria-label="成长每小时平均积分" type="number" inputMode="decimal" min="0.1" max="100" step="0.5" value={estimatedGrowthPointsPerHourInput} onChange={event => updateGrowthPointsPerHourInput(event.target.value)} className="h-12 w-full rounded-lg border border-line bg-canvas px-3 pr-20 text-lg font-semibold tabular-nums text-slate-100 outline-none focus:border-sky-400" />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">积分/小时</span>
                </div>
              </label>
              <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-line bg-elevated px-3 py-2.5 text-xs">
                <span className="text-slate-500">当前成长空间</span>
                <span className="text-right font-semibold tabular-nums text-sky-400">
                  {formatMinutes(Math.max(0, DAILY_TARGET - displayTodayPoints))} 积分 · 约 {formatHoursAndMinutes(estimateGrowthMinutes(Math.max(0, DAILY_TARGET - displayTodayPoints), estimatedGrowthPointsPerHour))}
                </span>
              </div>
              {!growthEstimateSchemaReady && <p className="mt-2 text-[11px] leading-5 text-slate-600">数据库升级前，这项设置仅保存在当前设备。</p>}
              <button disabled={savingSettings} onClick={saveGrowthPointsPerHour} className="mt-3 h-12 w-full rounded-lg border border-sky-400/30 bg-sky-400/10 text-sm font-bold text-sky-400 transition hover:bg-sky-400 hover:text-ink disabled:opacity-50">{savingSettings ? "正在保存" : "保存估算值"}</button>
            </section>

            <section className="mt-5 border-t border-line pt-4">
              <div className="flex items-center gap-2">
                <Percent size={17} className="text-emerald-400" />
                <p className="text-sm font-semibold text-slate-300">时间利率</p>
              </div>
              <p className="mt-1.5 text-xs leading-5 text-slate-500">正数时间余额按小时复利。修改后的利率只影响未来，已经产生的利息保持不变。</p>
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs text-slate-500">年利率</span>
                <div className="relative">
                  <input aria-label="时间年利率" type="number" inputMode="decimal" min="0" max={MAX_TIME_INTEREST_ANNUAL_RATE} step="0.5" value={timeInterestAnnualRateInput} onChange={event => setTimeInterestAnnualRateInput(event.target.value)} className="h-12 w-full rounded-lg border border-line bg-canvas px-3 pr-10 text-lg font-semibold tabular-nums text-slate-100 outline-none focus:border-emerald-400" />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">%</span>
                </div>
              </label>
              <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-line bg-elevated px-3 py-2.5 text-xs">
                <span className="text-slate-500">按当前余额估算</span>
                <span className="text-right font-semibold tabular-nums text-emerald-400">每月约 +{formatHoursAndMinutes(monthlyInterestPreviewMinutes)}</span>
              </div>
              {!timeInterestSchemaReady && <p className="mt-2 text-[11px] leading-5 text-slate-600">数据库升级前，利率和起算时间仅保存在当前设备。</p>}
              <button disabled={savingSettings} onClick={saveTimeInterestAnnualRate} className="mt-3 h-12 w-full rounded-lg border border-emerald-400/30 bg-emerald-400/10 text-sm font-bold text-emerald-400 transition hover:bg-emerald-400 hover:text-ink disabled:opacity-50">{savingSettings ? "正在保存" : "保存时间利率"}</button>
            </section>

            <section className="mt-5 border-t border-line pt-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <ShieldAlert size={17} className="text-amber-400" />
                  <p className="text-sm font-semibold text-slate-300">闲置自动游玩</p>
                </div>
                <button
                  role="switch"
                  aria-checked={idleSupervisionEnabled}
                  aria-label="闲置自动游玩开关"
                  onClick={() => handleIdleSupervisionToggle(!idleSupervisionEnabled)}
                  className={`relative h-7 w-12 shrink-0 rounded-full transition ${idleSupervisionEnabled ? "bg-amber-400" : "bg-line"}`}
                >
                  <span className={`absolute top-1 h-5 w-5 rounded-full bg-ink shadow-sm transition-all ${idleSupervisionEnabled ? "left-6" : "left-1"}`} />
                </button>
              </div>
              <p className="mt-1.5 text-xs leading-5 text-slate-500">无任何计时超过设定时长将自动启动游玩计时，即使余额不足也会照常记录。</p>
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs text-slate-500">触发时长</span>
                <div className="relative">
                  <input aria-label="闲置触发时长" type="number" inputMode="decimal" min="0.5" max="60" step="0.5" value={idleThresholdMinutesInput} onChange={event => setIdleThresholdMinutesInput(event.target.value)} className="h-12 w-full rounded-lg border border-line bg-canvas px-3 pr-14 text-lg font-semibold tabular-nums text-slate-100 outline-none focus:border-amber-400" />
                  <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">分钟</span>
                </div>
              </label>
              <button onClick={saveIdleThresholdMinutes} className="mt-3 h-12 w-full rounded-lg border border-amber-400/30 bg-amber-400/10 text-sm font-bold text-amber-400 transition hover:bg-amber-400 hover:text-ink">保存闲置规则</button>
            </section>
            </>}

            {settingsTab === "categories" && <>
            <CategorySettingsEditor
              title="成长项目"
              first
              categories={growthCategories}
              newName={newCatName}
              newColor={newCatColor}
              editingCategoryId={editingCategoryId}
              savingCategoryId={savingCategoryId}
              onNewNameChange={setNewCatName}
              onNewColorChange={setNewCatColor}
              onToggleColor={id => setEditingCategoryId(current => current === id ? null : id)}
              onColorChange={handleCategoryColorChange}
              onDelete={handleDeleteCategory}
              onAdd={() => void handleAddCategory("growth")}
            />
            <CategorySettingsEditor
              title="娱乐项目"
              categories={displayEntertainmentCategories}
              newName={newPlayName}
              newColor={newPlayColor}
              editingCategoryId={editingCategoryId}
              savingCategoryId={savingCategoryId}
              enabled={neutralSchemaReady}
              onNewNameChange={setNewPlayName}
              onNewColorChange={setNewPlayColor}
              onToggleColor={id => setEditingCategoryId(current => current === id ? null : id)}
              onColorChange={handleCategoryColorChange}
              onDelete={handleDeleteCategory}
              onAdd={() => void handleAddCategory("entertainment")}
            />
            <CategorySettingsEditor
              title="中性项目"
              categories={displayNeutralCategories}
              newName={newNeutralName}
              newColor={newNeutralColor}
              editingCategoryId={editingCategoryId}
              savingCategoryId={savingCategoryId}
              enabled={neutralSchemaReady}
              onNewNameChange={setNewNeutralName}
              onNewColorChange={setNewNeutralColor}
              onToggleColor={id => setEditingCategoryId(current => current === id ? null : id)}
              onColorChange={handleCategoryColorChange}
              onDelete={handleDeleteCategory}
              onAdd={() => void handleAddCategory("neutral")}
            />
            {catMsg && <p className="mt-3 text-xs text-red-500">{catMsg}</p>}
            </>}

            {settingsTab === "data" && <>
              <TwoFactorSettings onToast={showToast} />
              <section>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Download size={17} className="text-aqua" />
                    <p className="text-sm font-semibold text-slate-300">导出完整备份</p>
                  </div>
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${monthlyBackupReminder.badgeActive ? "border-amber-400/40 bg-amber-400/15 text-amber-300" : "border-emerald-400/35 bg-emerald-400/10 text-emerald-300"}`}>
                    {monthlyBackupReminder.badgeActive ? "本月待备份" : "本月已备份"}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-5 text-slate-500">{monthlyBackupReminder.message}</p>
                <div className="mt-3 flex gap-2">
                  <button disabled={backupBusy !== null} onClick={() => void exportDataBackup()} className="flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-aqua text-sm font-bold text-ink transition hover:brightness-105 disabled:opacity-50"><Download size={16} />{backupBusy === "export" ? "正在导出" : "下载 JSON 备份"}</button>
                  {monthlyBackupReminder.shouldRemind && (
                    <button
                      type="button"
                      onClick={() => {
                        setDismissedBackupMonth(monthlyBackupReminder.currentMonthKey);
                        writeLocal(dismissedBackupMonthStorageKey, monthlyBackupReminder.currentMonthKey);
                      }}
                      className="h-11 shrink-0 rounded-lg border border-line bg-elevated px-3 text-xs font-semibold text-slate-400 hover:text-slate-200"
                    >
                      本月稍后
                    </button>
                  )}
                </div>
              </section>

              <section className="mt-5 border-t border-line pt-4">
                <div className="flex items-center gap-2">
                  <Upload size={17} className="text-sky-400" />
                  <p className="text-sm font-semibold text-slate-300">从备份合并恢复</p>
                </div>
                <p className="mt-2 text-xs leading-5 text-slate-500">只补回缺失账本，不会删除现有记录；同名项目保留当前版本，规则和外观按备份恢复。</p>
                <label className="mt-3 flex h-12 cursor-pointer items-center justify-center gap-2 rounded-lg border border-line bg-elevated text-sm font-semibold text-slate-300 transition hover:border-aqua/50 hover:text-aqua">
                  <Upload size={17} />选择备份文件
                  <input type="file" accept="application/json,.json" className="sr-only" onChange={event => { void selectBackupFile(event.currentTarget.files?.[0] || null); event.currentTarget.value = ""; }} />
                </label>
                {backupPreview && (
                  <div className="mt-3 border-y border-line/70 bg-canvas/40 px-3 py-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400"><FileCheck2 size={16} />备份校验通过</div>
                    <p className="mt-2 text-xs tabular-nums text-slate-500">{formatBusinessDate(backupPreview.exportedAt, "date-slash")} {formatBusinessDate(backupPreview.exportedAt, "time")} · {backupRecordCount(backupPreview)} 条记录 · {backupPreview.data.categories.length} 个项目</p>
                    <button disabled={backupBusy !== null || Boolean(activeTimer)} onClick={() => void restoreDataBackup()} className="mt-3 h-11 w-full rounded-lg bg-sky-500 text-sm font-bold text-white transition hover:brightness-105 disabled:opacity-45">{backupBusy === "restore" ? "正在恢复" : activeTimer ? "结束计时后可恢复" : "合并恢复"}</button>
                  </div>
                )}
                {backupError && <p className="mt-3 rounded-lg border border-coral/25 bg-coral/10 px-3 py-2 text-xs leading-5 text-coral">{backupError}</p>}
              </section>
            </>}
            <button onClick={() => setShowCatModal(false)} className="mt-5 h-11 w-full rounded-lg bg-aqua text-sm font-semibold text-ink">完成</button>
          </div>
        </div>
      )}

      <main className="safe-bottom mx-auto flex min-h-screen w-full max-w-[96rem] flex-col gap-3 overflow-x-hidden px-4 pb-8 pt-[calc(4.6rem+env(safe-area-inset-top))] sm:px-6 lg:min-h-0 lg:gap-3 lg:px-7 lg:pb-3 lg:pt-[3.75rem]">
        {/* ==================== WORKSPACE & CHECKLIST VIEW ==================== */}
        {(activeSection === "workspace" || activeSection === "checklist") && (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-stretch lg:gap-3">
            {/* Desktop Full 3-Dial Command Deck */}
            <section aria-label="生命密度双翼仪" className="deck-hero-card hidden space-y-2 p-3 sm:px-4 lg:col-span-12 lg:block">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg border border-aqua/30 bg-aqua/15 px-2.5 py-0.5 text-xs font-bold tabular-nums text-aqua">
                      Lv.{characterProgress.level}
                    </span>
                    <span className="text-sm font-semibold text-slate-100">{characterProgress.title}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-24 overflow-hidden rounded-full bg-elevated">
                      <div className="h-full rounded-full bg-aqua transition-[width]" style={{ width: `${Math.round(characterProgress.progressRatio * 100)}%` }} />
                    </div>
                    <span className="text-xs tabular-nums text-slate-500">{characterProgress.currentLevelHours}/{characterProgress.nextLevelHours} 有效h</span>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-amber-300">
                    <Flame size={13} />{dailyStreak.currentStreak} 天连胜
                  </span>
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${idleTriggersToday === 0 ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" : "border-coral/30 bg-coral/10 text-coral"}`}>
                    <ShieldCheck size={13} />{idleTriggersToday === 0 ? "今日零闲置" : `自动游玩 ${idleTriggersToday} 次`}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {yesterdayReport.hasAnyActivity && (
                    <button type="button" onClick={() => setYesterdayReportModalOpen(true)} className="inline-flex h-8 items-center gap-1 rounded-xl border border-line bg-elevated px-3 text-xs font-semibold text-slate-300 transition hover:border-amber-400/45 hover:text-amber-300">
                      <Trophy size={13} />昨日 {yesterdayReport.grade} 级
                    </button>
                  )}
                  <button type="button" onClick={() => { setGameHallTab(pendingGameRewardsCount > 0 ? "report" : "dps"); navigateToView("hall"); }} className="relative inline-flex h-8 items-center gap-1.5 rounded-xl border border-aqua/30 bg-aqua/10 px-3 text-xs font-semibold text-aqua transition hover:bg-aqua hover:text-ink">
                    <Gamepad2 size={14} />游戏大厅
                    {pendingGameRewardsCount > 0 && <span className="rounded-full bg-coral px-1.5 py-0.2 text-[10px] font-bold text-white">{pendingGameRewardsCount}</span>}
                  </button>
                </div>
              </div>

              {(() => {
                const liveReserveBonus = activeTimer?.kind === "activity" && liveElapsedSeconds > 0
                  ? (timerPreview.earnedMinimum + timerPreview.earnedMaximum) / 2
                  : 0;
                const liveConsumePenalty = activeTimer?.kind === "entertainment" && liveElapsedSeconds > 0
                  ? entertainmentTimerPreview.chargedMinutes
                  : 0;
                const battleReserve = Math.max(0, todayQuotaFlow.totalReserved + liveReserveBonus);
                const battleConsume = Math.max(0, todayQuotaFlow.spendsDeducted + liveConsumePenalty);
                const battleTotal = battleReserve + battleConsume;
                const rawGrowthPush = battleTotal > 0 ? (battleReserve / battleTotal) * 100 : 50;
                const growthPushPercent = battleReserve > 0 && battleConsume > 0
                  ? Math.min(97.5, Math.max(2.5, rawGrowthPush))
                  : rawGrowthPush;
                const consumePushPercent = battleTotal > 0 ? 100 - growthPushPercent : 50;
                const netToday = battleReserve - battleConsume;
                const isLiveBattle = liveReserveBonus > 0 || liveConsumePenalty > 0;
                const todayGrowthDurationLabel = formatSmartDuration(todayLifeDps.growthHours * 60);
                const todayPlayDurationLabel = formatSmartDuration(todayLifeDps.playHours * 60);

                return (
                  <div className="grid grid-cols-12 gap-3.5 border-t border-line/60 pt-3">
                    {/* Dial 1: Today Life DPS & Rank */}
                    <div className={`col-span-3 flex flex-col justify-between rounded-xl border bg-canvas/45 p-3 ${todayLifeDps.rank.border}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-400">
                            <Gauge size={14} className="text-aqua" />今日 Life DPS
                          </p>
                          <div className="mt-1 flex items-baseline gap-1.5">
                            <span className={`text-3xl font-bold tabular-nums leading-none ${todayLifeDps.rank.tone}`}>
                              {todayLifeDps.lifeDps}
                            </span>
                            <span className="text-xs font-semibold text-slate-400">/ 10</span>
                          </div>
                        </div>
                        <span className={`rounded-lg border px-2 py-0.5 text-xs font-bold ${todayLifeDps.rank.border} ${todayLifeDps.rank.tone}`}>
                          {todayLifeDps.rank.label}
                        </span>
                      </div>
                      <div className="mt-2.5">
                        <div className="flex items-center justify-between text-xs tabular-nums text-slate-500">
                          <span>今日总分 {todayLifeDps.totalLifePoints}（+{todayLifeDps.growthPoints} / +{todayLifeDps.joyPoints}）</span>
                          <span>{todayRankProgress.nextTarget ? `冲刺 ${todayRankProgress.nextTarget}` : "已登顶"}</span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-elevated">
                          <div className="h-full rounded-full bg-aqua transition-[width]" style={{ width: `${Math.round(todayRankProgress.progressRatio * 100)}%` }} />
                        </div>
                      </div>
                    </div>

                    {/* Dial 2: Growth vs Play Tug-of-War Arena (includes live running timer) */}
                    <div className={`col-span-5 flex flex-col justify-between rounded-xl border p-3 ${todayLifeDps.synergyActive ? "border-amber-400/45 bg-amber-400/[0.06]" : "border-line/80 bg-canvas/45"}`}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                            <Flame size={14} className="text-aqua" />今日对抗 · 成长 vs 娱乐
                          </p>
                          {isLiveBattle && (
                            <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${liveConsumePenalty > 0 ? "border-coral/40 bg-coral/15 text-coral" : "border-aqua/40 bg-aqua/15 text-aqua"}`}>
                              <span className="timer-dot h-1.5 w-1.5 rounded-full bg-current" />
                              实时推演
                            </span>
                          )}
                        </div>
                        {todayLifeDps.synergyActive ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-400/15 px-2 py-0.5 text-[11px] font-bold text-amber-300">
                            <Sparkles size={11} />黄金平衡日
                          </span>
                        ) : todayLifeDps.growthDps >= GOAL_DENSITY_TIER2_THRESHOLD ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-400/15 px-2 py-0.5 text-[11px] font-bold text-amber-300">
                            <Sparkles size={11} />日目标满贯 +25%
                          </span>
                        ) : todayLifeDps.growthDps >= GOAL_DENSITY_TIER1_THRESHOLD ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-aqua/40 bg-aqua/15 px-2 py-0.5 text-[11px] font-bold text-aqua">
                            <Sparkles size={11} />高能追加 +18%
                          </span>
                        ) : (
                          <span className="text-[11px] tabular-nums text-slate-500">成长 6.0 / 7.0 提档</span>
                        )}
                      </div>

                      {/* Two camps: Total duration + Avg DPS */}
                      <div className="mt-2 flex items-end justify-between gap-3 tabular-nums">
                        <div className="min-w-0">
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-xs font-bold text-aqua">成长</span>
                            <span className="text-lg font-bold leading-none text-slate-100">{todayGrowthDurationLabel}</span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-400">
                            均 DPS <strong className="font-bold text-aqua">{todayLifeDps.growthDps}</strong> <span className="text-slate-500">/10</span>
                          </p>
                        </div>
                        <div className="min-w-0 text-right">
                          <div className="flex items-baseline justify-end gap-1.5">
                            <span className="text-lg font-bold leading-none text-slate-100">{todayPlayDurationLabel}</span>
                            <span className="text-xs font-bold text-coral">娱乐</span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-400">
                            均 DPS <strong className="font-bold text-coral">{todayLifeDps.joyDps}</strong> <span className="text-slate-500">/10</span>
                          </p>
                        </div>
                      </div>

                      {/* Single Tug-of-War Progress Track: Reserve vs Consume (with live timer) */}
                      <div className="mt-2">
                        <div
                          className="relative flex h-3 w-full overflow-hidden rounded-full border border-line/70 bg-elevated"
                          role="img"
                          aria-label={`今日储备 ${formatSmartDuration(battleReserve)} 对抗 今日消耗 ${formatSmartDuration(battleConsume)}`}
                        >
                          <div
                            className={`h-full transition-[width] duration-300 ${battleTotal > 0 ? "bg-gradient-to-r from-aqua/65 via-aqua to-emerald-300" : "bg-aqua/25"}`}
                            style={{ width: `${growthPushPercent}%` }}
                          />
                          <div
                            className={`h-full transition-[width] duration-300 ${battleTotal > 0 ? "bg-gradient-to-l from-coral/70 via-coral to-rose-400" : "bg-coral/25"}`}
                            style={{ width: `${consumePushPercent}%` }}
                          />
                          {/* 50% balance center line */}
                          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/35" />
                          {/* Clash divider marker */}
                          {battleTotal > 0 && growthPushPercent > 1 && growthPushPercent < 99 && (
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-y-0 w-1 -translate-x-1/2 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
                              style={{ left: `${growthPushPercent}%` }}
                            />
                          )}
                        </div>

                        <div className="mt-1.5 flex items-center justify-between gap-2 text-xs tabular-nums">
                          <span className="inline-flex items-center gap-1 font-semibold text-aqua" title={liveReserveBonus > 0 ? `含当前计时预计 +${formatMinutes(liveReserveBonus)} 分钟` : undefined}>
                            {liveReserveBonus > 0 && <span className="timer-dot h-1.5 w-1.5 rounded-full bg-aqua" />}
                            储备 {battleReserve > 0 ? formatSmartDuration(battleReserve, true) : "0m"}
                          </span>
                          <span
                            title="每日净收支 0.5 倍奖惩（不含周期大盲盒）：次日 00:00 自动按今日净挣额外再赠 0.5 倍，若净耗则额外追扣 0.5 倍"
                            className={`rounded-md border px-2 py-0.5 text-xs font-bold ${
                              netToday > 0.05
                                ? "border-emerald-400/35 bg-emerald-400/12 text-emerald-300"
                                : netToday < -0.05
                                  ? "border-coral/40 bg-coral/15 text-coral"
                                  : "border-line bg-elevated text-slate-400"
                            }`}
                          >
                            {netToday > 0.05
                              ? `净挣 ${formatSmartDuration(netToday, true)} · 明日再赠 ${formatSmartDuration(netToday * 0.5, true)}`
                              : netToday < -0.05
                                ? `净耗 ${formatSmartDuration(netToday)} · 明日追扣 ${formatSmartDuration(netToday * 0.5)}`
                                : "今日收支平衡 0m"}
                          </span>
                          <span className="inline-flex items-center gap-1 font-semibold text-coral" title={liveConsumePenalty > 0 ? `含当前计时预计 -${formatMinutes(liveConsumePenalty)} 分钟` : undefined}>
                            消耗 {battleConsume > 0 ? `-${formatSmartDuration(battleConsume)}` : "0m"}
                            {liveConsumePenalty > 0 && <span className="timer-dot h-1.5 w-1.5 rounded-full bg-coral" />}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Dial 3: Growth-Play Offset Energy Pool */}
                    <div className={`col-span-4 flex flex-col justify-between rounded-xl border p-3 ${totals.balance < 0 ? "border-coral/50 bg-coral/[0.08]" : "border-line/80 bg-canvas/45"}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-400">
                            <Wallet size={14} className={totals.balance < 0 ? "text-coral" : "text-emerald-400"} />成长-娱乐抵消能量池
                          </p>
                          <div className="mt-1 flex items-baseline gap-1.5">
                            <span className={`text-3xl font-bold tabular-nums leading-none ${totals.balance < 0 ? "text-coral" : "text-slate-100"}`}>
                              {energyPoolPoints}
                            </span>
                            <span className="text-xs font-semibold text-slate-400">成长分</span>
                          </div>
                        </div>
                        <span className={`rounded-lg border px-2.5 py-0.5 text-xs font-semibold tabular-nums ${totals.balance < 0 ? "border-coral/40 bg-coral/15 text-coral" : "border-line bg-elevated/80 text-slate-200"}`}>
                          {totals.balance < 0 ? "红债透支" : `≈ ${formatHoursOneDecimal(totals.balance)}`}
                        </span>
                      </div>
                      {totals.balance < 0 ? (
                        <p className="mt-2.5 text-xs font-semibold text-coral">
                          已透支 {formatSmartDuration(Math.abs(totals.balance))}，需专注成长还清赤字！
                        </p>
                      ) : (
                        <div className="mt-2.5 grid grid-cols-3 gap-2 text-center text-xs tabular-nums">
                          <div className="rounded-lg bg-elevated/70 px-2 py-1.5">
                            <p className="text-[11px] text-slate-500">极致 10分</p>
                            <p className="mt-0.5 font-bold text-emerald-400">{playPower.highJoyHours}h</p>
                          </div>
                          <div className="rounded-lg bg-elevated/70 px-2 py-1.5">
                            <p className="text-[11px] text-slate-500">常规 5分</p>
                            <p className="mt-0.5 font-semibold text-slate-200">{playPower.normalJoyHours}h</p>
                          </div>
                          <div className="rounded-lg bg-elevated/70 px-2 py-1.5">
                            <p className="text-[11px] text-slate-500">刷手机 2分</p>
                            <p className="mt-0.5 font-bold text-coral">{playPower.junkJoyHours}h</p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </section>

            {/* Mobile Compact Hero Card (Streamlined 1-card summary on mobile Workspace) */}
            {activeSection === "workspace" && (() => {
              const liveReserveBonus = activeTimer?.kind === "activity" && liveElapsedSeconds > 0
                ? (timerPreview.earnedMinimum + timerPreview.earnedMaximum) / 2
                : 0;
              const liveConsumePenalty = activeTimer?.kind === "entertainment" && liveElapsedSeconds > 0
                ? entertainmentTimerPreview.chargedMinutes
                : 0;
              const battleReserve = Math.max(0, todayQuotaFlow.totalReserved + liveReserveBonus);
              const battleConsume = Math.max(0, todayQuotaFlow.spendsDeducted + liveConsumePenalty);
              const battleTotal = battleReserve + battleConsume;
              const rawGrowthPush = battleTotal > 0 ? (battleReserve / battleTotal) * 100 : 50;
              const growthPushPercent = battleReserve > 0 && battleConsume > 0
                ? Math.min(97.5, Math.max(2.5, rawGrowthPush))
                : rawGrowthPush;
              const consumePushPercent = battleTotal > 0 ? 100 - growthPushPercent : 50;
              const netToday = battleReserve - battleConsume;

              return (
                <section aria-label="今日生命密度摘要" className="deck-hero-card space-y-3 p-4 lg:hidden">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                      <span className={`text-3xl font-bold tabular-nums leading-none ${todayLifeDps.rank.tone}`}>
                        {todayLifeDps.lifeDps}
                      </span>
                      <span className="text-xs text-slate-400">/10</span>
                      <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${todayLifeDps.rank.border} ${todayLifeDps.rank.tone}`}>
                        {todayLifeDps.rank.shortLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold">
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 tabular-nums text-amber-300">
                        <Flame size={11} />{dailyStreak.currentStreak}天
                      </span>
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 tabular-nums ${totals.balance < 0 ? "border-coral/40 bg-coral/15 text-coral" : "border-aqua/30 bg-aqua/10 text-aqua"}`}>
                        <Wallet size={11} />{formatHoursOneDecimal(totals.balance, true)}
                      </span>
                    </div>
                  </div>

                  {/* Mobile Compact Tug-of-War */}
                  <div className="rounded-xl bg-canvas/45 px-3 py-2.5">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="font-semibold text-aqua">
                        成长 {formatSmartDuration(todayLifeDps.growthHours * 60)} · {todayLifeDps.growthDps}/10
                      </span>
                      <span className="font-semibold text-coral">
                        {todayLifeDps.joyDps}/10 · {formatSmartDuration(todayLifeDps.playHours * 60)} 娱乐
                      </span>
                    </div>
                    <div className="relative mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-elevated">
                      <div className={`h-full transition-[width] duration-300 ${battleTotal > 0 ? "bg-aqua" : "bg-aqua/25"}`} style={{ width: `${growthPushPercent}%` }} />
                      <div className={`h-full transition-[width] duration-300 ${battleTotal > 0 ? "bg-coral" : "bg-coral/25"}`} style={{ width: `${consumePushPercent}%` }} />
                      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/35" />
                      {battleTotal > 0 && growthPushPercent > 1 && growthPushPercent < 99 && (
                        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white" style={{ left: `${growthPushPercent}%` }} />
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums">
                      <span className="inline-flex items-center gap-1 text-aqua">
                        {liveReserveBonus > 0 && <span className="timer-dot h-1.5 w-1.5 rounded-full bg-aqua" />}
                        储备 {battleReserve > 0 ? formatSmartDuration(battleReserve, true) : "0m"}
                      </span>
                      <span className={`font-bold ${netToday > 0.05 ? "text-emerald-300" : netToday < -0.05 ? "text-coral" : "text-slate-400"}`}>
                        {netToday > 0.05
                          ? `净挣 ${formatSmartDuration(netToday, true)} · 赠${formatSmartDuration(netToday * 0.5, true)}`
                          : netToday < -0.05
                            ? `净耗 ${formatSmartDuration(netToday)} · 扣${formatSmartDuration(netToday * 0.5)}`
                            : "平衡 0m"}
                      </span>
                      <span className="inline-flex items-center gap-1 text-coral">
                        消耗 {battleConsume > 0 ? `-${formatSmartDuration(battleConsume)}` : "0m"}
                        {liveConsumePenalty > 0 && <span className="timer-dot h-1.5 w-1.5 rounded-full bg-coral" />}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span className="tabular-nums">
                      极乐10分 <strong className="text-emerald-400">{playPower.highJoyHours}h</strong> · 刷手机2分 <strong className="text-coral">{playPower.junkJoyHours}h</strong>
                    </span>
                    {yesterdayReport.hasAnyActivity && (
                      <button type="button" onClick={() => setYesterdayReportModalOpen(true)} className="inline-flex items-center gap-1 rounded-lg border border-line bg-elevated px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                        <Trophy size={11} />昨日 {yesterdayReport.grade} 级
                      </button>
                    )}
                  </div>
                </section>
              );
            })()}

            {/* Left Column (Desktop 5 cols | Mobile Workspace Tab): Idle Supervision + Unified 3-in-1 Timer Console + Quota */}
            <div className={`${activeSection === "checklist" ? "hidden lg:flex" : "flex"} min-w-0 flex-col gap-3 lg:col-span-5`}>
              {!activeTimer && initialSyncDone && timerSchemaReady && (
                <div>
                  {idleSupervisionEnabled ? (
                    <div
                      role="status"
                      aria-live="polite"
                      className={`rounded-2xl border px-4 py-3.5 shadow-soft transition-colors ${
                        idleSupervision.remainingSeconds <= 15
                          ? "border-coral/40 bg-coral/[0.09]"
                          : "border-amber-400/35 bg-amber-400/[0.07]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className={`flex items-center gap-2 ${idleSupervision.remainingSeconds <= 15 ? "text-coral" : "text-amber-400"}`}>
                            <span className="timer-dot h-2.5 w-2.5 shrink-0 rounded-full bg-current" />
                            <p className="text-sm font-semibold">闲置督促中</p>
                          </div>
                          <p className="mt-1 text-xs text-slate-400">启动任意计时即可解除</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5">
                          <div className="text-right">
                            <p className={`text-2xl font-bold tabular-nums leading-none ${idleSupervision.remainingSeconds <= 15 ? "text-coral" : "text-slate-100"}`}>
                              {formatCountdownSeconds(idleSupervision.remainingSeconds)}
                            </p>
                            <p className="mt-1 text-[10px] text-slate-500">后自动游玩</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleIdleSupervisionToggle(false)}
                            className="h-8 rounded-xl border border-line bg-elevated px-2.5 text-xs font-semibold text-slate-300 transition hover:border-slate-500 hover:text-slate-100"
                          >
                            暂停
                          </button>
                        </div>
                      </div>
                      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-elevated">
                        <div
                          className={`h-full rounded-full transition-[width] duration-300 ${
                            idleSupervision.remainingSeconds <= 15 ? "bg-coral" : "bg-amber-400"
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, idleSupervision.progressRatio * 100))}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-3 rounded-2xl border border-line/80 bg-panel/90 px-4 py-3 shadow-soft">
                      <div className="flex min-w-0 items-center gap-2 text-slate-400">
                        <ShieldAlert size={16} className="shrink-0 text-slate-500" />
                        <p className="truncate text-xs font-semibold">闲置自动游玩已暂停</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleIdleSupervisionToggle(true)}
                        className="h-8 shrink-0 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 text-xs font-semibold text-amber-400 transition hover:bg-amber-400 hover:text-ink"
                      >
                        开启督促
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Unified 3-in-1 Timer Console */}
              <section id="timer-section" className="surface-card scroll-mt-24 p-3 sm:p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className={`flex h-8 w-8 items-center justify-center rounded-xl border ${
                      (activeTimer?.kind ?? timerConsoleTab) === "entertainment"
                        ? "border-coral/30 bg-coral/15 text-coral"
                        : (activeTimer?.kind ?? timerConsoleTab) === "neutral"
                          ? "border-indigo-400/30 bg-indigo-400/15 text-indigo-300"
                          : "border-aqua/30 bg-aqua/15 text-aqua"
                    }`}>
                      {(activeTimer?.kind ?? timerConsoleTab) === "entertainment" ? <Bike size={17} /> : (activeTimer?.kind ?? timerConsoleTab) === "neutral" ? <Clock3 size={17} /> : <TreePine size={17} />}
                    </span>
                    <div className="flex items-baseline gap-2">
                      <h2 className="text-sm font-semibold text-slate-100">计时指挥舱</h2>
                      <p className="text-[11px] text-slate-500">
                        {activeTimer ? "运行中" : "一键开启实时记录"}
                      </p>
                    </div>
                  </div>
                  {!activeTimer && (
                    <div role="tablist" aria-label="计时模式切换" className="grid grid-cols-3 gap-1 rounded-xl bg-elevated p-1 text-xs font-semibold">
                      {([
                        { key: "activity" as const, label: "成长", activeCls: "bg-panel text-aqua shadow-soft" },
                        { key: "entertainment" as const, label: "游玩", activeCls: "bg-panel text-coral shadow-soft" },
                        { key: "neutral" as const, label: "中性", activeCls: "bg-panel text-indigo-300 shadow-soft" },
                      ]).map(tab => (
                        <button
                          key={tab.key}
                          type="button"
                          role="tab"
                          aria-selected={timerConsoleTab === tab.key}
                          onClick={() => setTimerConsoleTab(tab.key)}
                          className={`rounded-lg px-2.5 py-1.5 transition ${timerConsoleTab === tab.key ? tab.activeCls : "text-slate-500 hover:text-slate-200"}`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-2.5">
                  {/* Growth Timer Active OR Selected */}
                  {(activeTimer ? activeTimer.kind === "activity" : timerConsoleTab === "activity") && (
                    activeTimer?.kind === "activity" ? (
                      <div className="timer-running flex flex-col gap-2.5 rounded-xl border border-aqua/40 bg-aqua/[0.07] p-3">
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-aqua">
                              <span className="timer-dot h-2.5 w-2.5 shrink-0 rounded-full bg-aqua" />
                              <p className="truncate text-sm font-bold">{activeTimer.category}</p>
                            </div>
                            <p className="mt-1 text-xs text-slate-500">{formatBusinessDate(activeTimer.started_at, "time-seconds")} 开始</p>
                          </div>
                          <div className="text-right">
                            <p className="text-2xl font-bold tabular-nums text-slate-100 sm:text-3xl">{formatElapsed(liveElapsedSeconds)}</p>
                            <p className="mt-0.5 text-xs tabular-nums text-slate-500">{formatMinutes(liveElapsedSeconds / 60)} 分钟</p>
                          </div>
                        </div>
                        <div className="rounded-xl border border-aqua/25 bg-canvas/50 px-3 py-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-aqua">
                              心流连击：{flowBoostedRange.flow.name}
                              {flowBoostedRange.flow.floorBoost > 0 && `（保底 +${Math.round(flowBoostedRange.flow.floorBoost * 100)}%）`}
                            </span>
                            <span className="tabular-nums text-slate-400">
                              {flowBoostedRange.flow.nextStageSeconds
                                ? `再专注 ${Math.ceil((flowBoostedRange.flow.nextStageSeconds - liveElapsedSeconds) / 60)} 分进「${flowBoostedRange.flow.nextStageName}」`
                                : "已达巅峰保底"}
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center justify-between border-t border-line/50 pt-1.5 text-[11px]">
                            <span className="tabular-nums text-slate-400">实时产出密度 <strong className="text-aqua">{focusScore.toFixed(1)} /10</strong></span>
                            <span className={`font-semibold tabular-nums ${liveQualityCritChance >= 0.18 ? "text-amber-300" : liveQualityCritChance > 0 ? "text-aqua" : "text-slate-500"}`}>
                              UR暴击率 {Math.round(liveQualityCritChance * 100)}%
                            </span>
                          </div>
                        </div>
                        <FocusScoreControl value={focusScore} onChange={score => updateTimerScore("activity", score)} />
                        <div className="grid grid-cols-3 divide-x divide-line rounded-xl border border-line bg-canvas/45 p-2.5 text-center text-sm">
                          <Metric label="分钟" value={formatMinutes(liveElapsedSeconds / 60)} />
                          <Metric label="积分" value={timerPreview.points.toFixed(1)} />
                          <Metric compact label="奖池(分钟)" value={formatRewardRange(timerPreview.earnedMinimum, timerPreview.earnedMaximum)} />
                        </div>
                        <input
                          type="text"
                          maxLength={200}
                          value={timerNote}
                          onChange={e => setTimerNote(e.target.value)}
                          placeholder="一句话复盘备注（选填，如：进入心流/完成复盘）"
                          aria-label="本次成长一句话复盘备注"
                          className="h-8 w-full rounded-lg border border-line/80 bg-canvas/70 px-3 text-xs text-slate-200 outline-none placeholder:text-slate-500 focus:border-aqua"
                        />
                        <button disabled={timerAction !== null} onClick={finishActivityTimer} className="primary-button">
                          <Gift size={18} />{timerAction === "finishing" ? "正在开奖..." : "开奖"}
                        </button>
                      </div>
                    ) : growthCategories.length === 0 ? (
                      <button onClick={() => setShowCatModal(true)} className="flex h-16 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-elevated text-sm font-semibold text-slate-400 transition hover:border-aqua hover:text-aqua"><Plus size={18} />添加成长项目</button>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="开始成长时间">
                        {growthCategories.map(c => (
                          <button
                            key={c.id}
                            disabled={activeTimer !== null || timerAction !== null}
                            onClick={() => void startTimer("activity", c.name)}
                            className="group flex min-h-14 min-w-0 items-center gap-3 rounded-xl border border-line/80 bg-elevated/70 px-3.5 text-left transition hover:border-aqua/50 hover:bg-elevated active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink shadow-sm" style={{ backgroundColor: c.color }}><Play size={14} fill="currentColor" /></span>
                            <span className="min-w-0 truncate text-sm font-semibold text-slate-100">{c.name}</span>
                          </button>
                        ))}
                      </div>
                    )
                  )}

                  {/* Entertainment Timer Active OR Selected */}
                  {(activeTimer ? activeTimer.kind === "entertainment" : timerConsoleTab === "entertainment") && (
                    <div className="space-y-2.5">
                      {activeTimer?.kind === "entertainment" ? (
                        <div className="timer-running flex flex-col gap-2.5 rounded-xl border border-coral/40 bg-coral/[0.07] p-3">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2 text-coral">
                                <span className="timer-dot h-2.5 w-2.5 rounded-full bg-coral" />
                                <p className="text-sm font-bold">{activeTimer.category || "游玩计时"}</p>
                                {isAutoStartedPlay && (
                                  <span className="rounded-full border border-coral/35 bg-coral/15 px-2 py-0.5 text-[11px] font-semibold leading-none text-coral">闲置自动启动</span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-slate-500">{formatBusinessDate(activeTimer.started_at, "time-seconds")} 开始 · 密度 {entertainmentTimerPreview.dps} /10</p>
                            </div>
                            <div className="text-right">
                              <p className="text-2xl font-bold tabular-nums text-slate-100 sm:text-3xl">{formatElapsed(liveElapsedSeconds)}</p>
                              <p className={`mt-0.5 text-xs tabular-nums ${totals.balance - entertainmentTimerPreview.chargedMinutes < 0 ? "text-coral" : "text-slate-500"}`}>预计剩余 {formatHoursOneDecimal(totals.balance - entertainmentTimerPreview.chargedMinutes)}</p>
                            </div>
                          </div>
                          {entertainmentScore <= 4 && (
                            <p className="rounded-xl border border-coral/40 bg-coral/15 px-3 py-1.5 text-xs font-semibold text-coral">
                              低能娱乐垃圾税生效中（+{formatMinutes(entertainmentTimerPreview.adjustmentPercent)}% 扣时）· 请切回成长或高质量娱乐！
                            </p>
                          )}
                          <EntertainmentScoreControl value={entertainmentScore} onChange={score => updateTimerScore("entertainment", score)} maximumAdjustmentPercent={entertainmentAdjustmentPercent} />
                          <div className="grid grid-cols-4 divide-x divide-line rounded-xl border border-line bg-canvas/45 p-2.5 text-center text-sm">
                            <Metric compact label="娱乐分" value={`+${entertainmentTimerPreview.joyPoints}`} />
                            <Metric compact label="真实分" value={formatMinutes(entertainmentTimerPreview.actualMinutes)} />
                            <Metric compact label="奖惩" value={formatSignedPercent(entertainmentTimerPreview.adjustmentPercent)} />
                            <Metric compact label="抵消" value={formatMinutes(entertainmentTimerPreview.chargedMinutes)} />
                          </div>
                          <input
                            type="text"
                            maxLength={200}
                            value={timerNote}
                            onChange={e => setTimerNote(e.target.value)}
                            placeholder="一句话体验备注（选填，如：超解压/熬夜刷屏后悔）"
                            aria-label="本次游玩一句话体验备注"
                            className="h-8 w-full rounded-lg border border-line/80 bg-canvas/70 px-3 text-xs text-slate-200 outline-none placeholder:text-slate-500 focus:border-coral/70"
                          />
                          <button disabled={timerAction !== null} onClick={finishEntertainmentTimer} className="flex h-[2.65rem] w-full items-center justify-center gap-2 rounded-xl border border-coral/40 bg-coral font-bold text-white transition hover:bg-[#ff8978] active:scale-[0.985] disabled:cursor-wait disabled:opacity-60"><CircleStop size={17} />{timerAction === "finishing" ? "正在买单..." : "买单"}</button>
                        </div>
                      ) : (
                        <>
                          {/* High-Score Joy Menu Feedback Loop */}
                          <div className="rounded-xl border border-emerald-400/25 bg-emerald-400/[0.06] px-3 py-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300">
                                <Sparkles size={12} />高分快乐优先菜单
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setRequestedChecklistCat("joy");
                                  if (window.innerWidth < 1024) navigateToView("checklist");
                                }}
                                className="text-[11px] font-semibold text-aqua hover:underline"
                              >
                                {openJoyChecklistItems.length > 0 ? `管理快乐清单 (${openJoyChecklistItems.length})` : "+ 去记 8 分爽事"}
                              </button>
                            </div>
                            {openJoyChecklistItems.length > 0 || highScoreJoyCategories.length > 0 ? (
                              <div className="mt-2 flex flex-wrap gap-1.5">
                                {openJoyChecklistItems.slice(0, 4).map(item => (
                                  <button
                                    key={`joy-item-${item.id}`}
                                    type="button"
                                    disabled={activeTimer !== null || timerAction !== null}
                                    onClick={() => void startTimer("entertainment", item.title.slice(0, 20))}
                                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-400/15 px-2 py-1 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-400 hover:text-ink disabled:opacity-40"
                                  >
                                    <Play size={10} fill="currentColor" />{item.title}
                                  </button>
                                ))}
                                {highScoreJoyCategories.map(row => (
                                  <button
                                    key={`joy-top-${row.name}`}
                                    type="button"
                                    disabled={activeTimer !== null || timerAction !== null}
                                    onClick={() => void startTimer("entertainment", row.name)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-aqua/30 bg-canvas/60 px-2 py-1 text-xs font-semibold text-slate-200 transition hover:border-aqua hover:text-aqua disabled:opacity-40"
                                  >
                                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: row.color }} />
                                    {row.name}
                                    <span className="text-[10px] tabular-nums text-emerald-300">{row.avgDps}分</span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <p className="mt-1 text-[11px] text-slate-400">
                                记下 3 件能带来 7–10 分快乐的活动，放松时一键点选，少顺手刷 4 分推荐流。
                              </p>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="开始游玩时间">
                            {displayEntertainmentCategories.map(category => (
                              <button
                                key={category.id}
                                disabled={activeTimer !== null || timerAction !== null}
                                onClick={() => void startTimer("entertainment", category.name)}
                                className="group flex min-h-14 min-w-0 items-center gap-3 rounded-xl border border-line/80 bg-elevated/70 px-3.5 text-left transition hover:border-coral/55 hover:bg-elevated active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white shadow-sm" style={{ backgroundColor: category.color }}>
                                  <Play size={14} fill="currentColor" />
                                </span>
                                <span className="min-w-0 truncate text-sm font-semibold text-slate-100">{category.name}</span>
                              </button>
                            ))}
                          </div>
                          <details className="group/spend border-t border-line/70 pt-1">
                            <summary className="flex h-10 cursor-pointer list-none items-center justify-between text-xs font-semibold text-slate-400 transition hover:text-slate-100"><span>补记游玩时间</span><ChevronDown className="transition-transform group-open/spend:rotate-180" size={16} /></summary>
                            <div className="flex flex-col gap-3.5 pt-3">
                              <select
                                aria-label="补记娱乐分类"
                                value={selectedSpendCategory}
                                onChange={e => setSelectedSpendCategory(e.target.value)}
                                className="h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-slate-100 outline-none focus:border-coral/70"
                              >
                                {displayEntertainmentCategories.map(category => (
                                  <option key={category.id} value={category.name}>{category.name}</option>
                                ))}
                                <option value="">其他游玩</option>
                              </select>
                              <div className="relative min-w-0">
                                <input className="h-12 w-full rounded-xl border border-line bg-canvas px-4 pr-14 text-base text-slate-100 outline-none placeholder:text-slate-600 focus:border-coral/70" inputMode="numeric" placeholder="分钟数" value={spendMinutes} onChange={e => setSpendMinutes(e.target.value)} />
                                <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xs text-slate-500">分钟</span>
                              </div>
                              <EntertainmentScoreControl value={entertainmentScore} onChange={setEntertainmentScore} maximumAdjustmentPercent={entertainmentAdjustmentPercent} />
                              <div className="grid grid-cols-4 divide-x divide-line rounded-xl border border-line bg-canvas/45 p-2.5 text-center text-sm">
                                <Metric compact label="娱乐分" value={`+${manualEntertainmentPreview.joyPoints}`} />
                                <Metric compact label="真实分" value={formatMinutes(manualEntertainmentPreview.actualMinutes)} />
                                <Metric compact label="奖惩" value={formatSignedPercent(manualEntertainmentPreview.adjustmentPercent)} />
                                <Metric compact label="抵消" value={formatMinutes(manualEntertainmentPreview.chargedMinutes)} />
                              </div>
                              <button disabled={saving !== null} onClick={addSpend} className="h-12 w-full rounded-xl border border-coral/35 bg-coral/15 px-5 text-sm font-bold text-coral transition hover:bg-coral hover:text-white active:scale-[0.98] disabled:cursor-wait disabled:opacity-60">{saving === "spend" ? "保存中" : "确认体验并保存"}</button>
                            </div>
                          </details>
                        </>
                      )}
                    </div>
                  )}

                  {/* Neutral Timer Active OR Selected */}
                  {(activeTimer ? activeTimer.kind === "neutral" : timerConsoleTab === "neutral") && (
                    <div className="space-y-3">
                      {!neutralSchemaReady && <p className="rounded-xl border border-coral/30 bg-coral/10 px-3 py-2 text-xs leading-5 text-coral">完成数据库升级后即可开始中性计时</p>}
                      {activeTimer?.kind === "neutral" ? (
                        <div className="timer-running flex flex-col gap-4 rounded-xl border p-4 sm:p-5" style={{ borderColor: `${colorByCat(activeTimer.category || "中性")}55`, backgroundColor: `${colorByCat(activeTimer.category || "中性")}12` }}>
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <div className="flex items-center gap-2" style={{ color: colorByCat(activeTimer.category || "中性") }}><span className="timer-dot h-2.5 w-2.5 rounded-full bg-current" /><p className="text-sm font-bold">{activeTimer.category}</p></div>
                              <p className="mt-1.5 text-xs text-slate-500">{formatBusinessDate(activeTimer.started_at, "time-seconds")} 开始</p>
                            </div>
                            <div className="text-right">
                              <p className="text-3xl font-bold tabular-nums text-slate-100">{formatElapsed(liveElapsedSeconds)}</p>
                              <p className="mt-1 text-xs text-slate-500">余额影响 0 分钟</p>
                            </div>
                          </div>
                          <button disabled={timerAction !== null} onClick={finishNeutralTimer} className="flex h-[3.35rem] w-full items-center justify-center gap-2 rounded-xl font-bold text-white transition hover:brightness-110 active:scale-[0.985] disabled:cursor-wait disabled:opacity-60" style={{ backgroundColor: colorByCat(activeTimer.category || "中性") }}><CircleStop size={19} />{timerAction === "finishing" ? "正在保存..." : "结束并保存"}</button>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="开始中性时间">
                          {displayNeutralCategories.map(category => (
                            <button key={category.id} disabled={!neutralSchemaReady || activeTimer !== null || timerAction !== null} onClick={() => { setSelectedNeutralCat(category.name); void startTimer("neutral", category.name, false); }} className="group flex min-h-14 min-w-0 items-center gap-3 rounded-xl border border-line/80 bg-elevated/70 px-3.5 text-left transition hover:border-indigo-400/50 hover:bg-elevated active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-40">
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white shadow-sm" style={{ backgroundColor: category.color }}><Play size={14} fill="currentColor" /></span>
                              <span className="min-w-0 truncate text-sm font-semibold text-slate-100">{category.name}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </section>

              <QuotaPanel
                balance={totals.balance}
                interestEarned={totals.interestEarned}
                interestEarnedToday={totals.interestEarnedToday}
                timeInterestAnnualRate={currentTimeInterestAnnualRate}
                quotaSupportDays={quotaSupportDays}
                todayPoints={displayTodayPoints}
                estimatedGrowthPointsPerHour={estimatedGrowthPointsPerHour}
                goals={goalProgress}
                todayFlow={todayQuotaFlow}
                onExplain={setMetricExplanation}
              />
            </div>

            {/* Right Column (Desktop 7 cols | Mobile Dedicated Tasks Tab): Hero Focus & Bounty Checklist */}
            <section
              id="checklist-section"
              className={`${activeSection === "workspace" ? "hidden lg:block" : "block"} surface-card subtle-scroll min-w-0 scroll-mt-24 p-3.5 sm:p-4 lg:col-span-7 lg:max-h-[calc(100dvh-14.8rem)] lg:overflow-y-auto`}
            >
              {userId && (
                <LifeChecklist
                  key={userId}
                  userId={userId}
                  categories={growthCategories}
                  timerBusy={Boolean(activeTimer || timerAction || saving)}
                  claimedEventKeys={claimedGameEventKeys}
                  requestedCategory={requestedChecklistCat}
                  onItemsChange={setChecklistItems}
                  onCompleteItem={item => handleChecklistItemCompleted(item)}
                  onStart={async (kind, category) => {
                    const started = Boolean(await startTimer(kind, category, false));
                    if (started) navigateToView("workspace");
                    return started;
                  }}
                />
              )}
            </section>
          </div>
        )}

        {/* ==================== GAME HALL VIEW ==================== */}
        {activeSection === "hall" && (
          <div className="mx-auto w-full max-w-[1400px]">
            <GameHall
              activeTab={gameHallTab}
              onTabChange={setGameHallTab}
              gameSchemaReady={gameSchemaReady}
              balanceMinutes={totals.balance}
              character={characterProgress}
              skills={skillTree}
              streak={dailyStreak}
              claimedEventKeys={claimedGameEventKeys}
              gameLedgerEvents={gameLedgerEvents}
              dailyNetHistory={dailyNetHistory}
              yesterdayReport={yesterdayReport}
              yesterdayLifeDps={yesterdayLifeDps}
              monthlySeason={monthlySeason}
              pastMonthlySeasons={pastMonthlySeasons}
              personalRecords={personalRecords}
              growthLeaderboard={dpsRankings.growthLeaderboard}
              joyLeaderboard={dpsRankings.joyLeaderboard}
              idleTriggersToday={idleTriggersToday}
              busyKey={gameBusyKey}
              onClaimZeroIdle={handleClaimZeroIdle}
            />
          </div>
        )}

        {/* ==================== TIMELINE & DATA INSIGHTS VIEW ==================== */}
        {(activeSection === "timeline" || activeSection === "data") && (
          <div className="space-y-4">
            {/* Mobile Sub-tab Switcher for Review Hub */}
            <div role="tablist" aria-label="复盘子视图" className="grid grid-cols-3 gap-1 rounded-2xl border border-line/80 bg-elevated/85 p-1 text-xs font-semibold lg:hidden">
              {([
                { key: "timeline" as const, label: "时间轨迹" },
                { key: "data" as const, label: "数据看板" },
                { key: "goals" as const, label: "目标奖励" },
              ]).map(tab => (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={mobileReviewTab === tab.key}
                  onClick={() => {
                    setMobileReviewTab(tab.key);
                    if (tab.key === "data") setActiveSection("data");
                    else setActiveSection("timeline");
                  }}
                  className={`h-9 rounded-xl transition ${mobileReviewTab === tab.key ? "bg-panel text-aqua shadow-soft" : "text-slate-400 hover:text-slate-100"}`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Desktop Timeline + Goals Grid | Mobile Timeline or Goals */}
            <div className={`${activeSection === "data" ? "hidden" : "grid"} grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.65fr)] lg:gap-5`}>
              <div className={`${mobileReviewTab === "timeline" ? "block" : "hidden lg:block"} min-w-0`}>
                <Panel id="timeline-section" className="scroll-mt-24" title="时间轨迹" icon={<Route size={20} />}>
                  <DailyTimelineView
                    date={timelineToday}
                    dayLabel="今天"
                    spans={timelineSpans}
                    rewards={todayRewards}
                    itemById={timelineItemById}
                    nowMs={timerNow}
                    expandedId={expandedTimelineId}
                    onToggle={id => setExpandedTimelineId(current => current === id ? null : id)}
                    onDelete={deleteItem}
                    deletingId={deletingId}
                    rewardRateMin={rewardRateMin}
                    rewardRateMax={rewardRateMax}
                  />

                  <details className="group/day border-t border-line/80 pt-1">
                    <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-2 text-left transition hover:bg-elevated/70">
                      <div>
                        <p className="font-semibold text-slate-200">昨天</p>
                        <p className="mt-1 text-xs tabular-nums text-slate-500">{formatBusinessDate(timelineYesterday, "month-day")}</p>
                      </div>
                      <div className="flex items-center gap-3 text-right">
                        <div className="text-xs leading-5 text-slate-400">
                          <p className="flex items-baseline justify-end gap-1"><span>成长</span><TimelineDurationAmount seconds={yesterdayTimelineSummary.growthSeconds} /></p>
                          <p className="flex items-baseline justify-end gap-1"><span>游玩</span><TimelineDurationAmount seconds={yesterdayTimelineSummary.playSeconds} /></p>
                          {yesterdayTimelineSummary.neutralSeconds > 0 && <p className="flex items-baseline justify-end gap-1"><span>中性</span><TimelineDurationAmount seconds={yesterdayTimelineSummary.neutralSeconds} /></p>}
                        </div>
                        <ChevronDown size={18} className="text-slate-500 transition-transform group-open/day:rotate-180" />
                      </div>
                    </summary>
                    <div className="pt-4">
                      <DailyTimelineView
                        date={timelineYesterday}
                        dayLabel="昨天"
                        spans={timelineSpans}
                        rewards={yesterdayRewards}
                        itemById={timelineItemById}
                        nowMs={timerNow}
                        expandedId={expandedTimelineId}
                        onToggle={id => setExpandedTimelineId(current => current === id ? null : id)}
                        onDelete={deleteItem}
                        deletingId={deletingId}
                        rewardRateMin={rewardRateMin}
                        rewardRateMax={rewardRateMax}
                        hideHeader
                      />
                    </div>
                  </details>

                  {olderHistory.length > 0 && selectedHistoricalDay && (
                    <details className="group/older border-t border-line/80 pt-1">
                      <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-2 text-left transition hover:bg-elevated/70">
                        <div>
                          <p className="font-semibold text-slate-200">历史回看</p>
                          <p className="mt-1 text-xs tabular-nums text-slate-500">{formatBusinessDate(selectedHistoricalDay, "month-day")} · 选择日期查看当日轨迹</p>
                        </div>
                        <ChevronDown size={18} className="shrink-0 text-slate-500 transition-transform group-open/older:rotate-180" />
                      </summary>
                      <div className="pt-4">
                        <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-elevated/45 p-2">
                          <button
                            type="button"
                            aria-label="查看前一天"
                            title="前一天"
                            disabled={selectedHistoricalDate <= historicalDateMin}
                            onClick={() => shiftHistoricalDate(-1)}
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-slate-300 transition hover:border-aqua/45 hover:text-aqua disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <ChevronLeft size={19} />
                          </button>
                          <HistoricalDatePicker
                            value={selectedHistoricalDate}
                            min={historicalDateMin}
                            max={historicalDateMax}
                            goldenDates={goldenBalanceDates}
                            onChange={chooseHistoricalDate}
                          />
                          <button
                            type="button"
                            aria-label="查看后一天"
                            title="后一天"
                            disabled={selectedHistoricalDate >= historicalDateMax}
                            onClick={() => shiftHistoricalDate(1)}
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-slate-300 transition hover:border-aqua/45 hover:text-aqua disabled:cursor-not-allowed disabled:opacity-30"
                          >
                            <ChevronRight size={19} />
                          </button>
                        </div>
                        {(() => {
                          const dayDps = dailyLifeDpsMap.get(selectedHistoricalDate);
                          if (!dayDps || dayDps.totalActiveHours <= 0) return null;
                          return (
                            <div className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${dayDps.synergyActive ? "border-amber-400/45 bg-amber-400/[0.08]" : "border-line/70 bg-elevated/40"}`}>
                              <span className="tabular-nums text-slate-300">
                                当日密度 <strong className={dayDps.rank.tone}>{dayDps.lifeDps} /10（{dayDps.rank.shortLabel}）</strong>
                                {" · "}成长 <span className="text-aqua">{dayDps.growthDps}</span> / 娱乐 <span className="text-coral">{dayDps.joyDps}</span>
                              </span>
                              {dayDps.synergyActive && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/45 bg-amber-400/20 px-2 py-0.5 text-[11px] font-bold text-amber-200">
                                  <Sparkles size={11} />✦ 黄金平衡日
                                </span>
                              )}
                            </div>
                          );
                        })()}
                        <div className="pt-4">
                          <DailyTimelineView
                            date={selectedHistoricalDay}
                            dayLabel={["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][businessDateParts(selectedHistoricalDay).weekday]}
                            spans={timelineSpans}
                            rewards={selectedHistoricalRewards}
                            itemById={timelineItemById}
                            nowMs={timerNow}
                            expandedId={expandedTimelineId}
                            onToggle={id => setExpandedTimelineId(current => current === id ? null : id)}
                            onDelete={deleteItem}
                            deletingId={deletingId}
                            rewardRateMin={rewardRateMin}
                            rewardRateMax={rewardRateMax}
                          />
                        </div>
                      </div>
                    </details>
                  )}
                </Panel>
              </div>

              <div className={`${mobileReviewTab === "goals" ? "block" : "hidden lg:block"} min-w-0`}>
                <Panel title="周期双维目标奖励" icon={<Gift size={20} />}>
                  <p className="-mt-1 rounded-xl border border-aqua/25 bg-aqua/[0.06] px-3 py-2 text-xs leading-5 text-slate-300">
                    达成周期积分拿基础体量奖；若本轮成长密度达 <strong className="text-aqua">≥{GOAL_DENSITY_TIER1_THRESHOLD}.0</strong> 或 <strong className="text-amber-300">≥{GOAL_DENSITY_TIER2_THRESHOLD}.0</strong>，结算时自动叠加高额密度追加奖！
                  </p>
                  <div className="divide-y divide-line/70">
                    {goalProgress.map((goal, index) => {
                      const progress = Math.min(100, Math.max(0, goal.currentPoints / goal.targetPoints * 100));
                      const reached = goal.currentPoints >= goal.targetPoints;
                      const hasStartedNewRound = goal.type !== "daily" && Boolean(goal.latestReward);
                      return (
                        <div key={goal.type} className={`${index >= 2 && !showLongGoals ? "hidden sm:block" : ""} py-4 first:pt-0 last:pb-0`}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex min-w-0 items-center gap-3">
                              <span className={`flex h-10 min-w-10 shrink-0 items-center justify-center rounded-xl border text-xs font-bold ${goal.dailyClaimed ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-400" : goal.densityTier === 2 ? "border-amber-400/40 bg-amber-400/15 text-amber-300" : "border-aqua/25 bg-aqua/10 text-aqua"}`}>{goal.dailyClaimed ? <CheckCircle2 size={18} /> : goal.shortLabel}</span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                  <p className="font-semibold text-slate-100">{goal.label}</p>
                                  <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                                    goal.densityTier === 2
                                      ? "bg-amber-400/20 text-amber-300"
                                      : goal.densityTier === 1
                                        ? "bg-aqua/20 text-aqua"
                                        : "bg-elevated text-slate-400"
                                  }`}>
                                    合计 +{Number((goal.effectiveBonusRate * 100).toFixed(1))}%
                                  </span>
                                </div>
                                <p className="mt-1 text-[11px] tabular-nums text-slate-400">
                                  体量 +{Number((goal.bonusRate * 100).toFixed(1))}% · 本轮密度{" "}
                                  <strong className={goal.densityTier === 2 ? "text-amber-300" : goal.densityTier === 1 ? "text-aqua" : "text-slate-300"}>
                                    {goal.roundGrowthDps} /10
                                  </strong>
                                  {goal.densityTier === 2
                                    ? `（≥7.0 追加 +${Number((goal.densityTier2BonusRate * 100).toFixed(1))}%）`
                                    : goal.densityTier === 1
                                      ? `（≥6.0 追加 +${Number((goal.densityTier1BonusRate * 100).toFixed(1))}%）`
                                      : `（达 6.0/7.0 追加 +${Number((goal.densityTier1BonusRate * 100).toFixed(1))}%/+${Number((goal.densityTier2BonusRate * 100).toFixed(1))}%）`}
                                </p>
                                <p className="mt-1 text-xs tabular-nums text-slate-500">{goal.currentPoints.toFixed(1)} / {goal.targetPoints.toLocaleString("zh-CN")} {goal.type === "daily" ? "今日积分" : "本轮积分"}</p>
                                {goal.type !== "daily" && (
                                  <>
                                    <p className="mt-1 text-xs tabular-nums text-slate-500">
                                      本轮日均 <span className="font-semibold text-slate-300">{goal.recordedDays > 0 ? `${formatMinutes(goal.currentDailyAverage)}分` : "暂无"}</span> · 已记录 <span className="font-semibold text-slate-300">{goal.recordedDays}天</span> / 目标 {formatMinutes(goal.targetPoints / goal.days)}分
                                    </p>
                                    {!reached && goal.remainingDays > 0 && (
                                      <p className="mt-1 text-xs tabular-nums text-slate-500">
                                        接下来 <span className="font-semibold text-slate-300">{goal.remainingDays}天</span>日均 <span className="font-semibold text-aqua">{formatMinutes(goal.requiredDailyPoints)}分</span> 即可达标
                                      </p>
                                    )}
                                    {!reached && goal.remainingDays === 0 && (
                                      <p className="mt-1 text-xs tabular-nums text-slate-500">
                                        本轮记录天数已满，仍需 <span className="font-semibold text-aqua">{formatMinutes(goal.remainingPoints)}分</span>
                                      </p>
                                    )}
                                  </>
                                )}
                              </div>
                            </div>
                            <div className="shrink-0 text-right">
                              <p className={`text-sm font-semibold tabular-nums ${goal.dailyClaimed ? "text-emerald-400" : "text-aqua"}`}>+{formatMinutes(goal.bonusPoints)} 分</p>
                              <p className="mt-1 text-xs tabular-nums text-slate-500">
                                {goal.dailyClaimed
                                  ? `储藏 +${formatRewardHours(Number(goal.latestReward?.earned_minutes || 0))} 小时`
                                  : `储藏 +${formatRewardRange(goal.minimumEarnedMinutes / 60, goal.maximumEarnedMinutes / 60)} 小时`}
                              </p>
                            </div>
                          </div>
                          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-elevated">
                            <div className={`h-full rounded-full transition-[width] ${goal.dailyClaimed ? "bg-emerald-400" : "bg-aqua"}`} style={{ width: `${progress}%` }} />
                          </div>
                          <div className="mt-2 flex items-center justify-between gap-3 text-xs">
                            <span className="text-slate-500">{goal.dailyClaimed ? "今日奖励已领取" : reached ? "已达到本轮积分要求" : `还差 ${formatMinutes(goal.targetPoints - goal.currentPoints)} 分`}</span>
                            <span className={goal.dailyClaimed ? "text-emerald-400" : reached && !goalSchemaReady ? "text-coral" : "text-slate-500"}>
                              {goal.dailyClaimed ? "明日开始新一轮" : reached ? goalSchemaReady ? "自动发放中" : "等待数据库升级" : hasStartedNewRound ? "新一轮进行中" : "未达标"}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <button type="button" aria-expanded={showLongGoals} onClick={() => setShowLongGoals(current => !current)} className="flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-line bg-elevated text-sm font-semibold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 sm:hidden">
                    {showLongGoals ? "收起长期目标" : "查看月度、季度与年度目标"}
                    <ChevronDown className={`transition-transform ${showLongGoals ? "rotate-180" : ""}`} size={17} />
                  </button>
                </Panel>
              </div>
            </div>

            {/* Data Analytics Dashboard (Desktop Data View | Mobile Review -> Data) */}
            {activeSection === "data" && (
              <div className="mx-auto w-full max-w-[1400px]">
                <Panel id="data-section" className="scroll-mt-24" title="数据洞察看板" icon={<BarChart3 size={20} />}>
                  <CircadianCoachPanel
                    heatmap={circadianHeatmap}
                    coach={aiCoachBrief}
                    onToast={showToast}
                  />
                  <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-elevated p-1">
                    {(["week", "month", "year"] as Period[]).map(p => (
                      <button key={p} onClick={() => setPeriod(p)} className={`h-10 rounded-lg text-sm font-semibold transition ${period === p ? "bg-aqua text-ink shadow-sm" : "text-slate-400 hover:text-slate-100"}`}>{p === "week" ? "近7日" : p === "month" ? "近30日" : "本年"}</button>
                    ))}
                  </div>
                  <p className="-mt-2 text-right text-[11px] text-slate-500">历史统计截至昨日，不包含今天</p>
                  <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line/70 bg-line/80 sm:grid-cols-4">
                    <DashboardAverageMetric label="日均积分" value={dashboardAverages.points} kind="score" tone="text-aqua" onExplain={setMetricExplanation} explanation={{ title: "日均积分", formula: "截至昨天的周期成长积分总和 ÷ 完整自然日数", details: ["近7日和近30日只使用截至昨天的完整自然日；年视图从今年1月1日算到昨天。", "中性时间和目标奖励不计入积分。"] }} />
                    <DashboardAverageMetric label="日均成长" value={dashboardAverages.growthMinutes} kind="duration" tone="text-sky-400" onExplain={setMetricExplanation} explanation={{ title: "日均成长", formula: "截至昨天的评分后成长获得时间 ÷ 完整自然日数", details: ["今天尚未结束，因此不参与平均值。", "这里使用成长评分结算后的获得时间；目标奖励不计入日均成长。"] }} />
                    <DashboardAverageMetric label="日均游玩" value={dashboardAverages.playedMinutes} kind="duration" tone="text-coral" onExplain={setMetricExplanation} explanation={{ title: "日均游玩", formula: "截至昨天的评分后实际扣除时间 ÷ 完整自然日数", details: ["今天尚未结束，因此不参与平均值。", "游玩体验评分会改变最终扣除时间，因此这里不使用原始游玩时长。"] }} />
                    <DashboardAverageMetric label="日均净结余" value={dashboardAverages.netMinutes} kind="duration" signed tone={dashboardAverages.netMinutes >= 0 ? "text-emerald-400" : "text-coral"} onExplain={setMetricExplanation} explanation={{ title: "日均净结余", formula: "（截至昨天的评分后成长获得 − 游玩扣除）÷ 完整自然日数", details: ["今天、目标奖励和时间利息均不计入这个主动收支指标。", "正数表示主动获得时间平均增加，负数表示平均减少。"] }} />
                  </div>
                  <PeriodReviewSummary review={periodReview} period={period} />
                  <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                    <div className="flex items-baseline gap-2">
                      <h3 className="text-sm font-semibold text-slate-300">{trendView === "overview" ? "积分与时间趋势" : "净结余趋势"}</h3>
                      <span className="text-xs text-slate-500">{period === "week" ? "近7日" : period === "month" ? "近30日" : "本年"} · 截至昨日</span>
                    </div>
                    <div role="tablist" aria-label="趋势图表模式" className="grid grid-cols-2 rounded-lg bg-elevated p-0.5 text-xs font-semibold">
                      <button type="button" role="tab" aria-selected={trendView === "overview"} onClick={() => { setTrendView("overview"); setHighlightedLine(null); }} className={`h-8 rounded-md px-3 transition ${trendView === "overview" ? "bg-panel text-aqua shadow-sm" : "text-slate-500 hover:text-slate-300"}`}>综合趋势</button>
                      <button type="button" role="tab" aria-selected={trendView === "net"} onClick={() => { setTrendView("net"); setHighlightedLine(null); }} className={`h-8 rounded-md px-3 transition ${trendView === "net" ? "bg-panel text-aqua shadow-sm" : "text-slate-500 hover:text-slate-300"}`}>净结余</button>
                    </div>
                  </div>
                  <div className="relative h-72 w-full rounded-xl border border-line/60 bg-canvas/30 px-2 pt-3 sm:h-80">
                    {trendView === "overview" ? (
                      <>
                        <span className="pointer-events-none absolute left-3 top-2 z-10 text-[10px] font-medium text-slate-500">积分</span>
                        <span className="pointer-events-none absolute right-3 top-2 z-10 text-[10px] font-medium text-slate-500">小时</span>
                        <ResponsiveContainer>
                          <ComposedChart data={trendData} barCategoryGap={period === "month" ? "18%" : "24%"} margin={{ top: 20, right: 10, left: 4, bottom: 8 }}>
                            <CartesianGrid vertical={false} stroke="rgb(var(--chart-grid-rgb))" strokeDasharray="4 5" />
                            <XAxis dataKey="label" axisLine={{ stroke: "rgb(var(--chart-axis-rgb))" }} tickLine={false} tick={chartTick} tickMargin={8} interval={period === "month" ? 5 : 0} />
                            <YAxis yAxisId="left" width={38} axisLine={false} tickLine={false} tick={chartTick} tickMargin={7} domain={trendAxisScale?.pointDomain} ticks={trendAxisScale?.pointTicks} interval={trendAxisScale ? 0 : undefined} />
                            <YAxis yAxisId="right" width={38} orientation="right" axisLine={false} tickLine={false} tick={chartTick} tickMargin={7} domain={trendAxisScale?.hourDomain} ticks={trendAxisScale?.hourTicks} interval={trendAxisScale ? 0 : undefined} />
                            <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartLabelStyle} />
                            <Legend formatter={value => <span className="text-slate-300">{value}</span>} onMouseEnter={entry => setHighlightedLine(String(entry.value ?? ""))} onMouseLeave={() => setHighlightedLine(null)} />
                            {period !== "year" && <ReferenceLine yAxisId="left" y={DAILY_TARGET} stroke="#F59E0B" strokeWidth={1.5} strokeDasharray="6 4" label={{ value: "目标线", position: "insideTopRight", fill: "#F59E0B", fontSize: 11 }} />}
                            <Bar yAxisId="left" dataKey="积分" fill="#20B8AE" name="积分" barSize={period === "month" ? 5 : 12} radius={[3, 3, 0, 0]} fillOpacity={highlightedLine === null || highlightedLine === "积分" ? 0.9 : 0.12} />
                            <Line yAxisId="right" type="monotone" dataKey="成长" stroke="#38BDF8" strokeWidth={2} dot={false} name="成长获得(小时)" strokeOpacity={highlightedLine === null || highlightedLine === "成长获得(小时)" ? 1 : 0.15} />
                            <Line yAxisId="right" type="monotone" dataKey="游玩" stroke="#FF745F" strokeWidth={2} dot={false} name="游玩扣除(小时)" strokeOpacity={highlightedLine === null || highlightedLine === "游玩扣除(小时)" ? 1 : 0.15} />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </>
                    ) : (
                      <>
                        <span className="pointer-events-none absolute left-3 top-2 z-10 text-[10px] font-medium text-slate-500">小时</span>
                        <div className="h-full overflow-x-auto">
                          <div className={`h-full ${period === "month" ? "min-w-[68rem]" : period === "year" ? "min-w-[42rem]" : "min-w-0"}`}>
                            <ResponsiveContainer>
                              <BarChart data={trendData} barCategoryGap={period === "month" ? "28%" : "48%"} margin={{ top: 28, right: 40, left: 12, bottom: 12 }}>
                                <CartesianGrid vertical={false} stroke="rgb(var(--chart-grid-rgb))" strokeDasharray="4 5" />
                                <XAxis dataKey="label" axisLine={{ stroke: "rgb(var(--chart-axis-rgb))" }} tickLine={false} tick={chartTick} tickMargin={8} interval={period === "month" ? 4 : 0} />
                                <YAxis width={42} axisLine={false} tickLine={false} tick={chartTick} tickMargin={7} domain={trendNetScale.domain} ticks={trendNetScale.ticks} interval={0} />
                                <ReferenceLine y={0} stroke="rgb(var(--chart-axis-rgb))" strokeWidth={1.5} />
                                <Bar dataKey="结余" name="净结余" barSize={period === "month" ? 12 : 18} radius={[4, 4, 4, 4]}>
                                  {trendData.map((item, index) => <Cell key={`${item.label}-net-${index}`} fill={item.结余 >= 0 ? "#16A34A" : "#EF5B52"} />)}
                                  <LabelList dataKey="结余" content={<NetBarValueLabel />} />
                                </Bar>
                              </BarChart>
                            </ResponsiveContainer>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                    <div>
                      <ChartHeading title="分类时间占比" meta="小时 · 截至昨日" />
                      <div className="overflow-hidden rounded-xl border border-line/60 bg-canvas/30">
                        <div className="h-52 pt-2">
                          <ResponsiveContainer width="100%" height="100%"><PieChart>
                            <Pie data={categoryData} dataKey="value" nameKey="name" cx="50%" cy="46%" innerRadius={38} outerRadius={70} paddingAngle={3}>
                              {categoryData.map(e => (<Cell key={e.name} fill={e.color} />))}
                            </Pie>
                            <Tooltip content={<CategoryChartTooltip />} />
                          </PieChart></ResponsiveContainer>
                        </div>
                        <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line/60 px-4 py-3 sm:grid-cols-3">
                          {categoryData.map(item => (
                            <div key={`legend-${item.name}`} className="flex min-w-0 items-center gap-2 text-xs text-slate-400">
                              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />
                              <span className="truncate">{item.name}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                    <div>
                      <ChartHeading title="分类时长对比" meta="小时 · 截至昨日" />
                      <div className="h-64 rounded-xl border border-line/60 bg-canvas/30 pt-2">
                        <ResponsiveContainer width="100%" height="100%"><BarChart data={categoryData} margin={{ top: 12, right: 8, left: -24, bottom: 0 }}>
                          <CartesianGrid stroke="rgb(var(--chart-grid-rgb))" strokeDasharray="4 4" />
                          <XAxis dataKey="name" axisLine={{ stroke: "rgb(var(--chart-axis-rgb))" }} tickLine={false} tick={{ ...chartTick, fontSize: 12 }} /><YAxis axisLine={false} tickLine={false} tick={chartTick} />
                          <Tooltip content={<CategoryChartTooltip />} />
                          <Bar dataKey="value" name="小时" radius={[8, 8, 0, 0]}>
                            {categoryData.map(e => (<Cell key={e.name} fill={e.color} />))}
                          </Bar>
                        </BarChart></ResponsiveContainer>
                      </div>
                    </div>
                  </div>
                </Panel>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Mobile Floating Glass Bottom Navigation Bar */}
      <nav aria-label="手机快捷导航" className="fixed inset-x-0 bottom-0 z-40 px-3 pt-2 lg:hidden" style={{ paddingBottom: "max(0.6rem, env(safe-area-inset-bottom))" }}>
        <div className="mx-auto grid max-w-md grid-cols-4 gap-1 rounded-2xl border border-line/90 bg-panel/92 p-1.5 shadow-[0_10px_35px_rgb(0_0_0_/_0.35)] backdrop-blur-xl">
          {([
            { key: "workspace" as const, label: "工作台", icon: Clock3 },
            { key: "checklist" as const, label: "任务", icon: ListChecks },
            { key: "hall" as const, label: "大厅", icon: Gamepad2, badge: pendingGameRewardsCount },
            { key: "timeline" as const, label: "复盘", icon: BarChart3 },
          ]).map(item => {
            const Icon = item.icon;
            const selected =
              item.key === "timeline"
                ? activeSection === "timeline" || activeSection === "data"
                : activeSection === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-current={selected ? "page" : undefined}
                onClick={() => {
                  if (item.key === "timeline") {
                    navigateToView(mobileReviewTab === "data" ? "data" : "timeline");
                  } else {
                    navigateToView(item.key);
                  }
                }}
                className={`relative flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition ${
                  selected
                    ? "bg-aqua/15 text-aqua"
                    : "text-slate-400 hover:bg-elevated/70 hover:text-slate-100"
                }`}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                {Boolean(item.badge) && (
                  <span className="absolute right-3.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-coral px-1 text-[9px] font-bold text-white">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}

// ===== helper components =====

function MetricInfoButton({ explanation, onOpen }: { explanation: MetricExplanation; onOpen: (explanation: MetricExplanation) => void }) {
  return (
    <button type="button" aria-label={`查看${explanation.title}计算说明`} title="查看计算说明" onClick={() => onOpen(explanation)} className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md text-slate-600 transition hover:bg-line/70 hover:text-aqua">
      <Info size={11} />
    </button>
  );
}

type QuotaGoalProgressItem = {
  type: GoalRewardType;
  targetPoints: number;
  currentPoints: number;
  minimumEarnedMinutes: number;
  maximumEarnedMinutes: number;
};

function QuotaPanel({
  balance,
  interestEarned,
  interestEarnedToday,
  timeInterestAnnualRate,
  quotaSupportDays,
  todayPoints,
  estimatedGrowthPointsPerHour,
  goals,
  todayFlow,
  onExplain,
}: {
  balance: number;
  interestEarned: number;
  interestEarnedToday: number;
  timeInterestAnnualRate: number;
  quotaSupportDays: number | null;
  todayPoints: number;
  estimatedGrowthPointsPerHour: number;
  goals: QuotaGoalProgressItem[];
  todayFlow: { activityEarned: number; rewardEarned: number; deducted: number; net: number };
  onExplain: (explanation: MetricExplanation) => void;
}) {
  const dailyGoalPreview = goals.find(goal => goal.type === "daily");
  const nearPeriodicGoals = goals.filter(goal => (goal.type === "rolling7" || goal.type === "rolling30") && goal.targetPoints - goal.currentPoints <= 100);
  const remainingDailyPoints = Math.max(0, DAILY_TARGET - todayPoints);
  const estimatedGrowthMinutes = estimateGrowthMinutes(remainingDailyPoints, estimatedGrowthPointsPerHour);
  return (
    <section id="time-section" className="surface-card scroll-mt-24 p-3 sm:p-3.5">
      <div className="mb-2 flex items-center gap-2">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-aqua/25 bg-aqua/10 text-aqua"><Gauge size={15} /></div>
        <h2 className="text-sm font-semibold text-slate-100">游玩额度与复利</h2>
      </div>
      <div className="grid w-full grid-cols-2 gap-y-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,0.85fr)] sm:gap-y-0">
        <div className="min-w-0 border-r border-line pr-3 sm:pr-3.5">
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <Wallet size={13} className="shrink-0 text-aqua" />
            <p className="whitespace-nowrap">时间余额</p>
            <MetricInfoButton onOpen={onExplain} explanation={{ title: "时间余额", formula: "成长获得 + 目标奖励 + 时间利息 − 游玩扣除", details: ["成长和目标奖励进入同一个余额，可以直接用于游玩。", "只有正数余额生息；负数余额不会产生利息。"] }} />
          </div>
          <div className="mt-1.5"><QuotaBalanceAmount label="时间余额" minutes={balance} compact /></div>
        </div>
        <div className="min-w-0 pl-3 sm:border-r sm:border-line sm:px-3.5">
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <TrendingUp size={13} strokeWidth={2.2} className="shrink-0 text-emerald-400" />
            <p className="whitespace-nowrap">累计生息</p>
            <span className="whitespace-nowrap text-[11px] text-slate-500">{formatMinutes(timeInterestAnnualRate)}%</span>
            <MetricInfoButton onOpen={onExplain} explanation={{ title: "累计生息", formula: "每段正数余额 × 对应年利率，按小时复利累计", details: ["利息从时间利率功能启用时开始，不追溯过去。", "修改利率只影响修改之后的时间，历史利息保持不变。"] }} />
          </div>
          <div className="mt-1.5"><QuotaBalanceAmount label="累计生息" minutes={interestEarned} compact secondary showSeconds tone="text-emerald-400" /></div>
          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
            <span className="whitespace-nowrap">今日获息</span>
            <span className="whitespace-nowrap font-semibold tabular-nums text-emerald-400">+{formatPreciseInterest(interestEarnedToday)}</span>
            <MetricInfoButton onOpen={onExplain} explanation={{ title: "今日已获利息", formula: "当前累计生息 − 今日0点时的累计生息", details: ["按今天实际发生的余额变化和利率变化逐段计算。", "这是已经获得的真实利息，不是对未来的预测。"] }} />
          </div>
        </div>
        <div className="col-span-2 flex min-w-0 items-end justify-between border-t border-line pt-2 sm:col-span-1 sm:block sm:border-t-0 sm:pl-3.5 sm:pt-0">
          <div className="flex items-center gap-1 text-xs text-slate-400">
            <ShieldCheck size={13} className="shrink-0 text-sky-400" />
            <p className="whitespace-nowrap">可支撑天数</p>
            <MetricInfoButton onOpen={onExplain} explanation={{ title: "可支撑天数（按近7日游玩）", formula: "当前时间余额 ÷ 近7日平均每日实际扣除", details: ["近7日指截至昨天的7个完整自然日，不包含今天。", "这是静态测算：假设之后不再通过成长或利息增加时间。"] }} />
          </div>
          <div className="flex h-8 items-end text-right sm:mt-1.5 sm:text-left">
            <p className="whitespace-nowrap font-semibold tabular-nums text-slate-100" aria-label={quotaSupportDays === null ? "近7日暂无游玩扣除" : `现有总额度可支撑${quotaSupportDays.toFixed(1)}天`}>
              <span className="text-xl sm:text-2xl">{quotaSupportDays === null ? "—" : quotaSupportDays.toLocaleString("zh-CN", { maximumFractionDigits: 1 })}</span>
              {quotaSupportDays !== null && <span className="ml-1 text-xs font-medium text-slate-500">天</span>}
            </p>
          </div>
        </div>
      </div>

      {/* Blind-box goals: side-by-side 2-col on desktop when near periodic goal also appears */}
      <div className={`mt-2 grid grid-cols-1 gap-2 ${nearPeriodicGoals.length > 0 ? "sm:grid-cols-2" : ""}`}>
        <div className="flex flex-col justify-between rounded-lg border border-line/80 bg-elevated/55 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs">
            <p className="flex items-center gap-1 font-semibold text-slate-300"><Sparkles size={12} className="text-aqua" />今日成长盲盒</p>
            {todayPoints >= DAILY_TARGET ? (
              <p className="shrink-0 text-[11px] font-semibold text-emerald-400">已达标</p>
            ) : (
              <div className="flex shrink-0 items-center gap-1 text-[11px] font-semibold tabular-nums">
                <span className="text-aqua">差 {formatMinutes(remainingDailyPoints)}分</span>
                <span className="text-slate-500">·</span>
                <span className="text-sky-400">约{formatSmartDuration(estimatedGrowthMinutes)}</span>
                <MetricInfoButton onOpen={onExplain} explanation={{ title: "成长空间小时数", formula: "距离今日目标的积分 ÷ 设置中的每小时平均积分", details: [`当前按每小时平均 ${formatMinutes(estimatedGrowthPointsPerHour)} 积分估算。`, "每个成长小时获得的积分会随实际评分变化，因此最终所需时间可能不同。"] }} />
              </div>
            )}
          </div>
          {dailyGoalPreview && (
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
              <p className="text-slate-500"><span className="font-semibold text-slate-100">{todayPoints.toFixed(1)}</span> / {DAILY_TARGET}</p>
              <p className="flex shrink-0 items-center gap-1 text-slate-500"><Gift size={11} className="text-aqua" /><strong className="font-semibold text-aqua">{formatRewardRange(dailyGoalPreview.minimumEarnedMinutes / 60, dailyGoalPreview.maximumEarnedMinutes / 60)}h</strong></p>
            </div>
          )}
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-canvas/70">
            <div className={`h-full rounded-full transition-[width] ${todayPoints >= DAILY_TARGET ? "bg-emerald-400" : "bg-aqua"}`} style={{ width: `${Math.min(100, Math.max(0, todayPoints / DAILY_TARGET * 100))}%` }} />
          </div>
        </div>

        {nearPeriodicGoals.map(goal => {
          const reached = goal.currentPoints >= goal.targetPoints;
          const remaining = Math.max(0, goal.targetPoints - goal.currentPoints);
          const progress = Math.min(100, Math.max(0, goal.currentPoints / goal.targetPoints * 100));
          return (
            <div key={`quota-${goal.type}`} className="flex flex-col justify-between rounded-lg border border-aqua/20 bg-aqua/[0.045] p-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <p className="flex items-center gap-1 font-semibold text-slate-300"><Sparkles size={12} className="text-aqua" />{goal.type === "rolling7" ? "七日成长盲盒" : "近1月成长盲盒"}</p>
                <p className={`shrink-0 text-[11px] font-semibold tabular-nums ${reached ? "text-emerald-400" : "text-coral"}`}>{reached ? "已达标" : `差 ${formatMinutes(remaining)}分`}</p>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px] tabular-nums">
                <p className="text-slate-500"><span className="font-semibold text-slate-100">{goal.currentPoints.toFixed(1)}</span> / {goal.targetPoints.toLocaleString("zh-CN")}</p>
                <p className="flex shrink-0 items-center gap-1 text-slate-500"><Gift size={11} className="text-aqua" /><strong className="font-semibold text-aqua">{formatRewardRange(goal.minimumEarnedMinutes / 60, goal.maximumEarnedMinutes / 60)}h</strong></p>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-canvas/70">
                <div className={`h-full rounded-full transition-[width] ${reached ? "bg-emerald-400" : "bg-aqua"}`} style={{ width: `${progress}%` }} />
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line/80 bg-line/80 sm:grid-cols-4">
        <QuotaFlowMetric label="今日成长" minutes={todayFlow.activityEarned} tone="text-aqua" onExplain={onExplain} explanation={{ title: "今日成长", formula: "今天所有成长项目评分后获得时间之和", details: ["不包含中性时间，也不包含目标奖励。"] }} />
        <QuotaFlowMetric label="今日扣除" minutes={-todayFlow.deducted} tone="text-coral" onExplain={onExplain} explanation={{ title: "今日扣除", formula: "今天所有游玩在体验评分后的实际扣除时间之和", details: ["数字显示为负值，表示从额度中扣除。"] }} />
        <QuotaFlowMetric label="今日净增" minutes={todayFlow.net} tone={todayFlow.net >= 0 ? "text-emerald-400" : "text-coral"} onExplain={onExplain} explanation={{ title: "今日净增", formula: "今日成长 − 今日扣除", details: ["用于观察主动收支；目标奖励和利息单独统计。"] }} />
        <QuotaFlowMetric label="今日奖励" minutes={todayFlow.rewardEarned} tone="text-amber-300" onExplain={onExplain} explanation={{ title: "今日奖励", formula: "今天已获得的目标奖励时间之和", details: ["奖励直接进入统一的时间余额，并从入账后开始生息。"] }} />
      </div>
    </section>
  );
}

type TimelineDayEntry =
  | { type: "span"; sortMs: number; span: TimelineSpan }
  | { type: "reward"; sortMs: number; item: HistoryItem };

type TimelineBlankSpan = TimelineGap & {
  state: "unrecorded" | "future";
};

function timelineEndLabel(endMs: number, dayEndMs: number, isLive?: boolean) {
  if (isLive) return "现在";
  return endMs === dayEndMs ? "24:00" : formatBusinessDate(endMs, "time");
}

function TimelineHoverHint({
  startMs,
  endMs,
  dayEndMs,
  isLive,
  kind,
  rating,
}: {
  startMs: number;
  endMs: number;
  dayEndMs: number;
  isLive?: boolean;
  kind?: TimelineSpan["kind"];
  rating?: number | null;
}) {
  const ratingLabel = (kind === "activity" || kind === "spend") && Number.isFinite(Number(rating))
    ? `${formatMinutes(Number(rating))}分`
    : null;
  return (
    <span className="timeline-hover-hint" aria-hidden="true">
      <span>
        {formatBusinessDate(startMs, "time")}–{timelineEndLabel(endMs, dayEndMs, isLive)} · {formatTimelineDuration((endMs - startMs) / 1000)}
        {ratingLabel && ` · ${ratingLabel}`}
      </span>
    </span>
  );
}

function TimelineHourRow({
  hour,
  dayStartMs,
  dayEndMs,
  spans,
  blankSpans,
  displayMetadata,
  nowMs,
  isToday,
  pinnedHintKey,
  pinnedSpanId,
  hoveredSpanId,
  onSelectSpan,
  onSelectBlank,
  onHoverSpan,
}: {
  hour: number;
  dayStartMs: number;
  dayEndMs: number;
  spans: TimelineSpan[];
  blankSpans: TimelineBlankSpan[];
  displayMetadata: Map<string, TimelineDisplayMetadata>;
  nowMs: number;
  isToday: boolean;
  pinnedHintKey: string | null;
  pinnedSpanId: string | null;
  hoveredSpanId: string | null;
  onSelectSpan: (span: TimelineSpan, hintKey: string) => void;
  onSelectBlank: (span: TimelineBlankSpan, hintKey: string) => void;
  onHoverSpan: (spanId: string | null) => void;
}) {
  const hourStartMs = dayStartMs + hour * 60 * 60 * 1000;
  const hourEndMs = hourStartMs + 60 * 60 * 1000;
  const segments = spans
    .filter(span => span.endMs > hourStartMs && span.startMs < hourEndMs)
    .map(span => ({
      span,
      startMs: Math.max(span.startMs, hourStartMs),
      endMs: Math.min(span.endMs, hourEndMs),
    }));
  const blankSegments = blankSpans
    .filter(span => span.endMs > hourStartMs && span.startMs < hourEndMs)
    .map(span => ({
      span,
      startMs: Math.max(span.startMs, hourStartMs),
      endMs: Math.min(span.endMs, hourEndMs),
    }));

  return (
    <div className={`grid grid-cols-[28px_minmax(0,1fr)] items-center gap-1.5 ${hour % 6 === 3 ? "mt-1.5 border-t border-line/35 pt-1.5" : ""}`}>
      <span className="text-right text-[10px] tabular-nums text-slate-500">{hour}点</span>
      <div className="relative min-w-0">
        <div aria-hidden="true" className={`timeline-empty-track h-6 w-full rounded-[3px] ${isToday && hourStartMs >= nowMs ? "opacity-35" : ""}`} />
        {isToday && nowMs > hourStartMs && nowMs < hourEndMs && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 z-[1] rounded-r-[3px] bg-canvas/55"
            style={{ width: `${(hourEndMs - nowMs) / (60 * 60 * 1000) * 100}%` }}
          />
        )}

        <div className="pointer-events-none absolute inset-0 min-w-0">
          {blankSegments.map(({ span, startMs, endMs }) => {
            const hintKey = `${span.id}-${hourStartMs}`;
            const startPercent = (startMs - hourStartMs) / (60 * 60 * 1000) * 100;
            const endPercent = (endMs - hourStartMs) / (60 * 60 * 1000) * 100;
            const startLabel = formatBusinessDate(span.startMs, "time");
            const endLabel = span.endMs === dayEndMs ? "24:00" : formatBusinessDate(span.endMs, "time");
            return (
              <button
                type="button"
                key={hintKey}
                aria-label={`${startLabel}–${endLabel} ${span.state === "future" ? "尚未发生" : "未记录"}`}
                data-timeline-hit="true"
                data-pinned={pinnedHintKey === hintKey}
                onClick={() => onSelectBlank(span, hintKey)}
                className={`timeline-empty-hit pointer-events-auto absolute inset-y-0 z-[4] rounded-[3px] transition hover:bg-white/[0.045] ${pinnedHintKey === hintKey ? "ring-2 ring-slate-300/70" : ""}`}
                style={{ left: `${startPercent}%`, width: `${Math.max(0.8, endPercent - startPercent)}%` }}
              >
                <TimelineHoverHint startMs={span.startMs} endMs={span.endMs} dayEndMs={dayEndMs} />
              </button>
            );
          })}
          {segments.map(({ span, startMs, endMs }, segmentIndex) => {
            const hintKey = `${span.id}-${hourStartMs}`;
            const startPercent = (startMs - hourStartMs) / (60 * 60 * 1000) * 100;
            const endPercent = (endMs - hourStartMs) / (60 * 60 * 1000) * 100;
            const startsHere = span.startMs >= hourStartMs && span.startMs < hourEndMs;
            const startsAtDayEdge = hour === 0 && span.startMs <= dayStartMs;
            const metadata = displayMetadata.get(span.id);
            const connectsWithinHour = Boolean(
              !metadata?.isGroupStart
              && metadata?.previousEndMs !== null
              && metadata?.previousEndMs !== undefined
              && startsHere
              && metadata.previousEndMs >= hourStartMs,
            );
            const visualStartPercent = connectsWithinHour && metadata?.previousEndMs !== null && metadata?.previousEndMs !== undefined
              ? (metadata.previousEndMs - hourStartMs) / (60 * 60 * 1000) * 100
              : startPercent;
            const widthPercent = Math.max(0.8, endPercent - visualStartPercent);
            const isGroupStart = metadata?.isGroupStart ?? true;
            const groupDurationMs = metadata ? metadata.groupEndMs - metadata.groupStartMs : endMs - startMs;
            const groupStartMs = metadata?.groupStartMs ?? span.startMs;
            const groupEndMs = metadata?.groupEndMs ?? span.endMs;
            const minimumLabelRowMs = timelineLabelMinimumDurationMs(span.label);
            const labelHourStartMs = timelineLabelHourStart(groupStartMs, groupEndMs, dayStartMs, minimumLabelRowMs);
            const firstGroupSegmentThisHour = segments.find(candidate => {
              const candidateMetadata = displayMetadata.get(candidate.span.id);
              return (candidateMetadata?.groupStartMs ?? candidate.span.startMs) === groupStartMs;
            });
            const isFirstGroupSegmentThisHour = firstGroupSegmentThisHour?.span.id === span.id;
            const showLabel = hourStartMs === labelHourStartMs && isFirstGroupSegmentThisHour && groupDurationMs >= 8 * 60 * 1000;
            const hintPinned = hintKey === pinnedHintKey;
            const selected = span.id === pinnedSpanId;
            const hovered = span.id === hoveredSpanId;
            const timeLabel = `${formatBusinessDate(span.startMs, "time")}–${span.isLive ? "现在" : formatBusinessDate(span.endMs, "time")}`;
            return (
              <button
                type="button"
                key={`${hintKey}-${segmentIndex}`}
                className="timeline-segment pointer-events-auto absolute inset-y-0 flex min-w-[3px] items-center overflow-visible rounded-[3px] border text-left transition"
                data-group-start={isGroupStart && (startsHere || startsAtDayEdge)}
                data-timeline-hit="true"
                data-pinned={hintPinned}
                data-selected={selected}
                data-hovered={hovered}
                style={{
                  "--timeline-color": span.color,
                  left: connectsWithinHour ? `calc(${visualStartPercent}% + 1.5px)` : `${startPercent}%`,
                  width: connectsWithinHour ? `calc(${widthPercent}% - 1.5px)` : `${widthPercent}%`,
                  zIndex: selected || hovered ? 30 : 10 + segmentIndex,
                } as CSSProperties}
                aria-label={`${timeLabel} ${span.label}`}
                onClick={() => onSelectSpan(span, hintKey)}
                onMouseEnter={() => onHoverSpan(span.id)}
                onMouseLeave={() => onHoverSpan(null)}
                onFocus={() => onHoverSpan(span.id)}
                onBlur={() => onHoverSpan(null)}
              >
                {showLabel && <span className="max-h-5 w-full min-w-0 overflow-hidden break-all whitespace-normal pl-1.5 pr-0.5 text-[10px] font-semibold leading-[10px]">{span.label}</span>}
                <TimelineHoverHint
                  startMs={span.startMs}
                  endMs={span.endMs}
                  dayEndMs={dayEndMs}
                  isLive={span.isLive}
                  kind={span.kind}
                  rating={span.rating}
                />
              </button>
            );
          })}
          {isToday && nowMs >= hourStartMs && nowMs < hourEndMs && (
            <span aria-hidden="true" className="pointer-events-none absolute -bottom-0.5 -top-0.5 z-40 w-px bg-aqua" style={{ left: `${(nowMs - hourStartMs) / (60 * 60 * 1000) * 100}%` }} />
          )}
        </div>
      </div>
    </div>
  );
}

function TimelineRecordDetails({
  item,
  onDelete,
  deletingId,
  rewardRateMin,
  rewardRateMax,
}: {
  item: HistoryItem;
  onDelete: (item: HistoryItem) => void;
  deletingId: string | null;
  rewardRateMin: number;
  rewardRateMax: number;
}) {
  return (
    <div className="mb-2 ml-[4.9rem] flex items-start justify-between gap-3 rounded-lg border border-line/70 bg-canvas/45 p-3 text-xs leading-5 text-slate-300 sm:ml-[5.4rem]">
      <div className="min-w-0 flex-1 space-y-1.5">
        {item.kind === "activity" ? (
          <p>成长效率 {formatMinutes(Number(item.focus_score || 0))} · {Number(item.points || 0).toFixed(1)} 积分 · 幸运指数 {formatLuckIndex(Number(item.reward_rate || 0), rewardRateMin, rewardRateMax)} · <span className="font-semibold text-aqua">+{formatMinutes(item.earned_minutes || 0)}分钟</span></p>
        ) : item.kind === "neutral" ? (
          <p className="font-semibold text-indigo-300">中性计时 · 余额不变</p>
        ) : item.kind === "spend" ? (
          item.enjoyment_score !== null && item.enjoyment_score !== undefined ? (
            <p>{item.category ? `${item.category} · ` : ""}体验 {formatMinutes(Number(item.enjoyment_score))} · +{formatMinutes(Number(item.joy_points || 0))} 娱乐分 · 奖惩 {formatSignedPercent(Number(item.adjustment_percent || 0))} · <span className="font-semibold text-coral">抵消 {formatMinutes(item.amount || 0)}分钟</span></p>
          ) : (
            <p><span className="font-semibold text-coral">余额扣除 {formatMinutes(item.amount || 0)}分钟</span></p>
          )
        ) : (
          <p>奖励 <span className="font-semibold text-emerald-400">+{formatMinutes(item.bonus_points || 0)}积分</span> · 幸运指数 <span className="font-semibold text-slate-100">{formatLuckIndex(Number(item.reward_rate || 0), rewardRateMin, rewardRateMax)}</span> · 时间余额 <span className="font-semibold text-amber-300">+{formatMinutes(item.amount || 0)}分钟</span></p>
        )}
        {item.note && (
          <p className="rounded-md border border-line/60 bg-elevated/55 px-2.5 py-1.5 text-[11px] text-slate-300">
            📝 {item.note}
          </p>
        )}
      </div>
      {item.kind !== "reward" && (
        <button disabled={deletingId !== null} aria-label="删除记录" onClick={() => onDelete(item)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-coral/10 hover:text-coral disabled:cursor-wait disabled:opacity-50">
          <Trash2 className={deletingId === item.id ? "animate-pulse" : ""} size={15} />
        </button>
      )}
    </div>
  );
}

function DailyTimelineView({
  date,
  dayLabel,
  spans,
  rewards,
  itemById,
  nowMs,
  expandedId,
  onToggle,
  onDelete,
  deletingId,
  rewardRateMin,
  rewardRateMax,
  hideHeader = false,
}: {
  date: Date;
  dayLabel: string;
  spans: TimelineSpan[];
  rewards: HistoryItem[];
  itemById: Map<string, HistoryItem>;
  nowMs: number;
  expandedId: string | null;
  onToggle: (id: string) => void;
  onDelete: (item: HistoryItem) => void;
  deletingId: string | null;
  rewardRateMin: number;
  rewardRateMax: number;
  hideHeader?: boolean;
}) {
  const dayStartMs = startOfBusinessDay(date).getTime();
  const dayEndMs = addBusinessDays(date, 1).getTime();
  const summary = summarizeTimelineDay(spans, date);
  const [unifyGrowthColors, setUnifyGrowthColors] = useState(false);
  const [pinnedHintKey, setPinnedHintKey] = useState<string | null>(null);
  const [pinnedSpanId, setPinnedSpanId] = useState<string | null>(null);
  const [hoveredSpanId, setHoveredSpanId] = useState<string | null>(null);
  const isToday = isSameBusinessDay(date, nowMs);
  useEffect(() => {
    if (!pinnedHintKey) return;
    const clearPinnedHint = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-timeline-hit="true"]')) return;
      setPinnedHintKey(null);
      setPinnedSpanId(null);
    };
    document.addEventListener("pointerdown", clearPinnedHint);
    return () => document.removeEventListener("pointerdown", clearPinnedHint);
  }, [pinnedHintKey]);
  const displaySpans = unifyGrowthColors
    ? summary.clipped.map(span => span.kind === "activity" ? { ...span, color: "#20B8AE" } : span)
    : summary.clipped;
  const displayMetadata = buildTimelineDisplayMetadata(displaySpans);
  const todayBoundaryMs = Math.min(dayEndMs, Math.max(dayStartMs, nowMs));
  const blankSpans: TimelineBlankSpan[] = buildTimelineGaps(
    displaySpans,
    dayStartMs,
    isToday ? todayBoundaryMs : dayEndMs,
  ).map(span => ({ ...span, state: "unrecorded" as const }));
  const legend = Array.from(new Map(displaySpans.map(span => [`${span.label}-${span.color}`, { label: span.label, color: span.color }])).values());
  const entries: TimelineDayEntry[] = [
    ...summary.clipped.map(span => ({ type: "span" as const, sortMs: span.startMs, span })),
    ...rewards
      .filter(item => {
        const time = parseISO(item.created_at).getTime();
        return time >= dayStartMs && time < dayEndMs;
      })
      .map(item => ({ type: "reward" as const, sortMs: parseISO(item.created_at).getTime(), item })),
  ].sort((a, b) => b.sortMs - a.sortMs);
  const hourColumns = Array.from(
    { length: 2 },
    (_, columnIndex) => Array.from(
      { length: 2 },
      (_, sectionIndex) => Array.from(
        { length: 6 },
        (_, hourIndex) => columnIndex * 12 + sectionIndex * 6 + hourIndex,
      ),
    ),
  );
  const selectedSpan = summary.clipped.find(span => span.id === expandedId);
  const togglePinnedSpan = (span: TimelineSpan, hintKey: string) => {
    const shouldClear = pinnedHintKey === hintKey;
    setPinnedHintKey(shouldClear ? null : hintKey);
    setPinnedSpanId(shouldClear ? null : span.id);
  };
  const togglePinnedBlank = (_span: TimelineBlankSpan, hintKey: string) => {
    setPinnedHintKey(current => current === hintKey ? null : hintKey);
    setPinnedSpanId(null);
  };

  return (
    <div className="flex flex-col gap-4">
      {!hideHeader && (
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-semibold text-slate-100">{dayLabel}</p>
            <p className="mt-1 text-xs tabular-nums text-slate-500">{formatBusinessDate(date, "month-day")}</p>
          </div>
          <div className="flex gap-2 text-xs tabular-nums">
            <button type="button" aria-pressed={unifyGrowthColors} title={unifyGrowthColors ? "恢复项目颜色" : "统一显示成长颜色"} onClick={() => setUnifyGrowthColors(current => !current)} className={`flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-aqua transition ${unifyGrowthColors ? "border-aqua/55 bg-aqua/20 ring-1 ring-aqua/25" : "border-aqua/20 bg-aqua/10 hover:border-aqua/45 hover:bg-aqua/15"}`}><span>成长</span><TimelineDurationAmount seconds={summary.growthSeconds} emphasis="summary" /></button>
            <span className="flex items-center gap-1 rounded-md border border-coral/20 bg-coral/10 px-2.5 py-1.5 text-coral"><span>游玩</span><TimelineDurationAmount seconds={summary.playSeconds} emphasis="summary" /></span>
            {summary.neutralSeconds > 0 && <span className="flex items-center gap-1 rounded-md border border-indigo-400/20 bg-indigo-500/10 px-2.5 py-1.5 text-indigo-300"><span>中性</span><TimelineDurationAmount seconds={summary.neutralSeconds} emphasis="summary" /></span>}
          </div>
        </div>
      )}

      <div className="timeline-grid rounded-lg border border-line/70 bg-canvas/35 p-3" data-has-selection={pinnedSpanId !== null}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
          {hourColumns.map(column => (
            <div key={column[0][0]} className="rounded-md border border-line/75 bg-elevated/25 p-2.5">
              {column.map((hours, sectionIndex) => (
                <div key={hours[0]} className={`flex flex-col gap-[4px] ${sectionIndex === 0 ? "" : "mt-2 border-t border-line/60 pt-2"}`}>
                  {hours.map(hour => (
                    <TimelineHourRow
                      key={hour}
                      hour={hour}
                      dayStartMs={dayStartMs}
                      dayEndMs={dayEndMs}
                      spans={displaySpans}
                      blankSpans={blankSpans}
                      displayMetadata={displayMetadata}
                      nowMs={nowMs}
                      isToday={isToday}
                      pinnedHintKey={pinnedHintKey}
                      pinnedSpanId={pinnedSpanId}
                      hoveredSpanId={hoveredSpanId}
                      onSelectSpan={togglePinnedSpan}
                      onSelectBlank={togglePinnedBlank}
                      onHoverSpan={setHoveredSpanId}
                    />
                  ))}
                </div>
              ))}
            </div>
          ))}
        </div>
        {legend.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1.5 border-t border-line/60 pt-3 text-[11px] text-slate-400">
            {legend.map(item => <span key={`${item.label}-${item.color}`} className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-[2px] saturate-[1.12] brightness-105" style={{ backgroundColor: item.color }} />{item.label}</span>)}
          </div>
        )}
      </div>

      {selectedSpan && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-aqua/25 bg-aqua/[0.07] p-3">
          <div className="min-w-0">
            <p className="flex flex-wrap items-baseline gap-x-1 text-xs tabular-nums text-slate-400"><span>{formatBusinessDate(selectedSpan.startMs, "time")}–{selectedSpan.isLive ? "现在" : formatBusinessDate(selectedSpan.endMs, "time")} ·</span><TimelineDurationAmount seconds={(selectedSpan.endMs - selectedSpan.startMs) / 1000} /></p>
            <p className="mt-1 truncate font-semibold" style={{ color: selectedSpan.color }}>{selectedSpan.label}</p>
          </div>
          <button aria-label="关闭时段详情" onClick={() => onToggle(selectedSpan.id)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-line hover:text-slate-200"><X size={16} /></button>
        </div>
      )}

      {entries.length === 0 ? (
        <p className="rounded-lg border border-line/70 bg-elevated/35 py-5 text-center text-sm text-slate-500">这一天还没有时间记录</p>
      ) : (
        <details className="group/entries rounded-lg border border-line/70 bg-elevated/35">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between px-3 text-sm font-semibold text-slate-400 transition hover:text-slate-200">
            <span>{dayLabel}时段明细 · {entries.length}段</span>
            <ChevronDown size={16} className="transition-transform group-open/entries:rotate-180" />
          </summary>
          <div className="divide-y divide-line/70 border-t border-line/70 px-2">
          {entries.map(entry => {
          if (entry.type === "reward") {
            const item = entry.item;
            const expanded = expandedId === item.id;
            return (
              <div key={item.id}>
                <button onClick={() => onToggle(item.id)} className="grid min-h-12 w-full grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2 px-1 text-left sm:grid-cols-[5rem_minmax(0,1fr)_auto]">
                  <span className="text-xs tabular-nums text-slate-500">{formatBusinessDate(item.created_at, "time")}</span>
                  <span className="flex min-w-0 items-center gap-2 font-semibold text-emerald-400"><Gift size={15} /><span className="truncate">{goalRewardLabel(item.reward_type || "daily")}</span></span>
                  <ChevronDown size={15} className={`text-slate-500 transition-transform ${expanded ? "rotate-180" : ""}`} />
                </button>
                {expanded && <TimelineRecordDetails item={item} onDelete={onDelete} deletingId={deletingId} rewardRateMin={rewardRateMin} rewardRateMax={rewardRateMax} />}
              </div>
            );
          }

          const span = entry.span;
          const item = itemById.get(span.id);
          const expanded = expandedId === span.id;
          return (
            <div key={`${span.id}-${span.startMs}`}>
              <button onClick={() => onToggle(span.id)} className="grid min-h-12 w-full grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-2 px-1 text-left sm:grid-cols-[5rem_minmax(0,1fr)_auto]">
                <span className="text-xs tabular-nums text-slate-400">{formatBusinessDate(span.startMs, "time")}–{span.isLive ? "现在" : formatBusinessDate(span.endMs, "time")}</span>
                <span className="flex min-w-0 items-center gap-2 font-semibold text-slate-200">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md" style={{ backgroundColor: `${span.color}22`, color: span.color }}>{span.kind === "activity" ? <TreePine size={15} /> : span.kind === "neutral" ? <Clock3 size={15} /> : <Bike size={15} />}</span>
                  <span className="truncate">{span.label}</span>
                  {span.isLive && <i className="timer-dot h-2 w-2 shrink-0 rounded-full bg-aqua" />}
                </span>
                <span className="flex items-center gap-2 text-xs tabular-nums text-slate-500"><TimelineDurationAmount seconds={(span.endMs - span.startMs) / 1000} /><ChevronDown size={15} className={`transition-transform ${expanded ? "rotate-180" : ""}`} /></span>
              </button>
              {expanded && item && <TimelineRecordDetails item={item} onDelete={onDelete} deletingId={deletingId} rewardRateMin={rewardRateMin} rewardRateMax={rewardRateMax} />}
              {expanded && span.isLive && <div className="mb-2 ml-[4.9rem] rounded-lg border border-aqua/20 bg-aqua/10 p-3 text-xs text-aqua sm:ml-[5.4rem]">{span.kind === "neutral" ? "正在记录中性时间。" : "正在计时，结束后将在这里显示评分与结算结果。"}</div>}
            </div>
          );
          })}
          </div>
        </details>
      )}
    </div>
  );
}

function Panel({ title, icon, children, className = "", id }: { title: string; icon: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`surface-card p-4 sm:p-5 ${className}`}>
      <div className="mb-4 flex items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line/80 bg-elevated/90 text-aqua">{icon}</div>
        <h2 className="text-base font-semibold text-slate-100">{title}</h2>
      </div>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

function CategorySettingsEditor({
  title,
  first = false,
  categories,
  newName,
  newColor,
  editingCategoryId,
  savingCategoryId,
  enabled = true,
  onNewNameChange,
  onNewColorChange,
  onToggleColor,
  onColorChange,
  onDelete,
  onAdd,
}: {
  title: string;
  first?: boolean;
  categories: UserCategory[];
  newName: string;
  newColor: string;
  editingCategoryId: string | null;
  savingCategoryId: string | null;
  enabled?: boolean;
  onNewNameChange: (value: string) => void;
  onNewColorChange: (value: string) => void;
  onToggleColor: (id: string) => void;
  onColorChange: (category: UserCategory, color: string) => Promise<void>;
  onDelete: (category: UserCategory) => Promise<void>;
  onAdd: () => void;
}) {
  return (
    <section className={first ? "" : "mt-5 border-t border-line pt-4"}>
      <p className="mb-3 text-sm font-semibold text-slate-300">{title}</p>
      {!enabled && <p className="mb-3 rounded-lg border border-coral/30 bg-coral/10 px-3 py-2 text-xs leading-5 text-coral">数据库升级后即可管理中性项目</p>}
      <div className="mb-4 flex max-h-48 flex-col gap-2 overflow-y-auto">
        {categories.map(category => (
          <div key={category.id} className="rounded-lg bg-elevated px-3 py-2.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <button disabled={!enabled || savingCategoryId !== null} aria-label={`更改${category.name}颜色`} title={`更改${category.name}颜色`} onClick={() => onToggleColor(category.id)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-canvas transition hover:border-slate-500 disabled:opacity-50">
                  <span className="h-5 w-5 rounded-[4px]" style={{ backgroundColor: category.color }} />
                </button>
                <span className="truncate font-semibold">{category.name}</span>
              </div>
              <button disabled={!enabled} aria-label={`删除项目 ${category.name}`} onClick={() => void onDelete(category)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-line hover:text-coral disabled:opacity-40">
                <Trash2 size={15} />
              </button>
            </div>
            {editingCategoryId === category.id && (
              <div className="mt-2 grid grid-cols-8 gap-1.5 border-t border-line/70 pt-2">
                {colorPalette.map(color => (
                  <button disabled={!enabled || savingCategoryId !== null} aria-label={`将${category.name}改为颜色 ${color}`} key={color} onClick={() => void onColorChange(category, color)} className={`aspect-square w-full rounded-[5px] border-2 transition disabled:opacity-50 ${category.color === color ? "border-white" : "border-transparent"}`} style={{ backgroundColor: color }} />
                ))}
              </div>
            )}
          </div>
        ))}
        {categories.length === 0 && <p className="py-3 text-center text-sm text-slate-500">暂无项目</p>}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_44px] gap-2">
        <input disabled={!enabled} className="h-11 min-w-0 rounded-lg border border-line bg-canvas px-3 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-aqua disabled:opacity-40" placeholder={`${title}名称`} value={newName} onChange={event => onNewNameChange(event.target.value)} />
        <button disabled={!enabled} aria-label={`添加${title}`} onClick={onAdd} className="flex h-11 w-11 items-center justify-center rounded-lg bg-aqua text-ink transition hover:brightness-110 disabled:opacity-40"><Plus size={18} /></button>
        <div className="col-span-2 grid grid-cols-8 gap-1.5">
          {colorPalette.map(color => (
            <button disabled={!enabled} aria-label={`选择颜色 ${color}`} key={color} onClick={() => onNewColorChange(color)} className={`aspect-square w-full rounded-[5px] border-2 transition hover:brightness-110 disabled:opacity-40 ${newColor === color ? "border-white shadow-sm" : "border-transparent"}`} style={{ backgroundColor: color }} />
          ))}
        </div>
      </div>
    </section>
  );
}

function Metric({ label, value, compact = false }: { label: string; value: string; compact?: boolean }) {
  return <div className="min-w-0 px-1.5"><p className="text-xs text-slate-500">{label}</p><p className={`mt-1 flex min-h-5 items-center justify-center font-semibold tabular-nums leading-4 text-slate-200 ${compact ? "break-all text-[11px] sm:text-sm" : "text-sm sm:text-base"}`}>{value}</p></div>;
}

function FocusScoreControl({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <div className="rounded-lg border border-line/80 bg-elevated px-3 py-2.5">
      <div className="mb-1 flex items-center justify-between">
        <label className="text-xs font-semibold text-slate-300">成长效率</label>
        <span className="rounded-md bg-aqua/10 px-2 py-0.5 text-lg font-semibold tabular-nums text-aqua">{formatMinutes(value)}</span>
      </div>
      <input aria-label="成长效率" className="focus-slider h-8 w-full" style={scoreSliderStyle(value, "aqua")} type="range" min="0" max="10" step="0.5" value={value} onChange={event => onChange(Number(event.target.value))} />
      <div className="flex justify-between text-[10px] text-slate-600"><span>0</span><span>5</span><span>10</span></div>
    </div>
  );
}

function EntertainmentScoreControl({
  value,
  onChange,
  maximumAdjustmentPercent,
}: {
  value: number;
  onChange: (value: number) => void;
  maximumAdjustmentPercent: number;
}) {
  const adjustment = calculateEntertainmentCharge(0, value, maximumAdjustmentPercent).adjustmentPercent;
  const summary = adjustment > 0
    ? `额外扣除 ${formatMinutes(adjustment)}%`
    : adjustment < 0
      ? `减少扣除 ${formatMinutes(Math.abs(adjustment))}%`
      : "按原时长扣除";
  const tone = adjustment > 0 ? "text-coral" : adjustment < 0 ? "text-emerald-400" : "text-slate-300";

  return (
    <div className="rounded-lg border border-line/80 bg-elevated px-3 py-2.5">
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <label className="text-xs font-semibold text-slate-300">游玩体验</label>
          <span className={`text-[11px] tabular-nums ${tone}`}>{summary}</span>
        </div>
        <span className={`rounded-md bg-coral/10 px-2 py-0.5 text-lg font-semibold tabular-nums ${tone}`}>{formatMinutes(value)}</span>
      </div>
      <input aria-label="游玩体验" className="focus-slider h-8 w-full" style={scoreSliderStyle(value, "coral")} type="range" min="0" max="10" step="0.5" value={value} onChange={event => onChange(Number(event.target.value))} />
      <div className="flex justify-between text-[10px] text-slate-600"><span>0</span><span>5</span><span>10</span></div>
    </div>
  );
}

function QuotaFlowMetric({ label, minutes, tone, explanation, onExplain }: { label: string; minutes: number; tone: string; explanation: MetricExplanation; onExplain: (explanation: MetricExplanation) => void }) {
  const parts = durationParts(minutes);
  return (
    <div className="min-w-0 bg-canvas/55 px-2 py-2 text-center">
      <div className="flex h-4 items-center justify-center gap-0.5 text-[11px] text-slate-500"><span>{label}</span><MetricInfoButton explanation={explanation} onOpen={onExplain} /></div>
      <p className={`mt-0.5 whitespace-nowrap font-semibold tabular-nums leading-5 ${tone}`} aria-label={`${label}${formatHoursAndMinutes(minutes, true)}`}>
        <span className="text-xs">{parts.sign}</span>
        {parts.hours > 0 && <><span className="text-base">{parts.hours}</span><span className="text-[9px] font-normal text-slate-600">小时</span></>}
        <span className={parts.hours > 0 ? "text-xs" : "text-base"}>{parts.minutes}</span><span className="text-[9px] font-normal text-slate-600">分钟</span>
      </p>
    </div>
  );
}

function QuotaBalanceAmount({
  minutes,
  label = "时间余额",
  compact = false,
  secondary = false,
  showSeconds = false,
  tone,
}: {
  minutes: number;
  label?: string;
  compact?: boolean;
  secondary?: boolean;
  showSeconds?: boolean;
  tone?: string;
}) {
  const totalSeconds = Math.max(0, Math.round(Math.abs(minutes) * 60));
  const parts = showSeconds
    ? {
        sign: minutes > 0 ? "+" : minutes < 0 ? "-" : "",
        hours: Math.floor(totalSeconds / 3600),
        minutes: Math.floor((totalSeconds % 3600) / 60),
        seconds: totalSeconds % 60,
      }
    : { ...durationParts(minutes), seconds: 0 };
  const hourClass = secondary
    ? "text-xl sm:text-2xl"
    : compact ? "text-3xl sm:text-4xl" : "text-4xl sm:text-5xl";
  const minuteClass = parts.hours > 0
    ? secondary ? "text-sm sm:text-base" : compact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"
    : hourClass;
  const unitClass = secondary ? "text-[9px] sm:text-[10px]" : compact ? "text-xs sm:text-sm" : "text-base sm:text-lg";
  const minuteUnitClass = secondary ? "text-[8px] sm:text-[9px]" : compact ? "text-[10px] sm:text-xs" : "text-sm sm:text-base";
  return (
    <div className="flex h-10 items-end">
      <p className={`flex items-baseline whitespace-nowrap font-semibold tabular-nums tracking-normal ${minutes < 0 ? "text-coral" : tone || "text-slate-100"}`} aria-label={`${label}${showSeconds ? formatHoursMinutesAndSeconds(minutes) : formatHoursAndMinutes(minutes)}`}>
        {parts.sign === "-" && <span className={`mr-0.5 ${secondary ? "text-sm sm:text-base" : compact ? "text-xl sm:text-2xl" : "text-2xl sm:text-3xl"}`}>-</span>}
        {parts.hours > 0 && <><span className={hourClass}>{parts.hours}</span><span className={`ml-0.5 font-medium text-slate-400 ${unitClass}`}>小时</span></>}
        <span className={`ml-1 ${minuteClass}`}>{parts.minutes}</span><span className={`ml-0.5 font-medium text-slate-500 ${minuteUnitClass}`}>分钟</span>
        {showSeconds && <><span className="ml-1 text-sm sm:text-base">{parts.seconds}</span><span className="ml-0.5 text-[8px] font-medium text-slate-500 sm:text-[9px]">秒</span></>}
      </p>
    </div>
  );
}

function DashboardAverageMetric({
  label,
  value,
  kind,
  signed = false,
  tone,
  explanation,
  onExplain,
}: {
  label: string;
  value: number;
  kind: "score" | "duration";
  signed?: boolean;
  tone: string;
  explanation: MetricExplanation;
  onExplain: (explanation: MetricExplanation) => void;
}) {
  const parts = durationParts(value);
  return (
    <div className="min-w-0 bg-canvas/70 px-2 py-3 text-center">
      <div className="flex h-5 items-center justify-center gap-0.5 whitespace-nowrap text-[11px] text-slate-500"><span>{label}</span><MetricInfoButton explanation={explanation} onOpen={onExplain} /></div>
      {kind === "score" ? (
        <p className={`mt-1 whitespace-nowrap font-semibold tabular-nums ${tone}`} aria-label={`${label}${formatMinutes(value)}分`}>
          <span className="text-xl">{formatMinutes(value)}</span><span className="ml-0.5 text-[9px] font-normal text-slate-500">分</span>
        </p>
      ) : (
        <p className={`mt-1 flex items-baseline justify-center whitespace-nowrap font-semibold tabular-nums ${tone}`} aria-label={`${label}${formatHoursAndMinutes(value, signed)}`}>
          {signed && parts.sign && <span className="mr-0.5 text-sm">{parts.sign}</span>}
          {parts.hours > 0 && <><span className="text-lg">{parts.hours}</span><span className="ml-0.5 text-[9px] font-normal text-slate-500">小时</span></>}
          <span className={`ml-0.5 ${parts.hours > 0 ? "text-sm" : "text-lg"}`}>{parts.minutes}</span><span className="ml-0.5 text-[9px] font-normal text-slate-500">分钟</span>
        </p>
      )}
    </div>
  );
}

function PeriodReviewSummary({ review, period }: { review: PeriodReview; period: Period }) {
  const periodLabel = period === "week" ? "近7日复盘" : period === "month" ? "近30日复盘" : "本年复盘";
  const comparisonLabel = period === "year" ? "较上年同期" : "较上一周期";
  const comparison = review.pointsChangePercent === null && review.playChangePercent === null
    ? "暂无上一周期数据"
    : `积分 ${review.pointsChangePercent === null ? "暂无" : formatSignedPercent(review.pointsChangePercent)} · 游玩 ${review.playChangePercent === null ? "暂无" : formatSignedPercent(review.playChangePercent)}`;
  const items = [
    {
      label: "成长主力",
      value: review.topGrowthCategory || "暂无记录",
      detail: review.topGrowthCategory ? `贡献 ${formatHoursAndMinutes(review.topGrowthMinutes)}` : "本期还没有成长数据",
      tone: "text-aqua",
    },
    {
      label: "游玩峰值",
      value: review.peakPlayDate || "暂无记录",
      detail: review.peakPlayDate ? `扣除 ${formatHoursAndMinutes(review.peakPlayMinutes)}` : "本期还没有游玩数据",
      tone: "text-coral",
    },
    {
      label: comparisonLabel,
      value: comparison,
      detail: "均按相同天数比较",
      tone: "text-slate-200",
    },
    {
      label: "每日目标达成",
      value: `${review.goalHitDays} / ${review.days} 天`,
      detail: `达成率 ${formatMinutes(review.goalHitRate)}%`,
      tone: review.goalHitRate >= 60 ? "text-emerald-400" : "text-slate-200",
    },
    {
      label: "时间余额变化",
      value: formatHoursAndMinutes(review.balanceDeltaMinutes, true),
      detail: `其中生息 ${formatHoursAndMinutes(review.interestDeltaMinutes, true)}`,
      tone: review.balanceDeltaMinutes >= 0 ? "text-emerald-400" : "text-coral",
    },
  ];
  return (
    <section aria-label={periodLabel} className="border-y border-line/70 bg-canvas/35">
      <div className="flex items-center justify-between px-3 py-2.5">
        <h3 className="text-sm font-semibold text-slate-300">{periodLabel}</h3>
        <span className="text-[10px] text-slate-600">截至昨日 · 评分后口径</span>
      </div>
      <div className="grid grid-cols-1 border-t border-line/60 sm:grid-cols-2">
        {items.map((item, index) => (
          <div key={item.label} className={`min-w-0 px-3 py-3 ${index > 0 ? "border-t border-line/60" : ""} ${index === items.length - 1 ? "sm:col-span-2" : "sm:[&:nth-child(2)]:border-t-0 sm:[&:nth-child(even)]:border-l sm:[&:nth-child(even)]:border-line/60"}`}>
            <p className="text-[11px] text-slate-500">{item.label}</p>
            <p className={`mt-1 break-words text-sm font-semibold tabular-nums ${item.tone}`}>{item.value}</p>
            <p className="mt-0.5 text-[10px] tabular-nums text-slate-600">{item.detail}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function InlineDurationAmount({ minutes, emphasis = "compact" }: { minutes: number; emphasis?: "compact" | "summary" }) {
  const parts = durationParts(Math.max(0, minutes));
  const hourClass = emphasis === "summary" ? "text-sm" : "text-xs";
  const minuteClass = emphasis === "summary" ? "text-xs" : "text-[11px]";
  return (
    <span className="inline-flex items-baseline whitespace-nowrap font-semibold tabular-nums" aria-label={formatHoursAndMinutes(minutes)}>
      {parts.hours > 0 && <><span className={hourClass}>{parts.hours}</span><span className="ml-0.5 text-[9px] font-normal opacity-60">小时</span></>}
      <span className={`ml-0.5 ${parts.hours > 0 ? minuteClass : hourClass}`}>{parts.minutes}</span><span className="ml-0.5 text-[9px] font-normal opacity-60">分钟</span>
    </span>
  );
}

function TimelineDurationAmount({ seconds, emphasis = "compact" }: { seconds: number; emphasis?: "compact" | "summary" }) {
  return <InlineDurationAmount minutes={Math.max(0, seconds) / 60} emphasis={emphasis} />;
}

function ChartHeading({ title, meta }: { title: string; meta: string }) {
  return (
    <div className="flex items-center justify-between px-0.5">
      <h3 className="text-sm font-semibold text-slate-300">{title}</h3>
      <span className="text-xs text-slate-600">{meta}</span>
    </div>
  );
}
