"use client";

import { addDays, endOfDay, format, isAfter, isSameDay, parseISO, startOfDay, startOfYear } from "date-fns";
import { ArrowDown, ArrowUp, BarChart3, Bike, CheckCircle2, ChevronDown, CircleStop, Dices, Gamepad2, Gauge, Gift, LogOut, Moon, Play, Plus, RefreshCw, Route, Settings, Sparkles, Sun, Trash2, TreePine, Volume2, VolumeX, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { supabase } from "@/lib/supabase";
import { ActiveTimer, ActivityRecord, colorPalette, EntertainmentSpend, GoalReward, GoalRewardType, Period, ThemeMode, TimerKind, UserCategory, UserSettings } from "@/lib/types";
import { calculateActivityRewardRange, calculateActivityRewards, calculateEntertainmentCharge, calculateGoalBonusRange, calculateLuckIndex, calculateRollingEntertainmentAverageHours, calculateStoredMinutes, drawRewardRate, GOAL_DEFINITIONS, sumGoalRoundPoints, sumRollingPoints } from "@/lib/calculations";

const DAILY_TARGET = 80;
const ROLLING_WEEK_DAYS = 7;
const ROLLING_MONTH_DAYS = 30;
const ROLLING_WEEK_TARGET = DAILY_TARGET * ROLLING_WEEK_DAYS;
const ROLLING_MONTH_TARGET = DAILY_TARGET * ROLLING_MONTH_DAYS;
const DEFAULT_REWARD_RATE_MIN = 2;
const DEFAULT_REWARD_RATE_MAX = 6;
const DEFAULT_ENTERTAINMENT_ADJUSTMENT_PERCENT = 30;
const DAILY_POINT_TICK_STEP = 10;
const HOUR_TICK_STEP = 2;
const recordStoragePrefix = "pleasure-records-";
const spendStoragePrefix = "pleasure-spends-";
const goalRewardStoragePrefix = "pleasure-goal-rewards-";
const soundStorageKey = "pleasure-sounds-enabled";
const themeStorageKey = "pleasure-theme";
const chartTooltipStyle = {
  backgroundColor: "rgb(var(--panel-rgb))",
  border: "1px solid rgb(var(--line-rgb))",
  borderRadius: 8,
  boxShadow: "0 12px 30px rgba(0, 0, 0, 0.28)",
};
const chartLabelStyle = { color: "rgb(var(--slate-300-rgb))" };
const chartTick = { fill: "rgb(var(--slate-400-rgb))", fontSize: 11 };

function readLocal<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try { const v = window.localStorage.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; }
}

function writeLocal(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(key, JSON.stringify(value));
}

function clampNumber(value: number, min: number, max: number) { return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min)); }
function halfPointScore(value: unknown, fallback: number) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.round(clampNumber(numeric, 0, 10) * 2) / 2;
}
function formatMinutes(value: number) { return Number(value.toFixed(1)).toLocaleString("zh-CN", { maximumFractionDigits: 1 }); }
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
function rewardTier(rate: number, minimum: number, maximum: number) {
  if (maximum === minimum) return { label: "固定奖励", tone: "text-aqua", glow: "reward-glow-advanced" };
  const progress = (rate - minimum) / (maximum - minimum);
  if (progress >= 0.85) return { label: "闪耀掉落", tone: "text-amber-300", glow: "reward-glow-legendary" };
  if (progress >= 0.6) return { label: "稀有奖励", tone: "text-fuchsia-300", glow: "reward-glow-rare" };
  if (progress >= 0.3) return { label: "进阶奖励", tone: "text-aqua", glow: "reward-glow-advanced" };
  return { label: "成长收获", tone: "text-emerald-300", glow: "reward-glow-standard" };
}
function createSteppedTicks(minimum: number, maximum: number, step: number) {
  const count = Math.round((maximum - minimum) / step);
  return Array.from({ length: count + 1 }, (_, index) => minimum + index * step);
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

function playCue(kind: TimerKind, enabled: boolean) {
  const context = unlockAudio(enabled);
  if (!context) return;

  const scheduleNotes = () => {
    const notes = kind === "activity" ? [523.25, 659.25, 783.99] : [246.94, 196, 164.81];
    const start = context.currentTime + 0.01;
    notes.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const noteStart = start + index * 0.09;
      oscillator.type = kind === "activity" ? "sine" : "triangle";
      oscillator.frequency.setValueAtTime(frequency, noteStart);
      gain.gain.setValueAtTime(0.0001, noteStart);
      gain.gain.exponentialRampToValueAtTime(kind === "activity" ? 0.12 : 0.075, noteStart + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteStart + 0.16);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(noteStart);
      oscillator.stop(noteStart + 0.18);
    });
  };

  if (context.state === "running") scheduleNotes();
  else void context.resume().then(scheduleNotes).catch(() => undefined);
}
function contrastTextColor(hex: string) {
  const value = hex.replace("#", "");
  if (value.length !== 6) return "#FFFFFF";
  const [r, g, b] = [0, 2, 4].map(offset => Number.parseInt(value.slice(offset, offset + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 156 ? "#111513" : "#FFFFFF";
}
function fallbackCategoryColor(name: string) {
  const hash = Array.from(name).reduce((total, character) => total + character.charCodeAt(0), 0);
  return colorPalette[hash % colorPalette.length];
}
function periodStart(period: Period) {
  const now = new Date();
  if (period === "week") return startOfDay(addDays(now, -(ROLLING_WEEK_DAYS - 1)));
  if (period === "month") return startOfDay(addDays(now, -(ROLLING_MONTH_DAYS - 1)));
  return startOfYear(now);
}
function chartLabel(date: Date, period: Period) {
  if (period === "week") return ["日","一","二","三","四","五","六"][date.getDay()];
  if (period === "month") return format(date, "MM/dd");
  return format(date, "MM月");
}
function mergeGoalRewards(current: GoalReward[], incoming: GoalReward[]) {
  return Array.from(new Map([...incoming, ...current].map(reward => [reward.id, reward])).values())
    .sort((a, b) => parseISO(b.awarded_at).getTime() - parseISO(a.awarded_at).getTime());
}
function goalRewardLabel(type: GoalRewardType) {
  return GOAL_DEFINITIONS.find(goal => goal.type === type)?.label || "目标奖励";
}

type HistoryItem = {
  id: string;
  kind: "activity" | "spend" | "reward";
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
  adjustment_percent?: number | null;
  duration_seconds?: number | null;
  reward_type?: GoalRewardType;
  bonus_points?: number;
  reward_rate?: number | null;
};

type SettlementReveal = {
  activity: ActivityRecord;
  goalRewards: GoalReward[];
  rangeMinimum: number;
  rangeMaximum: number;
  revealed: boolean;
};

export default function Home() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState("");
  const [authLoading, setAuthLoading] = useState(true);

  // ---------- auth ----------
  useEffect(() => {
    const client = supabase;
    if (!client) { setAuthLoading(false); return; }
    client.auth.getSession().then(({ data: { session } }) => {
      if (!session) { router.replace("/login"); return; }
      setUserId(session.user.id);
      setUserEmail(session.user.email || "");
      setAuthLoading(false);
    });
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (!session) router.replace("/login"); else { setUserId(session.user.id); setUserEmail(session.user.email || ""); }
    });
    return () => subscription.unsubscribe();
  }, []);

  // ---------- state ----------
  const [categories, setCategories] = useState<UserCategory[]>([]);
  const [records, setRecords] = useState<ActivityRecord[]>([]);
  const [spends, setSpends] = useState<EntertainmentSpend[]>([]);
  const [goalRewards, setGoalRewards] = useState<GoalReward[]>([]);
  const [activeTimer, setActiveTimer] = useState<ActiveTimer | null>(null);
  const [selectedCat, setSelectedCat] = useState("");
  const [hours, setHours] = useState("1");
  const [minutes, setMinutes] = useState("0");
  const [focusScore, setFocusScore] = useState(10);
  const [spendMinutes, setSpendMinutes] = useState("");
  const [entertainmentScore, setEntertainmentScore] = useState(5);
  const [period, setPeriod] = useState<Period>("week");
  const [syncState, setSyncState] = useState<"cloud" | "local">("local");
  const [showCatModal, setShowCatModal] = useState(false);
  const [showLongGoals, setShowLongGoals] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState<string>(colorPalette[0]);
  const [catMsg, setCatMsg] = useState("");
  const [highlightedLine, setHighlightedLine] = useState<string | null>(null);
  const [displayCount, setDisplayCount] = useState(10);
  const [saving, setSaving] = useState<"activity" | "spend" | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [timerAction, setTimerAction] = useState<"starting" | "finishing" | null>(null);
  const [timerNow, setTimerNow] = useState(() => Date.now());
  const [timerSchemaReady, setTimerSchemaReady] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [rewardRateMin, setRewardRateMin] = useState(DEFAULT_REWARD_RATE_MIN);
  const [rewardRateMax, setRewardRateMax] = useState(DEFAULT_REWARD_RATE_MAX);
  const [rewardRateMinInput, setRewardRateMinInput] = useState(String(DEFAULT_REWARD_RATE_MIN));
  const [rewardRateMaxInput, setRewardRateMaxInput] = useState(String(DEFAULT_REWARD_RATE_MAX));
  const [entertainmentAdjustmentPercent, setEntertainmentAdjustmentPercent] = useState(DEFAULT_ENTERTAINMENT_ADJUSTMENT_PERCENT);
  const [entertainmentAdjustmentInput, setEntertainmentAdjustmentInput] = useState(String(DEFAULT_ENTERTAINMENT_ADJUSTMENT_PERCENT));
  const [settingsSchemaReady, setSettingsSchemaReady] = useState(true);
  const [entertainmentRatingSchemaReady, setEntertainmentRatingSchemaReady] = useState(true);
  const [goalSchemaReady, setGoalSchemaReady] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settlementReveal, setSettlementReveal] = useState<SettlementReveal | null>(null);
  const goalClaimInFlight = useRef(false);
  const revealTimeoutRef = useRef<number | null>(null);
  const rememberedScoresUserRef = useRef<string | null>(null);

  // ---------- toast ----------
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  function showToast(msg: string, type: "success" | "error" = "success") {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 2200);
  }

  useEffect(() => {
    setSoundEnabled(readLocal(soundStorageKey, true));
    setTheme(readLocal<ThemeMode>(themeStorageKey, "dark"));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    themeMeta?.setAttribute("content", theme === "dark" ? "#0D0F0E" : "#F4F7F5");
    writeLocal(themeStorageKey, theme);
  }, [theme]);

  useEffect(() => {
    if (!activeTimer || timerAction === "finishing") return;
    setTimerNow(Date.now());
    const interval = window.setInterval(() => setTimerNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [activeTimer, timerAction]);

  useEffect(() => () => {
    if (revealTimeoutRef.current !== null) window.clearTimeout(revealTimeoutRef.current);
  }, []);

  useEffect(() => {
    if (categories.length === 0) setSelectedCat("");
    else if (!categories.some(category => category.name === selectedCat)) setSelectedCat(categories[0].name);
  }, [categories, selectedCat]);

  const claimGoalRewards = useCallback(async () => {
    if (!supabase || !userId || goalClaimInFlight.current) return [] as GoalReward[];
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
  }, [userId]);

  // ---------- load records ----------
  useEffect(() => {
    const rk = recordStoragePrefix + (userId || "local");
    const sk = spendStoragePrefix + (userId || "local");
    const gk = goalRewardStoragePrefix + (userId || "local");
    setRecords(readLocal(rk, [])); setSpends(readLocal(sk, [])); setGoalRewards(readLocal(gk, []));
   const recClient = supabase;
   if (!recClient || !userId) return;
   setSyncState("cloud");
   const uid = userId;

   const load = async () => {
     const [{ data: rd }, { data: sd }, { data: td, error: timerError }, { data: cd }, { data: settingsData, error: settingsError }, { data: adjustmentData, error: adjustmentError }, { data: goalData, error: goalError }] = await Promise.all([
       recClient.from("activity_records").select("*").eq("user_id", uid).order("created_at", { ascending: false }),
       recClient.from("entertainment_spends").select("*").eq("user_id", uid).order("created_at", { ascending: false }),
       recClient.from("active_timers").select("*").eq("user_id", uid).eq("is_running", true).maybeSingle(),
       recClient.from("categories").select("*").eq("user_id", uid).is("archived_at", null).order("created_at"),
       recClient.from("user_settings").select("user_id, entertainment_minutes_per_point, reward_rate_min, reward_rate_max, theme, sound_enabled, updated_at").eq("user_id", uid).maybeSingle(),
       recClient.from("user_settings").select("entertainment_adjustment_percent").eq("user_id", uid).maybeSingle(),
       recClient.from("goal_rewards").select("*").eq("user_id", uid).order("awarded_at", { ascending: false }),
     ]);
      if (rd) { setRecords(rd as ActivityRecord[]); writeLocal(rk, rd); }
      if (sd) { setSpends(sd as EntertainmentSpend[]); writeLocal(sk, sd); }
      if (rd && sd && rememberedScoresUserRef.current !== uid) {
        const latestGrowth = (rd as ActivityRecord[]).find(record => Number.isFinite(Number(record.focus_score)));
        const latestPlay = (sd as EntertainmentSpend[]).find(spend => spend.enjoyment_score !== null && spend.enjoyment_score !== undefined);
        if (latestGrowth) setFocusScore(halfPointScore(latestGrowth.focus_score, 10));
        if (latestPlay) setEntertainmentScore(halfPointScore(latestPlay.enjoyment_score, 5));
        rememberedScoresUserRef.current = uid;
      }
      if (!timerError) { setActiveTimer((td as ActiveTimer | null) ?? null); setTimerSchemaReady(true); }
      else if (timerError.code === "42P01" || timerError.message.toLowerCase().includes("active_timers")) setTimerSchemaReady(false);
      if (cd) setCategories(cd as UserCategory[]);
      if (!goalError) {
        const loadedRewards = (goalData || []) as GoalReward[];
        setGoalRewards(loadedRewards); writeLocal(gk, loadedRewards);
        setGoalSchemaReady(true);
        await claimGoalRewards();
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
          const initialSettings = {
            user_id: uid,
            entertainment_minutes_per_point: (DEFAULT_REWARD_RATE_MIN + DEFAULT_REWARD_RATE_MAX) / 2,
            reward_rate_min: DEFAULT_REWARD_RATE_MIN,
            reward_rate_max: DEFAULT_REWARD_RATE_MAX,
            theme: "dark", sound_enabled: true,
          };
          if (adjustmentError) await recClient.from("user_settings").insert(initialSettings);
          else await recClient.from("user_settings").insert({
            ...initialSettings,
            entertainment_adjustment_percent: DEFAULT_ENTERTAINMENT_ADJUSTMENT_PERCENT,
          });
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
    };
    load();

    const channel = recClient.channel(`pleasure-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "activity_records", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "entertainment_spends", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "active_timers", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "categories", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "user_settings", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "goal_rewards", filter: `user_id=eq.${userId}` }, load)
      .subscribe();
    return () => { recClient.removeChannel(channel); };
  }, [claimGoalRewards, userId]);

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
    const activityEarned = records.reduce((s, i) => s + Number(i.earned_minutes), 0);
    const rewardEarned = goalRewards.reduce((s, i) => s + Number(i.earned_minutes), 0);
    const spent = spends.reduce((s, i) => s + i.minutes, 0);
    const today = records.filter(i => isSameDay(parseISO(i.created_at), new Date()));
    const earned = activityEarned + rewardEarned;
    return { activityEarned, rewardEarned, earned, spent, balance: earned - spent, todayPoints: today.reduce((s, i) => s + i.points, 0), todayHours: today.reduce((s, i) => s + i.decimal_hours, 0) };
  }, [goalRewards, records, spends]);

  const preview = useMemo(() => {
    const h = clampNumber(Number(hours), 0, 24), m = clampNumber(Number(minutes), 0, 59);
    const result = calculateActivityRewardRange(h * 3600 + m * 60, focusScore, rewardRateMin, rewardRateMax);
    return {
      decimal: result.decimalHours,
      points: result.points,
      earnedMinimum: result.minimumEarnedMinutes,
      earnedMaximum: result.maximumEarnedMinutes,
    };
  }, [focusScore, hours, minutes, rewardRateMax, rewardRateMin]);

  const liveElapsedSeconds = activeTimer ? elapsedSeconds(activeTimer.started_at, timerNow) : 0;
  const timerPreview = useMemo(() => {
    const result = calculateActivityRewardRange(liveElapsedSeconds, focusScore, rewardRateMin, rewardRateMax);
    return {
      decimal: result.decimalHours,
      points: result.points,
      earnedMinimum: result.minimumEarnedMinutes,
      earnedMaximum: result.maximumEarnedMinutes,
    };
  }, [focusScore, liveElapsedSeconds, rewardRateMax, rewardRateMin]);

  const entertainmentTimerPreview = useMemo(
    () => calculateEntertainmentCharge(liveElapsedSeconds / 60, entertainmentScore, entertainmentAdjustmentPercent),
    [entertainmentAdjustmentPercent, entertainmentScore, liveElapsedSeconds],
  );
  const manualEntertainmentPreview = useMemo(
    () => calculateEntertainmentCharge(Number(spendMinutes) || 0, entertainmentScore, entertainmentAdjustmentPercent),
    [entertainmentAdjustmentPercent, entertainmentScore, spendMinutes],
  );

  const rolling7Points = useMemo(() => {
    return sumRollingPoints(records, ROLLING_WEEK_DAYS);
  }, [records]);
  const rolling30Points = useMemo(() => {
    return sumRollingPoints(records, ROLLING_MONTH_DAYS);
  }, [records]);
  const rolling365Points = useMemo(() => sumRollingPoints(records, 365), [records]);

  const goalProgress = useMemo(() => {
    return GOAL_DEFINITIONS.map(goal => {
      const latestReward = goalRewards.find(reward => reward.reward_type === goal.type);
      const dailyClaimed = goal.type === "daily"
        && Boolean(latestReward)
        && isSameDay(parseISO(latestReward!.awarded_at), new Date());
      const currentPoints = goal.type === "daily"
        ? totals.todayPoints
        : sumGoalRoundPoints(records, goal.days, latestReward?.awarded_at);
      const previewBonus = calculateGoalBonusRange(goal.targetPoints, goal.bonusRate, rewardRateMin, rewardRateMax);
      return {
        ...goal,
        currentPoints,
        latestReward,
        dailyClaimed,
        bonusPoints: previewBonus.bonusPoints,
        minimumEarnedMinutes: previewBonus.minimumEarnedMinutes,
        maximumEarnedMinutes: previewBonus.maximumEarnedMinutes,
      };
    });
  }, [goalRewards, records, rewardRateMax, rewardRateMin, totals.todayPoints]);

  const targetGap = useMemo(() => {
    const weekGap = Number((rolling7Points - ROLLING_WEEK_TARGET).toFixed(1));
    const monthGap = Number((rolling30Points - ROLLING_MONTH_TARGET).toFixed(1));
    const todayGap = Number((totals.todayPoints - DAILY_TARGET).toFixed(1));
    return { weekGap, monthGap, todayGap };
  }, [rolling7Points, rolling30Points, totals.todayPoints]);

  // Entertainment time calculations (takes spend minutes, converts to hours)
  const todayEntertainment = useMemo(() => {
    const now = new Date();
    // Today's entertainment (spend minutes converted to hours)
    const todayMins = spends
      .filter(s => isSameDay(parseISO(s.created_at), now))
      .reduce((s, i) => s + actualSpendMinutes(i), 0);
    const todayHours = Number((todayMins / 60).toFixed(1));

    const actualSpends = spends.map(spend => ({ created_at: spend.created_at, minutes: actualSpendMinutes(spend) }));
    const weekAvgHours = Number(calculateRollingEntertainmentAverageHours(actualSpends, 7, now).toFixed(2));
    const monthAvgHours = Number(calculateRollingEntertainmentAverageHours(actualSpends, 30, now).toFixed(2));

    return { todayHours, weekAvgHours, monthAvgHours };
  }, [spends]);

  const trendData = useMemo(() => {
    const start = periodStart(period);
    const days = period === "week" ? ROLLING_WEEK_DAYS : period === "month" ? ROLLING_MONTH_DAYS : 12;
    return Array.from({ length: days }).map((_, i) => {
      const date = period === "year" ? new Date(new Date().getFullYear(), i, 1) : addDays(start, i);
      const next = period === "year" ? new Date(new Date().getFullYear(), i + 1, 1) : endOfDay(date);
      const pts = records.filter(r => { const c = parseISO(r.created_at); return !isAfter(start, c) && !isAfter(c, next); })
        .filter(r => period === "year" ? parseISO(r.created_at).getMonth() === i : isSameDay(parseISO(r.created_at), date))
        .reduce((s, r) => s + r.points, 0);
      const periodSpends = spends.filter(s => { const c = parseISO(s.created_at); return !isAfter(start, c) && !isAfter(c, next); })
        .filter(s => period === "year" ? parseISO(s.created_at).getMonth() === i : isSameDay(parseISO(s.created_at), date))
      const entMins = periodSpends.reduce((s, spend) => s + actualSpendMinutes(spend), 0);
      const deductedMins = periodSpends.reduce((s, spend) => s + Number(spend.minutes), 0);
      const earnedMins = records.filter(r => { const c = parseISO(r.created_at); return !isAfter(start, c) && !isAfter(c, next); })
        .filter(r => period === "year" ? parseISO(r.created_at).getMonth() === i : isSameDay(parseISO(r.created_at), date))
        .reduce((s, r) => s + r.earned_minutes, 0);
      const rewardMins = goalRewards.filter(reward => { const c = parseISO(reward.awarded_at); return !isAfter(start, c) && !isAfter(c, next); })
        .filter(reward => period === "year" ? parseISO(reward.awarded_at).getMonth() === i : isSameDay(parseISO(reward.awarded_at), date))
        .reduce((sum, reward) => sum + Number(reward.earned_minutes), 0);
      const storedMins = calculateStoredMinutes(earnedMins, rewardMins, deductedMins);
      return { label: chartLabel(date, period), 积分: Number(pts.toFixed(1)), 游玩: Number((entMins / 60).toFixed(2)), 储藏: Number((storedMins / 60).toFixed(2)) };
    });
  }, [goalRewards, period, records, spends]);

  const trendAxisScale = useMemo(() => {
    if (period === "year") return null;

    const pointMaximum = Math.max(100, ...trendData.map(item => item.积分));
    const pointDomainMaximum = Math.ceil(pointMaximum / DAILY_POINT_TICK_STEP) * DAILY_POINT_TICK_STEP;
    const hourValues = trendData.flatMap(item => [item.游玩, item.储藏]);
    const hourDomainMinimum = Math.floor(Math.min(0, ...hourValues) / HOUR_TICK_STEP) * HOUR_TICK_STEP;
    let hourDomainMaximum = Math.ceil(Math.max(0, ...hourValues) / HOUR_TICK_STEP) * HOUR_TICK_STEP;
    if (hourDomainMaximum === hourDomainMinimum) hourDomainMaximum += HOUR_TICK_STEP;

    return {
      pointDomain: [0, pointDomainMaximum] as [number, number],
      pointTicks: createSteppedTicks(0, pointDomainMaximum, DAILY_POINT_TICK_STEP),
      hourDomain: [hourDomainMinimum, hourDomainMaximum] as [number, number],
      hourTicks: createSteppedTicks(hourDomainMinimum, hourDomainMaximum, HOUR_TICK_STEP),
    };
  }, [period, trendData]);

  const categoryData = useMemo(() => {
    const start = periodStart(period);
    const periodRecords = records.filter(record => !isAfter(start, parseISO(record.created_at)) && !isAfter(parseISO(record.created_at), new Date()));
    const categoryNames = Array.from(new Set([...categories.map(category => category.name), ...periodRecords.map(record => record.category)]));
    return categoryNames.map(name => ({
      name,
      value: Number(periodRecords.filter(record => record.category === name).reduce((sum, record) => sum + record.decimal_hours, 0).toFixed(2)),
      color: categories.find(category => category.name === name)?.color || fallbackCategoryColor(name),
    }));
  }, [records, categories, period]);

  // ---------- unified history ----------
  const history = useMemo<HistoryItem[]>(() => {
    const acts: HistoryItem[] = records.map(r => ({
      id: r.id, kind: "activity" as const, created_at: r.created_at,
      category: r.category, hours: r.hours, minutes: r.minutes,
      focus_score: r.focus_score, points: r.points, earned_minutes: r.earned_minutes,
      duration_seconds: r.duration_seconds,
      reward_rate: r.entertainment_minutes_per_point
        ?? (Number(r.points) > 0 ? Number(r.earned_minutes) / Number(r.points) : null),
    }));
    const sps: HistoryItem[] = spends.map(s => ({
      id: s.id + "-spend", kind: "spend" as const, created_at: s.created_at,
      amount: s.minutes, actual_minutes: actualSpendMinutes(s), duration_seconds: s.duration_seconds,
      enjoyment_score: s.enjoyment_score, adjustment_percent: s.adjustment_percent,
    }));
    const rewards: HistoryItem[] = goalRewards.map(reward => ({
      id: reward.id + "-reward", kind: "reward" as const, created_at: reward.awarded_at,
      amount: Number(reward.earned_minutes), reward_type: reward.reward_type, bonus_points: Number(reward.bonus_points),
      reward_rate: Number(reward.entertainment_minutes_per_point),
    }));
    return [...acts, ...sps, ...rewards].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [goalRewards, records, spends]);

  // ---------- actions ----------
  async function loadExistingTimer() {
    if (!supabase || !userId) return;
    const { data } = await supabase.from("active_timers").select("*").eq("user_id", userId).eq("is_running", true).maybeSingle();
    setActiveTimer((data as ActiveTimer | null) ?? null);
  }

  async function startTimer(kind: TimerKind, category: string | null = null) {
    if (timerAction || saving) return;
    if (activeTimer) {
      showToast(activeTimer.kind === "activity" ? `${activeTimer.category}正在计时` : "游玩正在计时", "error");
      return;
    }
    if (!supabase || !userId) { showToast("云端连接不可用，无法开始计时", "error"); return; }
    if (!timerSchemaReady) { showToast("请先完成计时功能的数据库升级", "error"); return; }
    if (kind === "activity" && !category) { showToast("请先选择活动", "error"); return; }
    if (kind === "entertainment" && totals.balance <= 0) { showToast("当前没有可用游玩时间", "error"); return; }

    const now = new Date().toISOString();
    const item: ActiveTimer = {
      id: crypto.randomUUID(), user_id: userId, kind,
      category: kind === "activity" ? category : null,
      started_at: now, is_running: true, created_at: now,
    };
    playCue(kind, soundEnabled);
    setTimerAction("starting");
    try {
      await supabase.from("active_timers").delete().eq("user_id", userId).eq("is_running", false);
      const { data, error } = await supabase.from("active_timers").insert(item).select("*").single();
      if (error) {
        if (error.code === "23505") {
          await loadExistingTimer();
          showToast("另一台设备已有计时任务", "error");
        } else {
          if (error.code === "42P01" || error.message.toLowerCase().includes("active_timers")) setTimerSchemaReady(false);
          showToast(`开始失败：${error.message}`, "error");
        }
        return;
      }
      setActiveTimer(data as ActiveTimer);
      setTimerNow(Date.now());
      showToast(kind === "activity" ? `${category}开始计时` : "游玩已开始");
    } catch {
      showToast("网络连接失败，计时尚未开始", "error");
    } finally {
      setTimerAction(null);
    }
  }

  async function clearTimer(timerId: string) {
    if (!supabase || !userId) return false;
    const { error } = await supabase.from("active_timers").update({ is_running: false }).eq("id", timerId).eq("user_id", userId);
    if (error) { showToast(`结束计时失败：${error.message}`, "error"); return false; }
    setActiveTimer(current => current?.id === timerId ? null : current);
    return true;
  }

  async function insertOrLoadActivity(item: ActivityRecord) {
    if (!supabase || !userId) return { record: item, error: null as { code?: string; message: string } | null };
    const inserted = await supabase.from("activity_records").insert({ ...item, user_id: userId }).select("*").single();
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

  function presentSettlement(activity: ActivityRecord, claimedRewards: GoalReward[]) {
    if (revealTimeoutRef.current !== null) window.clearTimeout(revealTimeoutRef.current);
    setSettlementReveal({
      activity,
      goalRewards: claimedRewards,
      rangeMinimum: rewardRateMin,
      rangeMaximum: rewardRateMax,
      revealed: false,
    });
    revealTimeoutRef.current = window.setTimeout(() => {
      setSettlementReveal(current => current ? { ...current, revealed: true } : null);
      playCue("activity", soundEnabled);
      revealTimeoutRef.current = null;
    }, 1200);
  }

  async function finishActivityTimer() {
    if (!activeTimer || activeTimer.kind !== "activity" || timerAction || !supabase || !userId) return;
    if (!settingsSchemaReady) { showToast("请先完成随机奖励数据库升级", "error"); return; }
    unlockAudio(soundEnabled);
    const endedAt = new Date().toISOString();
    const endedAtMs = parseISO(endedAt).getTime();
    const seconds = Math.max(1, elapsedSeconds(activeTimer.started_at, endedAtMs));
    if (seconds > 86400) { showToast("单次成长时间最多24小时", "error"); return; }
    const drawnRewardRate = drawRewardRate(rewardRateMin, rewardRateMax, secureRandomValue());
    const reward = calculateActivityRewards(seconds, focusScore, drawnRewardRate);
    const item: ActivityRecord = {
      id: activeTimer.id, user_id: userId, profile_id: userId,
      category: activeTimer.category || "未分类",
      hours: Math.floor(seconds / 3600), minutes: Math.floor((seconds % 3600) / 60),
      decimal_hours: Number(reward.decimalHours.toFixed(6)), focus_score: focusScore,
      points: Number(reward.points.toFixed(4)), earned_minutes: Number(reward.earnedMinutes.toFixed(4)),
      entertainment_minutes_per_point: drawnRewardRate,
      duration_seconds: seconds, created_at: endedAt,
    };
    setTimerNow(endedAtMs);
    setTimerAction("finishing");
    try {
      const saved = await insertOrLoadActivity(item);
      if (saved.error || !saved.record) { showToast(`保存失败：${saved.error?.message || "未返回活动记录"}`, "error"); return; }
      const claimedRewards = await claimGoalRewards();
      const cleared = await clearTimer(activeTimer.id);
      if (!cleared) return;
      setRecords(current => [saved.record!, ...current.filter(record => record.id !== saved.record!.id)]);
      presentSettlement(saved.record, claimedRewards);
    } catch {
      showToast("网络连接失败，活动尚未结算", "error");
    } finally {
      setTimerAction(null);
    }
  }

  async function finishEntertainmentTimer() {
    if (!activeTimer || activeTimer.kind !== "entertainment" || timerAction || !supabase || !userId) return;
    if (!entertainmentRatingSchemaReady) { showToast("请先完成游玩体验数据库升级", "error"); return; }
    unlockAudio(soundEnabled);
    const endedAt = new Date().toISOString();
    const seconds = Math.max(1, elapsedSeconds(activeTimer.started_at, parseISO(endedAt).getTime()));
    if (seconds > 86400) { showToast("单次游玩最多24小时", "error"); return; }
    const actualMinutes = seconds / 60;
    const charge = calculateEntertainmentCharge(actualMinutes, entertainmentScore, entertainmentAdjustmentPercent);
    const amount = Number(charge.chargedMinutes.toFixed(4));
    const item: EntertainmentSpend = {
      id: activeTimer.id, user_id: userId, profile_id: userId,
      minutes: amount,
      actual_minutes: Number(actualMinutes.toFixed(4)),
      enjoyment_score: entertainmentScore,
      adjustment_percent: Number(charge.adjustmentPercent.toFixed(2)),
      duration_seconds: seconds, created_at: endedAt,
    };
    setTimerAction("finishing");
    try {
      const saved = await insertOrLoadSpend(item);
      if (saved.error || !saved.spend) { showToast(`保存失败：${saved.error?.message || "未返回游玩记录"}`, "error"); return; }
      const cleared = await clearTimer(activeTimer.id);
      if (!cleared) return;
      setSpends(current => [saved.spend!, ...current.filter(spend => spend.id !== saved.spend!.id)]);
      playCue("entertainment", soundEnabled);
      showToast(`实际 ${formatMinutes(actualMinutes)} 分钟，扣除 ${formatMinutes(amount)} 分钟`);
    } catch {
      showToast("网络连接失败，游玩时间尚未结算", "error");
    } finally {
      setTimerAction(null);
    }
  }

  async function persistSettings(nextMinimum: number, nextMaximum: number, nextTheme: ThemeMode, nextSoundEnabled: boolean, nextEntertainmentAdjustmentPercent: number) {
    if (!supabase || !userId || !settingsSchemaReady) {
      if (!settingsSchemaReady) showToast("请先完成个人设置的数据库升级", "error");
      return false;
    }
    setSavingSettings(true);
    const settingsPayload = {
      user_id: userId,
      entertainment_minutes_per_point: Number(((nextMinimum + nextMaximum) / 2).toFixed(2)),
      reward_rate_min: nextMinimum,
      reward_rate_max: nextMaximum,
      theme: nextTheme,
      sound_enabled: nextSoundEnabled,
      updated_at: new Date().toISOString(),
    };
    const { error } = entertainmentRatingSchemaReady
      ? await supabase.from("user_settings").upsert({
          ...settingsPayload,
          entertainment_adjustment_percent: nextEntertainmentAdjustmentPercent,
        })
      : await supabase.from("user_settings").upsert(settingsPayload);
    setSavingSettings(false);
    if (error) { showToast(`设置保存失败：${error.message}`, "error"); return false; }
    return true;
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

  async function addRecord() {
    if (saving) return;
    if (!settingsSchemaReady) { showToast("请先完成随机奖励数据库升级", "error"); return; }
    unlockAudio(soundEnabled);
    const h = clampNumber(Math.floor(Number(hours)), 0, 24), m = clampNumber(Math.floor(Number(minutes)), 0, 59);
    if (!selectedCat) { showToast("请先选择项目", "error"); return; }
    if (h === 0 && m === 0) { showToast("请填写时间", "error"); return; }
    const drawnRewardRate = drawRewardRate(rewardRateMin, rewardRateMax, secureRandomValue());
    const reward = calculateActivityRewards(h * 3600 + m * 60, focusScore, drawnRewardRate);
    const item: ActivityRecord = {
      id: crypto.randomUUID(), user_id: userId || undefined, profile_id: userId || "",
      category: selectedCat, hours: h, minutes: m, decimal_hours: Number(reward.decimalHours.toFixed(6)),
      focus_score: focusScore,
      points: Number(reward.points.toFixed(4)),
      earned_minutes: Number(reward.earnedMinutes.toFixed(4)),
      entertainment_minutes_per_point: drawnRewardRate,
      created_at: new Date().toISOString(),
    };
    setSaving("activity");
    try {
      const saved = await insertOrLoadActivity(item);
      if (saved.error || !saved.record) {
        const message = saved.error?.message || "未返回活动记录";
        const blockedByOldCategoryRule = message.toLowerCase().includes("category") && message.toLowerCase().includes("check");
        showToast(blockedByOldCategoryRule ? "数据库需要升级后才能记录自定义项目" : `保存失败：${message}`, "error");
        return;
      }
      const claimedRewards = await claimGoalRewards();
      setRecords(current => [saved.record, ...current.filter(record => record.id !== saved.record!.id)]);
      presentSettlement(saved.record, claimedRewards);
    } catch {
      showToast("网络连接失败，本次活动尚未保存", "error");
    } finally {
      setSaving(null);
    }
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
    if (amount > totals.balance) { showToast(`折算后需扣 ${formatMinutes(amount)} 分钟，当前只有 ${formatMinutes(totals.balance)} 分钟可用`, "error"); return; }
    const item: EntertainmentSpend = {
      id: crypto.randomUUID(), user_id: userId || undefined, profile_id: userId || "",
      minutes: amount, actual_minutes: actualMinutes, enjoyment_score: entertainmentScore,
      adjustment_percent: Number(charge.adjustmentPercent.toFixed(2)), created_at: new Date().toISOString(),
    };
    setSaving("spend");
    try {
      if (supabase && userId) {
        const { error } = await supabase.from("entertainment_spends").insert({ ...item, user_id: userId });
        if (error) { showToast(`保存失败：${error.message}`, "error"); return; }
      }
      setSpends(current => [item, ...current.filter(spend => spend.id !== item.id)]);
      playCue("entertainment", soundEnabled);
      setSpendMinutes("");
      showToast(`实际 ${formatMinutes(actualMinutes)} 分钟，扣除 ${formatMinutes(amount)} 分钟`);
    } catch {
      showToast("网络连接失败，本次游玩尚未保存", "error");
    } finally {
      setSaving(null);
    }
  }

  async function deleteItem(item: HistoryItem) {
    if (deletingId) return;
    setDeletingId(item.id);
    try {
      if (item.kind === "activity") {
        if (supabase && userId) {
          const { data, error } = await supabase.from("activity_records").delete().eq("id", item.id).eq("user_id", userId).select("id").maybeSingle();
          if (error || !data) { showToast(error ? `删除失败：${error.message}` : "云端未删除这条活动记录", "error"); return; }
        }
        setRecords(current => current.filter(record => record.id !== item.id));
        showToast(`已删除活动，可用游玩时间 -${formatMinutes(item.earned_minutes || 0)} 分钟`);
      } else if (item.kind === "spend") {
        const spendId = item.id.replace("-spend", "");
        if (supabase && userId) {
          const { data, error } = await supabase.from("entertainment_spends").delete().eq("id", spendId).eq("user_id", userId).select("id").maybeSingle();
          if (error || !data) { showToast(error ? `删除失败：${error.message}` : "请先执行数据库升级脚本", "error"); return; }
        }
        setSpends(current => current.filter(spend => spend.id !== spendId));
        showToast(`已删除游玩记录，可用游玩时间 +${formatMinutes(item.amount || 0)} 分钟`);
      }
    } catch {
      showToast("网络连接失败，这条记录尚未删除", "error");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleAddCategory() {
    if (!newCatName.trim() || !supabase || !userId) return;
    setCatMsg("");
    const exists = categories.some(c => c.name === newCatName.trim());
    if (exists) { setCatMsg("已存在同名项目"); return; }
    const name = newCatName.trim();
    const { data: archived } = await supabase.from("categories").select("*").eq("user_id", userId).eq("name", name).maybeSingle();
    const item: UserCategory = archived
      ? { ...(archived as UserCategory), name, color: newCatColor, archived_at: null }
      : { id: crypto.randomUUID(), name, color: newCatColor, created_at: new Date().toISOString(), archived_at: null };
    const result = archived
      ? await supabase.from("categories").update({ color: newCatColor, archived_at: null }).eq("id", item.id).eq("user_id", userId)
      : await supabase.from("categories").insert({ ...item, user_id: userId });
    if (result.error) { setCatMsg("添加失败: " + result.error.message); return; }
    setCategories(c => [...c, item]);
    setNewCatName(""); setCatMsg("");
    showToast("项目已添加");
  }

  async function handleDeleteCategory(cat: UserCategory) {
    if (!supabase || !userId) return;
    if (activeTimer?.kind === "activity" && activeTimer.category === cat.name) { setCatMsg("该项目正在计时，暂时无法删除"); return; }
    const { error } = await supabase.from("categories").update({ archived_at: new Date().toISOString() }).eq("id", cat.id).eq("user_id", userId);
    if (error) { setCatMsg("删除失败: " + error.message); return; }
    setCategories(c => c.filter(x => x.id !== cat.id));
    if (selectedCat === cat.name && categories.length > 1) setSelectedCat(categories.find(x => x.id !== cat.id)?.name || "");
    showToast("项目已删除，历史记录仍保留");
  }

 async function handleLogout() {
   if (supabase) await supabase.auth.signOut();
   router.replace("/login");
 }

  if (authLoading) return <main className="flex min-h-screen items-center justify-center"><p className="text-slate-400">加载中...</p></main>;

  const colorByCat = (name: string) => categories.find(c => c.name === name)?.color || fallbackCategoryColor(name);
  const revealedRewardRate = Number(settlementReveal?.activity.entertainment_minutes_per_point || 0);
  const revealedLuckIndex = formatLuckIndex(revealedRewardRate, settlementReveal?.rangeMinimum || DEFAULT_REWARD_RATE_MIN, settlementReveal?.rangeMaximum || DEFAULT_REWARD_RATE_MAX);
  const revealedTier = rewardTier(revealedRewardRate, settlementReveal?.rangeMinimum || 0, settlementReveal?.rangeMaximum || 0);
  const revealedBonusMinutes = settlementReveal?.goalRewards.reduce((sum, reward) => sum + Number(reward.earned_minutes), 0) || 0;
  const revealedTotalMinutes = Number(settlementReveal?.activity.earned_minutes || 0) + revealedBonusMinutes;

  return (
    <>
      {settlementReveal && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md" onClick={() => settlementReveal.revealed && setSettlementReveal(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="settlement-title" aria-live="polite" className="reward-reveal-shell relative max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-lg border border-aqua/30 bg-panel p-5 shadow-deep" onClick={event => event.stopPropagation()}>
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
                <button aria-label="关闭奖励结果" title="关闭" onClick={() => setSettlementReveal(null)} className="absolute right-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-lg bg-elevated/80 text-slate-400 transition hover:bg-line hover:text-slate-100"><X size={18} /></button>
                <div className={`reward-result-hero ${revealedTier.glow} relative overflow-hidden rounded-lg border border-line bg-canvas px-5 py-7 text-center`}>
                  <Sparkles className={`absolute left-4 top-4 ${revealedTier.tone}`} size={19} />
                  <Sparkles className={`absolute bottom-5 right-4 ${revealedTier.tone}`} size={15} />
                  <p className={`text-xs font-bold tracking-normal ${revealedTier.tone}`}>{revealedTier.label}</p>
                  <p id="settlement-title" className="mt-3 text-sm font-semibold text-slate-400">本次成长获得</p>
                  <div className="mt-1 flex items-baseline justify-center gap-1 text-aqua">
                    <span className="text-5xl font-semibold tabular-nums">+{formatMinutes(Number(settlementReveal.activity.earned_minutes))}</span>
                    <span className="text-sm font-semibold">分钟</span>
                  </div>
                  <div className="mx-auto mt-5 inline-flex items-center gap-2 rounded-lg border border-aqua/25 bg-aqua/10 px-3 py-2">
                    <Dices size={17} className="text-aqua" />
                    <span className="text-xs text-slate-400">本次幸运指数</span>
                    <span className="font-bold tabular-nums text-slate-100">{revealedLuckIndex}</span>
                  </div>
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
                      <p className="text-sm font-bold tabular-nums text-aqua">+{formatMinutes(revealedBonusMinutes)} 分钟</p>
                    </div>
                    <div className="space-y-2">
                      {settlementReveal.goalRewards.map(reward => (
                        <div key={reward.id} className="flex items-center justify-between gap-3 text-xs text-slate-500">
                          <span>{goalRewardLabel(reward.reward_type)}</span>
                          <span className="tabular-nums">幸运指数 {formatLuckIndex(Number(reward.entertainment_minutes_per_point), settlementReveal.rangeMinimum, settlementReveal.rangeMaximum)} · +{formatMinutes(Number(reward.earned_minutes))} 分钟</span>
                        </div>
                      ))}
                    </div>
                    <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-sm font-semibold">
                      <span className="text-slate-400">本次合计入账</span>
                      <span className="tabular-nums text-aqua">+{formatMinutes(revealedTotalMinutes)} 分钟</span>
                    </div>
                  </div>
                )}

                <button onClick={() => setSettlementReveal(null)} className="primary-button mt-5"><CheckCircle2 size={19} />收下奖励</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="toast-animate fixed left-1/2 top-[max(1rem,env(safe-area-inset-top))] z-[100] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2">
          <div className={`rounded-lg px-5 py-3 text-sm font-semibold shadow-lg backdrop-blur ${toast.type === "success" ? "bg-aqua/95 text-white" : "bg-coral/95 text-white"}`}>
            {toast.msg}
          </div>
        </div>
      )}

      {/* Top bar */}
      <header className="safe-top fixed left-0 right-0 top-0 z-50 flex items-center justify-between border-b border-line/70 bg-canvas/90 px-4 py-2 backdrop-blur-xl sm:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-aqua/25 bg-aqua/10 text-aqua">
            <Gamepad2 size={20} />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-100">欢愉值游戏系统</p>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
              <span className={`h-1.5 w-1.5 rounded-full ${syncState === "cloud" ? "bg-emerald-400" : "bg-amber-400"}`} />
              <span className="sm:hidden">{syncState === "cloud" ? "云端" : "本地"}</span>
              <span className="hidden truncate sm:inline">{userEmail}</span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button aria-label="刷新数据" title="刷新数据" onClick={() => window.location.reload()} className="icon-button">
            <RefreshCw size={18} />
          </button>
          <button aria-label={theme === "dark" ? "切换到白天模式" : "切换到黑夜模式"} title={theme === "dark" ? "白天模式" : "黑夜模式"} onClick={handleThemeToggle} className="icon-button">
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button aria-label="个人设置" title="个人设置" onClick={() => setShowCatModal(true)} className="icon-button">
            <Settings size={18} />
          </button>
          <button aria-label="退出登录" title="退出登录" onClick={handleLogout} className="icon-button">
            <LogOut size={18} />
          </button>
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

            <section className="mt-5 border-t border-line pt-4">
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
                <p>每 1 积分随机兑换 {formatRewardRange(Number(rewardRateMinInput) || 0, Number(rewardRateMaxInput) || 0)} 分钟</p>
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
                <Metric compact label="0 分" value={`+${formatMinutes(Number(entertainmentAdjustmentInput) || 0)}%`} />
                <Metric compact label="5 分" value="原时长" />
                <Metric compact label="10 分" value={`-${formatMinutes(Number(entertainmentAdjustmentInput) || 0)}%`} />
              </div>
              <button disabled={savingSettings || !settingsSchemaReady || !entertainmentRatingSchemaReady} onClick={saveEntertainmentAdjustment} className="mt-3 h-12 w-full rounded-lg border border-coral/30 bg-coral/15 text-sm font-bold text-coral transition hover:bg-coral hover:text-white disabled:opacity-50">{savingSettings ? "正在保存" : "保存奖惩比例"}</button>
            </section>

            <section className="mt-5 border-t border-line pt-4">
              <p className="mb-3 text-sm font-semibold text-slate-300">我的项目</p>
            <div className="mb-4 flex max-h-48 flex-col gap-2 overflow-y-auto">
              {categories.map(c => (
                <div key={c.id} className="flex items-center justify-between rounded-lg bg-elevated px-3 py-2.5 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: c.color }} />
                    <span className="font-semibold">{c.name}</span>
                  </div>
                  <button aria-label={`删除项目 ${c.name}`} onClick={() => handleDeleteCategory(c)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-line hover:text-coral">
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              {categories.length === 0 && <p className="py-3 text-center text-sm text-slate-500">暂无项目</p>}
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_44px] gap-2">
              <input className="h-11 min-w-0 rounded-lg border border-line bg-canvas px-3 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-aqua" placeholder="项目名称" value={newCatName} onChange={e => setNewCatName(e.target.value)} />
              <button aria-label="添加项目" onClick={handleAddCategory} className="flex h-11 w-11 items-center justify-center rounded-lg bg-aqua text-ink transition hover:brightness-110"><Plus size={18} /></button>
              <div className="col-span-2 grid grid-cols-8 gap-1">
                {colorPalette.slice(0, 8).map(c => (
                  <button aria-label={`选择颜色 ${c}`} key={c} onClick={() => setNewCatColor(c)} className={`aspect-square w-full rounded-full border-2 ${newCatColor === c ? "border-white" : "border-transparent"}`} style={{ backgroundColor: c }} />
                ))}
              </div>
            </div>
            {catMsg && <p className="mt-2 text-xs text-red-500">{catMsg}</p>}
            </section>
            <button onClick={() => setShowCatModal(false)} className="mt-5 h-11 w-full rounded-lg bg-aqua text-sm font-semibold text-ink">完成</button>
          </div>
        </div>
      )}

      <main className="safe-bottom mx-auto flex min-h-screen w-full max-w-[1180px] flex-col gap-4 overflow-x-hidden px-4 pb-8 pt-24 sm:px-6 lg:grid lg:grid-cols-[minmax(0,0.94fr)_minmax(0,1.06fr)] lg:gap-5 lg:pt-28">

        {/* ===== Left Column ===== */}
        <section className="flex min-w-0 flex-col gap-4">
          <div className="relative overflow-hidden rounded-lg border border-line bg-ink p-5 text-white shadow-deep sm:p-6">
            <div className="absolute inset-x-0 top-0 h-px bg-aqua/70" />
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm text-white/65">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <p>当前可用游玩时间</p>
                </div>
                <div className="mt-2 flex items-baseline gap-1 whitespace-nowrap">
                  <span className="min-w-0 text-3xl font-semibold tabular-nums tracking-normal sm:text-5xl">{formatMinutes(totals.balance)}</span>
                  <span className="shrink-0 text-xs text-white/45 sm:text-sm">分钟</span>
                </div>
              </div>
              <div className="shrink-0 border-l border-white/10 pl-4 text-right">
                <p className="text-xs text-white/50">今日已游玩</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{todayEntertainment.todayHours}<span className="ml-1 text-xs font-normal text-white/45">小时</span></p>
                <p className="mt-1 whitespace-nowrap text-[10px] text-white/35 sm:text-xs">7日均 {todayEntertainment.weekAvgHours}h · 30日均 {todayEntertainment.monthAvgHours}h</p>
              </div>
            </div>
            <div className="mt-6 grid grid-cols-3 divide-x divide-white/10 border-t border-white/10 pt-4 text-sm">
              <GoalStat label="今日积分" value={totals.todayPoints} gap={targetGap.todayGap} target={DAILY_TARGET} />
              <GoalStat label="近7日积分" value={rolling7Points} gap={targetGap.weekGap} target={ROLLING_WEEK_TARGET} />
              <GoalStat label="近30日积分" value={rolling30Points} gap={targetGap.monthGap} target={ROLLING_MONTH_TARGET} />
            </div>
          </div>

          <div className="order-1">
          <Panel title="目标奖励" icon={<Gift size={20} />}>
            <div className="divide-y divide-line/70">
              {goalProgress.map((goal, index) => {
                const progress = Math.min(100, Math.max(0, goal.currentPoints / goal.targetPoints * 100));
                const reached = goal.currentPoints >= goal.targetPoints;
                const hasStartedNewRound = goal.type !== "daily" && Boolean(goal.latestReward);
                return (
                  <div key={goal.type} className={`${index >= 2 && !showLongGoals ? "hidden sm:block" : ""} py-4 first:pt-0 last:pb-0`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className={`flex h-10 min-w-10 shrink-0 items-center justify-center rounded-lg border text-xs font-bold ${goal.dailyClaimed ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-400" : "border-aqua/25 bg-aqua/10 text-aqua"}`}>{goal.dailyClaimed ? <CheckCircle2 size={18} /> : goal.shortLabel}</span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <p className="font-semibold text-slate-100">{goal.label}</p>
                            <span className="text-xs font-semibold text-slate-500">奖励 {Math.round(goal.bonusRate * 100)}%</span>
                          </div>
                          <p className="mt-1 text-xs tabular-nums text-slate-500">{goal.currentPoints.toFixed(1)} / {goal.targetPoints.toLocaleString("zh-CN")} {goal.type === "daily" ? "今日积分" : "本轮积分"}</p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className={`text-sm font-semibold tabular-nums ${goal.dailyClaimed ? "text-emerald-400" : "text-aqua"}`}>+{formatMinutes(goal.bonusPoints)} 分</p>
                        <p className="mt-1 text-xs tabular-nums text-slate-500">
                          {goal.dailyClaimed
                            ? `+${formatRewardHours(Number(goal.latestReward?.earned_minutes || 0))} 小时`
                            : `+${formatRewardRange(goal.minimumEarnedMinutes / 60, goal.maximumEarnedMinutes / 60)} 小时`}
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
            <button type="button" aria-expanded={showLongGoals} onClick={() => setShowLongGoals(current => !current)} className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-line bg-elevated text-sm font-semibold text-slate-300 transition hover:border-slate-500 hover:text-slate-100 sm:hidden">
              {showLongGoals ? "收起长期目标" : "查看30日与年度目标"}
              <ChevronDown className={`transition-transform ${showLongGoals ? "rotate-180" : ""}`} size={17} />
            </button>
          </Panel>
          </div>

          <Panel title="成长时间" icon={<TreePine size={20} />}>
            {activeTimer?.kind === "activity" ? (
              <div className="timer-running flex flex-col gap-4 rounded-lg border border-aqua/35 bg-aqua/[0.07] p-5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-aqua">
                      <span className="timer-dot h-2.5 w-2.5 shrink-0 rounded-full bg-aqua" />
                      <p className="truncate text-sm font-semibold">{activeTimer.category}</p>
                    </div>
                    <p className="mt-2 text-xs text-slate-500">{format(parseISO(activeTimer.started_at), "HH:mm:ss")} 开始</p>
                  </div>
                  <div className="text-right">
                    <p className="text-3xl font-semibold tabular-nums text-slate-100">{formatElapsed(liveElapsedSeconds)}</p>
                    <p className="mt-1 text-xs tabular-nums text-slate-500">{formatMinutes(liveElapsedSeconds / 60)} 分钟</p>
                  </div>
                </div>
                <FocusScoreControl value={focusScore} onChange={setFocusScore} />
                <div className="grid grid-cols-3 divide-x divide-line rounded-lg border border-line bg-canvas/40 p-3 text-center text-sm">
                  <Metric label="分钟" value={formatMinutes(liveElapsedSeconds / 60)} />
                  <Metric label="积分" value={timerPreview.points.toFixed(1)} />
                  <Metric compact label="奖池(分钟)" value={formatRewardRange(timerPreview.earnedMinimum, timerPreview.earnedMaximum)} />
                </div>
                <button disabled={timerAction !== null} onClick={finishActivityTimer} className="primary-button">
                  <Gift size={19} />{timerAction === "finishing" ? "正在开奖..." : "开奖"}
                </button>
              </div>
            ) : (
              categories.length === 0 ? (
                <button onClick={() => setShowCatModal(true)} className="flex h-16 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line bg-elevated text-sm font-semibold text-slate-400 transition hover:border-aqua hover:text-aqua"><Plus size={18} />添加项目</button>
              ) : (
                <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="开始成长时间">
                  {categories.map(c => (
                    <button key={c.id} disabled={activeTimer !== null || timerAction !== null} onClick={() => { setSelectedCat(c.name); void startTimer("activity", c.name); }}
                      className="group flex min-h-14 min-w-0 items-center gap-3 rounded-lg border border-line bg-elevated px-3.5 text-left transition hover:border-slate-500 hover:bg-line active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-40">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink" style={{ backgroundColor: c.color }}><Play size={15} fill="currentColor" /></span>
                      <span className="min-w-0 truncate text-sm font-semibold text-slate-100">{c.name}</span>
                    </button>
                  ))}
                </div>
              )
            )}

            {!activeTimer && categories.length > 0 && (
              <details className="group/manual border-t border-line/70 pt-1">
                <summary className="flex h-11 cursor-pointer list-none items-center justify-between text-sm font-semibold text-slate-400 transition hover:text-slate-100">
                  <span>补记活动</span><ChevronDown className="transition-transform group-open/manual:rotate-180" size={17} />
                </summary>
                <div className="flex flex-col gap-4 pt-3">
                  <div className="flex flex-wrap gap-2" role="group" aria-label="补记活动项目">
                    {categories.map(c => (
                      <button key={c.id} onClick={() => setSelectedCat(c.name)} aria-pressed={selectedCat === c.name}
                        className={`flex h-11 items-center gap-2 rounded-lg border px-3.5 text-sm font-semibold transition ${selectedCat === c.name ? "border-transparent shadow-soft" : "border-line bg-elevated text-slate-200 hover:border-slate-500 hover:bg-line"}`}
                        style={selectedCat === c.name ? { backgroundColor: c.color, color: contrastTextColor(c.color) } : {}}>
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: selectedCat === c.name ? "currentColor" : c.color }} />{c.name}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <NumberField label="小时" value={hours} onChange={setHours} min={0} max={24} />
                    <NumberField label="分钟" value={minutes} onChange={setMinutes} min={0} max={59} />
                  </div>
                  <FocusScoreControl value={focusScore} onChange={setFocusScore} />
                  <div className="grid grid-cols-3 divide-x divide-line rounded-lg border border-line bg-canvas/40 p-3 text-center text-sm">
                    <Metric label="小时" value={preview.decimal.toFixed(2)} />
                    <Metric label="积分" value={preview.points.toFixed(1)} />
                    <Metric compact label="奖池(分钟)" value={formatRewardRange(preview.earnedMinimum, preview.earnedMaximum)} />
                  </div>
                  <button disabled={saving !== null} onClick={addRecord} className="primary-button group">{saving === "activity" ? "正在开奖..." : <><span>保存补记并开奖</span><Dices size={19} /></>}</button>
                </div>
              </details>
            )}
          </Panel>

          <Panel title="游玩时间" icon={<Bike size={20} />}>
            {activeTimer?.kind === "entertainment" ? (
              <div className="timer-running flex flex-col gap-4 rounded-lg border border-coral/35 bg-coral/[0.07] p-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-coral"><span className="timer-dot h-2.5 w-2.5 rounded-full bg-coral" /><p className="text-sm font-semibold">游玩计时</p></div>
                    <p className="mt-2 text-xs text-slate-500">{format(parseISO(activeTimer.started_at), "HH:mm:ss")} 开始</p>
                  </div>
                  <div className="text-right">
                    <p className="text-3xl font-semibold tabular-nums text-slate-100">{formatElapsed(liveElapsedSeconds)}</p>
                    <p className={`mt-1 text-xs tabular-nums ${totals.balance - entertainmentTimerPreview.chargedMinutes < 0 ? "text-coral" : "text-slate-500"}`}>预计剩余 {formatMinutes(totals.balance - entertainmentTimerPreview.chargedMinutes)} 分钟</p>
                  </div>
                </div>
                <EntertainmentScoreControl value={entertainmentScore} onChange={setEntertainmentScore} maximumAdjustmentPercent={entertainmentAdjustmentPercent} />
                <div className="grid grid-cols-3 divide-x divide-line rounded-lg border border-line bg-canvas/40 p-3 text-center text-sm">
                  <Metric label="真实分钟" value={formatMinutes(entertainmentTimerPreview.actualMinutes)} />
                  <Metric label="奖惩" value={formatSignedPercent(entertainmentTimerPreview.adjustmentPercent)} />
                  <Metric label="扣除分钟" value={formatMinutes(entertainmentTimerPreview.chargedMinutes)} />
                </div>
                <button disabled={timerAction !== null} onClick={finishEntertainmentTimer} className="flex h-14 w-full items-center justify-center gap-2 rounded-lg border border-coral/40 bg-coral font-bold text-white transition hover:bg-[#ff8978] active:scale-[0.985] disabled:cursor-wait disabled:opacity-60"><CircleStop size={19} />{timerAction === "finishing" ? "正在买单..." : "买单"}</button>
              </div>
            ) : (
              <button disabled={activeTimer !== null || timerAction !== null} onClick={() => startTimer("entertainment")} className="flex h-16 w-full items-center justify-center gap-3 rounded-lg border border-coral/35 bg-coral/10 text-base font-bold text-coral transition hover:bg-coral hover:text-white active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-40"><Play size={20} fill="currentColor" />游玩</button>
            )}

            {!activeTimer && (
              <details className="group/spend border-t border-line/70 pt-1">
                <summary className="flex h-11 cursor-pointer list-none items-center justify-between text-sm font-semibold text-slate-400 transition hover:text-slate-100"><span>补记游玩时间</span><ChevronDown className="transition-transform group-open/spend:rotate-180" size={17} /></summary>
                <div className="flex flex-col gap-4 pt-3">
                  <div className="relative min-w-0">
                    <input className="h-14 w-full rounded-lg border border-line bg-canvas px-4 pr-14 text-lg text-slate-100 outline-none placeholder:text-slate-600 focus:border-coral/70" inputMode="numeric" placeholder="分钟数" value={spendMinutes} onChange={e => setSpendMinutes(e.target.value)} />
                    <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm text-slate-500">分钟</span>
                  </div>
                  <EntertainmentScoreControl value={entertainmentScore} onChange={setEntertainmentScore} maximumAdjustmentPercent={entertainmentAdjustmentPercent} />
                  <div className="grid grid-cols-3 divide-x divide-line rounded-lg border border-line bg-canvas/40 p-3 text-center text-sm">
                    <Metric label="真实分钟" value={formatMinutes(manualEntertainmentPreview.actualMinutes)} />
                    <Metric label="奖惩" value={formatSignedPercent(manualEntertainmentPreview.adjustmentPercent)} />
                    <Metric label="扣除分钟" value={formatMinutes(manualEntertainmentPreview.chargedMinutes)} />
                  </div>
                  <button disabled={saving !== null} onClick={addSpend} className="h-14 w-full rounded-lg border border-coral/30 bg-coral/15 px-5 font-semibold text-coral transition hover:bg-coral hover:text-white active:scale-[0.98] disabled:cursor-wait disabled:opacity-60">{saving === "spend" ? "保存中" : "确认体验并保存"}</button>
                </div>
              </details>
            )}
          </Panel>
        </section>

        {/* ===== Right Column ===== */}
        <section className="flex min-w-0 flex-col gap-4">


          <Panel title="数据看板" icon={<BarChart3 size={20} />}>
            <div className="grid grid-cols-3 gap-2 rounded-lg bg-elevated p-1">
              {(["week", "month", "year"] as Period[]).map(p => (
                <button key={p} onClick={() => setPeriod(p)} className={`h-11 rounded-md font-semibold transition ${period === p ? "bg-aqua text-ink shadow-sm" : "text-slate-400 hover:text-slate-100"}`}>{p === "week" ? "近7日" : p === "month" ? "近30日" : "年"}</button>
              ))}
            </div>
            <ChartHeading title="积分与游玩趋势" meta={period === "week" ? "近7日" : period === "month" ? "近30日" : "本年"} />
            <div className="h-60 w-full rounded-lg border border-line/60 bg-canvas/25 px-1 pt-2">
              <ResponsiveContainer>
                <ComposedChart data={trendData} barCategoryGap={period === "month" ? "18%" : "24%"} margin={{ top: 12, right: 4, left: -24, bottom: 0 }}>
                  <CartesianGrid stroke="rgb(var(--chart-grid-rgb))" strokeDasharray="4 4" />
                  <XAxis dataKey="label" axisLine={{ stroke: "rgb(var(--chart-axis-rgb))" }} tickLine={false} tick={chartTick} interval={period === "month" ? 5 : 0} />
                  <YAxis yAxisId="left" axisLine={false} tickLine={false} tick={chartTick} domain={trendAxisScale?.pointDomain} ticks={trendAxisScale?.pointTicks} interval={trendAxisScale ? 0 : undefined} />
                  <YAxis yAxisId="right" orientation="right" axisLine={false} tickLine={false} tick={chartTick} domain={trendAxisScale?.hourDomain} ticks={trendAxisScale?.hourTicks} interval={trendAxisScale ? 0 : undefined} label={{ value: "小时", angle: -90, position: "insideRight", offset: 2, fill: "rgb(var(--slate-400-rgb))" }} />
                  <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartLabelStyle} />
                  <Legend formatter={value => <span className="text-slate-300">{value}</span>} onMouseEnter={entry => setHighlightedLine(String(entry.value ?? ""))} onMouseLeave={() => setHighlightedLine(null)} />
                  {period !== "year" && <ReferenceLine yAxisId="left" y={DAILY_TARGET} stroke="#F59E0B" strokeWidth={1.5} strokeDasharray="6 4" label={{ value: "目标线", position: "insideTopRight", fill: "#F59E0B", fontSize: 11 }} />}
                  <Bar yAxisId="left" dataKey="积分" fill="#20B8AE" name="积分" barSize={period === "month" ? 5 : 12} radius={[4, 4, 0, 0]} fillOpacity={highlightedLine === null || highlightedLine === "积分" ? 1 : 0.15} />
                  <Line yAxisId="right" type="monotone" dataKey="游玩" stroke="#FF745F" strokeWidth={2} dot={false} name="真实游玩(小时)" strokeOpacity={highlightedLine === null || highlightedLine === "真实游玩(小时)" ? 1 : 0.15} />
                  <Line yAxisId="right" type="monotone" dataKey="储藏" stroke="#16A34A" strokeWidth={2} dot={false} name="净储藏(小时)" strokeOpacity={highlightedLine === null || highlightedLine === "净储藏(小时)" ? 1 : 0.15} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <div className="grid gap-5">
              <div>
                <ChartHeading title="分类时间占比" meta="小时" />
                <div className="h-64 rounded-lg border border-line/60 bg-canvas/25 pt-2">
                <ResponsiveContainer width="100%" height="100%"><PieChart>
                  <Pie data={categoryData} dataKey="value" nameKey="name" innerRadius={42} outerRadius={78} paddingAngle={3}>
                    {categoryData.map(e => (<Cell key={e.name} fill={e.color} />))}
                  </Pie>
                  <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartLabelStyle} /><Legend formatter={value => <span className="text-slate-300">{value}</span>} />
                </PieChart></ResponsiveContainer>
                </div>
              </div>
              <div>
                <ChartHeading title="分类时长对比" meta="小时" />
                <div className="h-64 rounded-lg border border-line/60 bg-canvas/25 pt-2">
                <ResponsiveContainer width="100%" height="100%"><BarChart data={categoryData} margin={{ top: 12, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid stroke="rgb(var(--chart-grid-rgb))" strokeDasharray="4 4" />
                  <XAxis dataKey="name" axisLine={{ stroke: "rgb(var(--chart-axis-rgb))" }} tickLine={false} tick={{ ...chartTick, fontSize: 12 }} /><YAxis axisLine={false} tickLine={false} tick={chartTick} />
                  <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartLabelStyle} />
                  <Bar dataKey="value" name="小时" radius={[8, 8, 0, 0]}>
                    {categoryData.map(e => (<Cell key={e.name} fill={e.color} />))}
                  </Bar>
                </BarChart></ResponsiveContainer>
                </div>
              </div>
            </div>
          </Panel>

          {/* ===== Unified Timeline ===== */}
          <Panel title="时间线" icon={<Route size={20} />}>
            <div className="flex flex-col">
              {history.length === 0 ? (
                <div className="rounded-lg bg-elevated p-6 text-center text-slate-400">还没有记录，开始你的第一次活动吧。</div>
              ) : history.slice(0, displayCount).map(item => (
                <div key={item.id} className="group border-b border-line/70 py-4 first:pt-0 last:border-b-0 last:pb-0">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      {item.kind === "activity" ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-aqua/20 bg-aqua/10 text-aqua"><ArrowUp size={14} /></span>
                          <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: colorByCat(item.category || "") }} />
                          <p className="font-semibold">{item.category}</p>
                          <p className="text-sm text-slate-400">{format(parseISO(item.created_at), "MM/dd HH:mm")}</p>
                        </div>
                      ) : item.kind === "spend" ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-coral/20 bg-coral/10 text-coral"><ArrowDown size={14} /></span>
                          <p className="font-semibold text-coral">游玩</p>
                          <p className="text-sm text-slate-400">{format(parseISO(item.created_at), "MM/dd HH:mm")}</p>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-emerald-500/20 bg-emerald-500/10 text-emerald-400"><Gift size={14} /></span>
                          <p className="font-semibold text-emerald-400">{goalRewardLabel(item.reward_type || "daily")}</p>
                          <p className="text-sm text-slate-400">{format(parseISO(item.created_at), "MM/dd HH:mm")}</p>
                        </div>
                      )}
                      {item.kind === "activity" ? (
                        <p className="mt-1.5 text-sm text-slate-300">{item.duration_seconds ? `${formatMinutes(item.duration_seconds / 60)}分钟` : `${item.hours}小时${item.minutes}分钟`} · 成长效率 {item.focus_score} · {Number(item.points || 0).toFixed(1)} 积分 · 幸运指数 {formatLuckIndex(Number(item.reward_rate || 0), rewardRateMin, rewardRateMax)} · <span className="font-semibold text-aqua">+{formatMinutes(item.earned_minutes || 0)} 分钟</span></p>
                      ) : item.kind === "spend" ? (
                        item.enjoyment_score !== null && item.enjoyment_score !== undefined ? (
                          <p className="mt-1.5 text-sm text-slate-300">真实 {formatMinutes(Number(item.actual_minutes || 0))} 分钟 · 游玩体验 {formatMinutes(Number(item.enjoyment_score))} · 奖惩 {formatSignedPercent(Number(item.adjustment_percent || 0))} · <span className="font-semibold text-coral">扣除 {formatMinutes(item.amount || 0)} 分钟</span></p>
                        ) : (
                          <p className="mt-1.5 text-sm text-slate-300"><span className="font-semibold text-coral">-{formatMinutes(item.amount || 0)} 分钟</span> 游玩时间</p>
                        )
                      ) : (
                        <p className="mt-1.5 text-sm text-slate-300">奖励 <span className="font-semibold text-emerald-400">+{formatMinutes(item.bonus_points || 0)} 积分</span> · 幸运指数 {formatLuckIndex(Number(item.reward_rate || 0), rewardRateMin, rewardRateMax)} · 游玩时间 <span className="font-semibold text-aqua">+{formatMinutes(item.amount || 0)} 分钟</span></p>
                      )}
                    </div>
                    {item.kind !== "reward" && <button disabled={deletingId !== null} aria-label="删除" onClick={() => deleteItem(item)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-coral/10 hover:text-coral disabled:cursor-wait disabled:opacity-50 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"><Trash2 className={deletingId === item.id ? "animate-pulse" : ""} size={16} /></button>}
                  </div>
                </div>
              ))}
              {displayCount < history.length && (
                <button onClick={() => setDisplayCount(d => d + 10)} className="mt-4 h-12 w-full rounded-lg border border-line bg-elevated text-sm font-semibold text-slate-300 transition hover:border-slate-500 hover:bg-line">展开更多 · 共 {history.length} 条</button>
              )}
            </div>
          </Panel>
        </section>
      </main>
    </>
  );
}

// ===== helper components =====

function Panel({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-line/90 bg-panel p-4 shadow-deep sm:p-5">
      <div className="mb-5 flex items-center gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-elevated text-aqua">{icon}</div>
        <h2 className="text-base font-semibold text-slate-100">{title}</h2>
      </div>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

function NumberField({ label, value, onChange, min, max }: { label: string; value: string; onChange: (v: string) => void; min: number; max: number }) {
  return (
    <label className="flex flex-col gap-2">
      <span className="text-sm font-semibold text-slate-300">{label}</span>
      <input className="h-14 rounded-lg border border-line bg-canvas px-4 text-xl font-semibold tabular-nums text-slate-100 outline-none focus:border-aqua" inputMode="numeric" min={min} max={max} type="number" value={value} onChange={e => onChange(e.target.value)} />
    </label>
  );
}

function Metric({ label, value, compact = false }: { label: string; value: string; compact?: boolean }) {
  return <div className="min-w-0 px-1.5"><p className="text-xs text-slate-500">{label}</p><p className={`mt-1 flex min-h-5 items-center justify-center font-semibold tabular-nums leading-4 text-slate-200 ${compact ? "break-all text-[11px] sm:text-sm" : "text-sm sm:text-base"}`}>{value}</p></div>;
}

function FocusScoreControl({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <div className="rounded-lg border border-line/80 bg-elevated p-4">
      <div className="mb-2 flex items-center justify-between">
        <label className="text-sm font-semibold text-slate-300">成长效率</label>
        <span className="rounded-md bg-aqua/10 px-2.5 py-1 text-xl font-semibold tabular-nums text-aqua">{formatMinutes(value)}</span>
      </div>
      <input aria-label="成长效率" className="focus-slider h-10 w-full" type="range" min="0" max="10" step="0.5" value={value} onChange={event => onChange(Number(event.target.value))} />
      <div className="flex justify-between text-[11px] text-slate-600"><span>0</span><span>5</span><span>10</span></div>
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
    <div className="rounded-lg border border-line/80 bg-elevated p-4">
      <div className="mb-2 flex items-center justify-between gap-3">
        <div>
          <label className="text-sm font-semibold text-slate-300">游玩体验</label>
          <p className={`mt-1 text-xs tabular-nums ${tone}`}>{summary}</p>
        </div>
        <span className={`rounded-md bg-coral/10 px-2.5 py-1 text-xl font-semibold tabular-nums ${tone}`}>{formatMinutes(value)}</span>
      </div>
      <input aria-label="游玩体验" className="focus-slider h-10 w-full" type="range" min="0" max="10" step="0.5" value={value} onChange={event => onChange(Number(event.target.value))} />
      <div className="flex justify-between text-[11px] text-slate-600"><span>0</span><span>5</span><span>10</span></div>
    </div>
  );
}

function GoalStat({ label, value, gap, target }: { label: string; value: number; gap: number; target: number }) {
  const progress = target > 0 ? Math.min(100, Math.max(0, value / target * 100)) : 0;
  return (
    <div className="min-w-0 px-2 first:pl-0 last:pr-0">
      <p className="text-xs text-white/45">{label}</p>
      <p className="mt-1.5 text-xl font-semibold tabular-nums">{value.toFixed(1)}</p>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
        <div className={`h-full rounded-full ${gap >= 0 ? "bg-emerald-400" : "bg-aqua"}`} style={{ width: `${progress}%` }} />
      </div>
      <p className={`mt-1.5 text-[11px] tabular-nums ${gap >= 0 ? "text-emerald-400" : "text-coral"}`}>{gap >= 0 ? "+" : ""}{gap.toFixed(1)}</p>
      <p className="mt-0.5 text-[10px] tabular-nums text-white/35">目标 {target.toFixed(0)}</p>
    </div>
  );
}

function ChartHeading({ title, meta }: { title: string; meta: string }) {
  return (
    <div className="flex items-center justify-between px-0.5">
      <h3 className="text-sm font-semibold text-slate-300">{title}</h3>
      <span className="text-xs text-slate-600">{meta}</span>
    </div>
  );
}
