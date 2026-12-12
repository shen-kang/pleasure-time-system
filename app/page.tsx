"use client";

import { addDays, endOfDay, format, isAfter, isSameDay, parseISO, startOfMonth, startOfWeek, startOfYear } from "date-fns";
import { ArrowDown, ArrowRight, ArrowUp, BarChart3, Flame, Gamepad2, LogOut, Play, Plus, RotateCcw, Settings, ShieldAlert, Sparkles, Square, Timer, Trash2, Wifi, WifiOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { supabase, hasSupabaseConfig } from "@/lib/supabase";
import { ActivityRecord, colorPalette, EntertainmentSpend, Period, UserCategory } from "@/lib/types";

const DAILY_TARGET = 80;
const AUTO_PLAY_IDLE_SECONDS = 60;
const recordStoragePrefix = "pleasure-records-";
const spendStoragePrefix = "pleasure-spends-";
const timerStoragePrefix = "pleasure-timer-";
const chartTooltipStyle = {
  backgroundColor: "#171A18",
  border: "1px solid #343936",
  borderRadius: 8,
  boxShadow: "0 12px 30px rgba(0, 0, 0, 0.28)",
};
const chartLabelStyle = { color: "#D1D5DB" };
const chartTick = { fill: "#9CA3AF", fontSize: 11 };

function readLocal<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try { const v = window.localStorage.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; }
}

function writeLocal(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(key, JSON.stringify(value));
}

function decimalHours(hours: number, minutes: number) { return hours + minutes / 60; }
function clampNumber(value: number, min: number, max: number) { return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min)); }
function formatMinutes(value: number) { return Number(value.toFixed(1)).toLocaleString("zh-CN", { maximumFractionDigits: 1 }); }
function formatClock(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
function playAlertTone() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(520, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(360, ctx.currentTime + 0.25);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  } catch {
    // Ignore browser autoplay restrictions before user gesture
  }
}
function contrastTextColor(hex: string) {
  const value = hex.replace("#", "");
  if (value.length !== 6) return "#FFFFFF";
  const [r, g, b] = [0, 2, 4].map(offset => Number.parseInt(value.slice(offset, offset + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 156 ? "#111513" : "#FFFFFF";
}
function diffDays(a: Date, b: Date) { return Math.floor((a.getTime() - b.getTime()) / 86400000); }
function periodStart(period: Period) { const n = new Date(); if (period === "week") return startOfWeek(n, { weekStartsOn: 1 }); if (period === "month") return startOfMonth(n); return startOfYear(n); }
function chartLabel(date: Date, period: Period) {
  if (period === "week") return ["日","一","二","三","四","五","六"][date.getDay()];
  if (period === "month") return format(date, "MM/dd");
  return format(date, "MM月");
}

type TimerMode = "idle" | "activity" | "play";

type TimerState = {
  mode: TimerMode;
  startedAt: number | null;
  idleSince: number;
  category: string;
  autoPlayEnabled: boolean;
  autoStartedPlay: boolean;
};

type HistoryItem = {
  id: string;
  kind: "activity" | "spend";
  created_at: string;
  category?: string;
  hours?: number;
  minutes?: number;
  focus_score?: number;
  points?: number;
  earned_minutes?: number;
  amount?: number;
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
  }, [router]);

  // ---------- state ----------
  const [categories, setCategories] = useState<UserCategory[]>([]);
  const [records, setRecords] = useState<ActivityRecord[]>([]);
  const [spends, setSpends] = useState<EntertainmentSpend[]>([]);
  const [selectedCat, setSelectedCat] = useState("");
  const [hours, setHours] = useState("1");
  const [minutes, setMinutes] = useState("0");
  const [focusScore, setFocusScore] = useState(10);
  const [spendMinutes, setSpendMinutes] = useState("");
  const [period, setPeriod] = useState<Period>("week");
  const [syncState, setSyncState] = useState<"cloud" | "local">("local");
  const [showCatModal, setShowCatModal] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState<string>(colorPalette[0]);
  const [catMsg, setCatMsg] = useState("");
  const [highlightedLine, setHighlightedLine] = useState<string | null>(null);
  const [displayCount, setDisplayCount] = useState(10);
  const [saving, setSaving] = useState<"activity" | "spend" | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // ---------- live timer state ----------
  const [timer, setTimer] = useState<TimerState>(() => ({
    mode: "idle",
    startedAt: null,
    idleSince: Date.now(),
    category: "",
    autoPlayEnabled: true,
    autoStartedPlay: false,
  }));
  const [timerHydrated, setTimerHydrated] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const toastTimerRef = useRef<number | null>(null);

  // ---------- toast ----------
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" } | null>(null);
  const showToast = useCallback((msg: string, type: "success" | "error" = "success") => {
    setToast({ msg, type });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
  }, []);

  useEffect(() => () => { if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current); }, []);

  // ---------- hydrate & persist timer ----------
  useEffect(() => {
    if (authLoading) return;
    const key = timerStoragePrefix + (userId || "local");
    const now = Date.now();
    const saved = readLocal<Partial<TimerState> | null>(key, null);
    if (saved && (saved.mode === "idle" || saved.mode === "activity" || saved.mode === "play")) {
      const autoPlayEnabled = saved.autoPlayEnabled ?? true;
      const idleSince = typeof saved.idleSince === "number" ? saved.idleSince : now;
      if (saved.mode === "idle" && autoPlayEnabled && now - idleSince >= AUTO_PLAY_IDLE_SECONDS * 1000) {
        setTimer({
          mode: "play",
          startedAt: idleSince + AUTO_PLAY_IDLE_SECONDS * 1000,
          idleSince,
          category: typeof saved.category === "string" ? saved.category : "",
          autoPlayEnabled,
          autoStartedPlay: true,
        });
      } else {
        setTimer({
          mode: saved.mode,
          startedAt: typeof saved.startedAt === "number" ? saved.startedAt : null,
          idleSince,
          category: typeof saved.category === "string" ? saved.category : "",
          autoPlayEnabled,
          autoStartedPlay: Boolean(saved.autoStartedPlay),
        });
      }
    } else {
      setTimer({
        mode: "idle",
        startedAt: null,
        idleSince: now,
        category: "",
        autoPlayEnabled: true,
        autoStartedPlay: false,
      });
    }
    setNowMs(now);
    setTimerHydrated(true);
  }, [authLoading, userId]);

  useEffect(() => {
    if (!timerHydrated) return;
    writeLocal(timerStoragePrefix + (userId || "local"), timer);
  }, [timer, timerHydrated, userId]);

  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    const id = window.setInterval(tick, 1000);
    const onVisibility = () => { if (!document.hidden) tick(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  // Auto-start entertainment play timer when idle for more than 1 minute
  useEffect(() => {
    if (!timerHydrated || authLoading) return;
    if (timer.mode !== "idle" || !timer.autoPlayEnabled) return;
    const idleElapsedMs = nowMs - timer.idleSince;
    if (idleElapsedMs >= AUTO_PLAY_IDLE_SECONDS * 1000) {
      const autoStartAt = timer.idleSince + AUTO_PLAY_IDLE_SECONDS * 1000;
      setTimer(prev => {
        if (prev.mode !== "idle" || !prev.autoPlayEnabled) return prev;
        return {
          ...prev,
          mode: "play",
          startedAt: autoStartAt,
          autoStartedPlay: true,
        };
      });
      playAlertTone();
      showToast("空闲已超过 1 分钟，已自动启动游玩计时！", "error");
    }
  }, [nowMs, timer.mode, timer.idleSince, timer.autoPlayEnabled, timerHydrated, authLoading, showToast]);

  const activeElapsedSec = timer.startedAt ? Math.max(0, Math.floor((nowMs - timer.startedAt) / 1000)) : 0;
  const idleRemainingSec = timer.mode === "idle" && timer.autoPlayEnabled
    ? Math.max(0, AUTO_PLAY_IDLE_SECONDS - Math.floor((nowMs - timer.idleSince) / 1000))
    : AUTO_PLAY_IDLE_SECONDS;

  useEffect(() => {
    if (!timerHydrated) return;
    if (timer.mode === "activity") {
      document.title = `[${timer.category || "活动"} ${formatClock(activeElapsedSec)}] 欢愉值时间银行`;
    } else if (timer.mode === "play") {
      document.title = `[游玩中 ${formatClock(activeElapsedSec)}] 欢愉值时间银行`;
    } else if (timer.autoPlayEnabled) {
      document.title = `[待机 ${formatClock(idleRemainingSec)}] 欢愉值时间银行`;
    } else {
      document.title = "欢愉值时间银行";
    }
  }, [timerHydrated, timer.mode, timer.category, timer.autoPlayEnabled, activeElapsedSec, idleRemainingSec]);

  // ---------- load categories ----------
  useEffect(() => {
    const catClient = supabase;
    if (!userId || !catClient) return;
    const uid = userId;
    (async () => {
      const { data } = await catClient.from("categories").select("*").eq("user_id", uid).order("created_at");
      if (data && data.length > 0) {
        setCategories(data);
      } else {
        const defaults: UserCategory[] = colorPalette.slice(0, 5).map((c, i) => ({
          id: crypto.randomUUID(), name: ["投资","套利","健身","羽毛球","阅读"][i], color: c, created_at: new Date().toISOString(),
        }));
        await catClient.from("categories").insert(defaults.map(d => ({ ...d, user_id: uid })));
        setCategories(defaults);
      }
    })();
  }, [userId]);

  useEffect(() => {
    if (categories.length === 0 && !supabase) {
      const defaults: UserCategory[] = colorPalette.slice(0, 5).map((c, i) => ({
        id: `local-cat-${i}`, name: ["投资","套利","健身","羽毛球","阅读"][i], color: c, created_at: new Date().toISOString(),
      }));
      setCategories(defaults);
    }
  }, [categories.length]);

  useEffect(() => { if (categories.length > 0 && !selectedCat) setSelectedCat(categories[0].name); }, [categories, selectedCat]);

  // ---------- load records ----------
  useEffect(() => {
    const rk = recordStoragePrefix + (userId || "local");
    const sk = spendStoragePrefix + (userId || "local");
    setRecords(readLocal(rk, [])); setSpends(readLocal(sk, []));
    const recClient = supabase;
    if (!recClient || !userId) return;
    setSyncState("cloud");
    const uid = userId;

    const load = async () => {
      const [{ data: rd }, { data: sd }] = await Promise.all([
        recClient.from("activity_records").select("*").eq("user_id", uid).order("created_at", { ascending: false }),
        recClient.from("entertainment_spends").select("*").eq("user_id", uid).order("created_at", { ascending: false }),
      ]);
      if (rd) { setRecords(rd as ActivityRecord[]); writeLocal(rk, rd); }
      if (sd) { setSpends(sd as EntertainmentSpend[]); writeLocal(sk, sd); }
    };
    load();

    const channel = recClient.channel(`pleasure-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "activity_records", filter: `user_id=eq.${userId}` }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "entertainment_spends", filter: `user_id=eq.${userId}` }, load)
      .subscribe();
    return () => { recClient.removeChannel(channel); };
  }, [userId]);

  // ---------- persist to localStorage ----------
  useEffect(() => { writeLocal(recordStoragePrefix + (userId || "local"), records); }, [records, userId]);
  useEffect(() => { writeLocal(spendStoragePrefix + (userId || "local"), spends); }, [spends, userId]);

  // ---------- service worker ----------
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      if (process.env.NODE_ENV === "production") navigator.serviceWorker.register("/sw.js").catch(() => undefined);
      else navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach(r => r.unregister()))?.then(() => caches?.keys?.().then(ks => ks.forEach(k => caches.delete(k))));
    }
  }, []);

  // ---------- calculations ----------
  const totals = useMemo(() => {
    const earned = records.reduce((s, i) => s + i.earned_minutes, 0);
    const spent = spends.reduce((s, i) => s + i.minutes, 0);
    const today = records.filter(i => isSameDay(parseISO(i.created_at), new Date()));
    return { earned, spent, balance: earned - spent, todayPoints: today.reduce((s, i) => s + i.points, 0), todayHours: today.reduce((s, i) => s + i.decimal_hours, 0) };
  }, [records, spends]);

  const preview = useMemo(() => {
    const h = clampNumber(Number(hours), 0, 24), m = clampNumber(Number(minutes), 0, 59);
    const dec = decimalHours(h, m), pts = dec * focusScore;
    return { decimal: dec, points: pts, earned: pts * 4 };
  }, [focusScore, hours, minutes]);

  const liveActivityPreview = useMemo(() => {
    const dec = activeElapsedSec / 3600;
    const pts = dec * focusScore;
    return { points: pts, earned: pts * 4 };
  }, [activeElapsedSec, focusScore]);

  const livePlayMinutes = useMemo(() => Math.round((activeElapsedSec / 60) * 10) / 10, [activeElapsedSec]);

  const weekPoints = useMemo(() => {
    const start = startOfWeek(new Date(), { weekStartsOn: 1 });
    return records.filter(r => !isAfter(start, parseISO(r.created_at))).reduce((s, r) => s + r.points, 0);
  }, [records]);
  const monthPoints = useMemo(() => {
    const start = startOfMonth(new Date());
    return records.filter(r => !isAfter(start, parseISO(r.created_at))).reduce((s, r) => s + r.points, 0);
  }, [records]);

  // v2: Daily target calculation
  const targetGap = useMemo(() => {
    const now = new Date();
    const weekStart = startOfWeek(now, { weekStartsOn: 1 });
    const monthStart = startOfMonth(now);
    const daysWeek = diffDays(now, weekStart) + 1;
    const daysMonth = diffDays(now, monthStart) + 1;
    const weekExpected = DAILY_TARGET * daysWeek;
    const monthExpected = DAILY_TARGET * daysMonth;
    const weekGap = Number((weekPoints - weekExpected).toFixed(1));
    const monthGap = Number((monthPoints - monthExpected).toFixed(1));
    const todayGap = Number((totals.todayPoints - DAILY_TARGET).toFixed(1));
    return { weekGap, monthGap, todayGap, weekExpected, monthExpected };
  }, [weekPoints, monthPoints, totals.todayPoints]);

  // Entertainment time calculations (takes spend minutes, converts to hours)
  const todayEntertainment = useMemo(() => {
    const now = new Date();
    const yesterday = addDays(now, -1);
    const todayMins = spends
      .filter(s => isSameDay(parseISO(s.created_at), now))
      .reduce((s, i) => s + i.minutes, 0);
    const todayHours = Number((todayMins / 60).toFixed(1));

    const weekStart = addDays(now, -7);
    const weekSpends = spends.filter(s => {
      const d = parseISO(s.created_at);
      return d > weekStart && d <= yesterday;
    });
    const weekTotalMins = weekSpends.reduce((s, i) => s + i.minutes, 0);
    const weekAvgHours = Number((weekTotalMins / 60 / 7).toFixed(2));

    const monthStart = addDays(now, -30);
    const monthSpends = spends.filter(s => {
      const d = parseISO(s.created_at);
      return d > monthStart && d <= yesterday;
    });
    const monthTotalMins = monthSpends.reduce((s, i) => s + i.minutes, 0);
    const monthAvgHours = Number((monthTotalMins / 60 / 30).toFixed(2));

    return { todayHours, weekAvgHours, monthAvgHours };
  }, [spends]);

  const trendData = useMemo(() => {
    const start = periodStart(period);
    const days = period === "week" ? 7 : period === "month" ? 31 : 12;
    return Array.from({ length: days }).map((_, i) => {
      const date = period === "year" ? new Date(new Date().getFullYear(), i, 1) : addDays(start, i);
      const next = period === "year" ? new Date(new Date().getFullYear(), i + 1, 1) : endOfDay(date);
      const pts = records.filter(r => { const c = parseISO(r.created_at); return !isAfter(start, c) && !isAfter(c, next); })
        .filter(r => period === "year" ? parseISO(r.created_at).getMonth() === i : isSameDay(parseISO(r.created_at), date))
        .reduce((s, r) => s + r.points, 0);
      const entMins = spends.filter(s => { const c = parseISO(s.created_at); return !isAfter(start, c) && !isAfter(c, next); })
        .filter(r => period === "year" ? parseISO(s.created_at).getMonth() === i : isSameDay(parseISO(s.created_at), date))
        .reduce((s, r) => s + r.minutes, 0);
      const earnedMins = records.filter(r => { const c = parseISO(r.created_at); return !isAfter(start, c) && !isAfter(c, next); })
        .filter(r => period === "year" ? parseISO(r.created_at).getMonth() === i : isSameDay(parseISO(r.created_at), date))
        .reduce((s, r) => s + r.earned_minutes, 0);
      return { label: chartLabel(date, period), 积分: Number(pts.toFixed(1)), 娱乐: Number((entMins / 60).toFixed(2)), 储藏: Number(((earnedMins - entMins) / 60).toFixed(2)) };
    });
  }, [period, records, spends]);

  const categoryData = useMemo(() => {
    const start = periodStart(period);
    const periodRecords = records.filter(record => !isAfter(start, parseISO(record.created_at)) && !isAfter(parseISO(record.created_at), new Date()));
    return categories.map(category => ({
      name: category.name,
      value: Number(periodRecords.filter(record => record.category === category.name).reduce((sum, record) => sum + record.decimal_hours, 0).toFixed(2)),
      color: category.color,
    }));
  }, [records, categories, period]);

  // ---------- unified history ----------
  const history = useMemo<HistoryItem[]>(() => {
    const acts: HistoryItem[] = records.map(r => ({
      id: r.id, kind: "activity" as const, created_at: r.created_at,
      category: r.category, hours: r.hours, minutes: r.minutes,
      focus_score: r.focus_score, points: r.points, earned_minutes: r.earned_minutes,
    }));
    const sps: HistoryItem[] = spends.map(s => ({
      id: s.id + "-spend", kind: "spend" as const, created_at: s.created_at, amount: s.minutes,
    }));
    return [...acts, ...sps].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [records, spends]);

  // ---------- actions ----------
  async function saveActivityRecord(cat: string, rawHours: number, rawMinutes: number, score: number, toastPrefix?: string): Promise<boolean> {
    if (saving) return false;
    const h = clampNumber(Math.floor(rawHours), 0, 24);
    const m = h === 24 ? 0 : clampNumber(Math.floor(rawMinutes), 0, 59);
    if (!cat) { showToast("请先选择活动分类", "error"); return false; }
    if (h === 0 && m === 0) { showToast("请填写时间", "error"); return false; }
    const dec = decimalHours(h, m), pts = dec * score;
    const item: ActivityRecord = {
      id: crypto.randomUUID(), user_id: userId || undefined, profile_id: userId || "",
      category: cat, hours: h, minutes: m, decimal_hours: Number(dec.toFixed(2)),
      focus_score: score, points: Number(pts.toFixed(2)), earned_minutes: Number((pts * 4).toFixed(1)),
      created_at: new Date().toISOString(),
    };
    setSaving("activity");
    try {
      if (supabase && userId) {
        const { error } = await supabase.from("activity_records").insert({ ...item, user_id: userId });
        if (error) {
          const blockedByOldCategoryRule = error.message.toLowerCase().includes("category") && error.message.toLowerCase().includes("check");
          showToast(blockedByOldCategoryRule ? "数据库需要升级后才能记录自定义分类" : `保存失败：${error.message}`, "error");
          return false;
        }
      }
      setRecords(current => [item, ...current.filter(record => record.id !== item.id)]);
      showToast((toastPrefix || "记录成功！") + "+" + formatMinutes(item.earned_minutes) + " 分钟娱乐时间");
      return true;
    } catch {
      showToast("网络连接失败，本次活动尚未保存", "error");
      return false;
    } finally {
      setSaving(null);
    }
  }

  async function saveSpendRecord(rawAmountInput: number, allowOverdraft: boolean, toastPrefix?: string): Promise<boolean> {
    if (saving) return false;
    const rawAmount = Math.floor(rawAmountInput);
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) { showToast("请输入正确的分钟数", "error"); return false; }
    const amount = clampNumber(rawAmount, 1, 1440);
    if (!allowOverdraft && amount > totals.balance) {
      showToast(`当前只有 ${formatMinutes(totals.balance)} 分钟可用`, "error");
      return false;
    }
    const item: EntertainmentSpend = { id: crypto.randomUUID(), user_id: userId || undefined, profile_id: userId || "", minutes: amount, created_at: new Date().toISOString() };
    setSaving("spend");
    try {
      if (supabase && userId) {
        const { error } = await supabase.from("entertainment_spends").insert({ ...item, user_id: userId });
        if (error) { showToast(`保存失败：${error.message}`, "error"); return false; }
      }
      setSpends(current => [item, ...current.filter(spend => spend.id !== item.id)]);
      const nextBalance = totals.balance - amount;
      if (allowOverdraft && nextBalance < 0) {
        showToast(`${toastPrefix || "已扣除"} ${amount} 分钟（当前透支 ${formatMinutes(Math.abs(nextBalance))} 分钟）`, "error");
      } else {
        showToast(`${toastPrefix || "消耗"} ${amount} 分钟娱乐时间`);
      }
      return true;
    } catch {
      showToast("网络连接失败，本次消耗尚未保存", "error");
      return false;
    } finally {
      setSaving(null);
    }
  }

  async function addRecord() {
    const ok = await saveActivityRecord(selectedCat, Number(hours), Number(minutes), focusScore);
    if (ok && timer.mode === "idle") {
      const now = Date.now();
      setNowMs(now);
      setTimer(prev => ({ ...prev, idleSince: now }));
    }
  }

  async function addSpend() {
    const ok = await saveSpendRecord(Number(spendMinutes), false);
    if (ok) {
      setSpendMinutes("");
      if (timer.mode === "idle") {
        const now = Date.now();
        setNowMs(now);
        setTimer(prev => ({ ...prev, idleSince: now }));
      }
    }
  }

  // ---------- timer actions ----------
  function startActivityTimer(categoryOverride?: string) {
    const targetCat = categoryOverride || selectedCat || categories[0]?.name || "投资";
    const now = Date.now();
    setNowMs(now);
    setTimer(prev => ({
      ...prev,
      mode: "activity",
      startedAt: now,
      category: targetCat,
      autoStartedPlay: false,
    }));
    showToast(`已开始「${targetCat}」计时`);
  }

  function startPlayTimer() {
    const now = Date.now();
    setNowMs(now);
    setTimer(prev => ({
      ...prev,
      mode: "play",
      startedAt: now,
      autoStartedPlay: false,
    }));
    showToast("已开始游玩时间计时");
  }

  async function finishActivityTimer(nextMode: "idle" | "play" = "idle") {
    if (saving || timer.mode !== "activity" || !timer.startedAt) return;
    const elapsedSec = Math.max(0, Math.floor((Date.now() - timer.startedAt) / 1000));
    const activeCat = timer.category || selectedCat || categories[0]?.name || "投资";

    if (nextMode === "play" && elapsedSec < 30) {
      const now = Date.now();
      setNowMs(now);
      setTimer(prev => ({ ...prev, mode: "play", startedAt: now, autoStartedPlay: false }));
      showToast("活动不足 30 秒未计入，已切换至游玩计时");
      return;
    }

    const totalMins = clampNumber(Math.max(1, Math.round(elapsedSec / 60)), 1, 1440);
    const h = Math.floor(totalMins / 60);
    const m = h === 24 ? 0 : totalMins % 60;
    const ok = await saveActivityRecord(activeCat, h, m, focusScore, `「${activeCat}」已记录 ${totalMins} 分钟，`);
    if (!ok) return;

    const now = Date.now();
    setNowMs(now);
    if (nextMode === "play") {
      setTimer(prev => ({ ...prev, mode: "play", startedAt: now, idleSince: now, autoStartedPlay: false }));
    } else {
      setTimer(prev => ({ ...prev, mode: "idle", startedAt: null, idleSince: now, autoStartedPlay: false }));
    }
  }

  async function finishPlayTimer(nextMode: "idle" | "activity" = "idle") {
    if (saving || timer.mode !== "play" || !timer.startedAt) return;
    const elapsedSec = Math.max(0, Math.floor((Date.now() - timer.startedAt) / 1000));
    const targetCat = selectedCat || categories[0]?.name || "投资";

    if (elapsedSec < 30) {
      const now = Date.now();
      setNowMs(now);
      if (nextMode === "activity") {
        setTimer(prev => ({ ...prev, mode: "activity", startedAt: now, category: targetCat, autoStartedPlay: false }));
        showToast(`游玩不足 30 秒未扣除，已开始「${targetCat}」计时`);
      } else {
        setTimer(prev => ({ ...prev, mode: "idle", startedAt: null, idleSince: now, autoStartedPlay: false }));
        showToast("游玩不足 30 秒，未扣除娱乐时间");
      }
      return;
    }

    const spendMins = clampNumber(Math.max(1, Math.round(elapsedSec / 60)), 1, 1440);
    const ok = await saveSpendRecord(spendMins, true, timer.autoStartedPlay ? "自动游玩结算，扣除" : "游玩结束，扣除");
    if (!ok) return;

    const now = Date.now();
    setNowMs(now);
    if (nextMode === "activity") {
      setTimer(prev => ({ ...prev, mode: "activity", startedAt: now, idleSince: now, category: targetCat, autoStartedPlay: false }));
    } else {
      setTimer(prev => ({ ...prev, mode: "idle", startedAt: null, idleSince: now, autoStartedPlay: false }));
    }
  }

  function discardTimer() {
    const now = Date.now();
    setNowMs(now);
    setTimer(prev => ({ ...prev, mode: "idle", startedAt: null, idleSince: now, autoStartedPlay: false }));
    showToast("已放弃本次计时");
  }

  function toggleAutoPlay() {
    const now = Date.now();
    setNowMs(now);
    setTimer(prev => {
      const nextEnabled = !prev.autoPlayEnabled;
      return {
        ...prev,
        autoPlayEnabled: nextEnabled,
        idleSince: nextEnabled && prev.mode === "idle" ? now : prev.idleSince,
      };
    });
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
        showToast(`已删除活动，可用娱乐时间 -${formatMinutes(item.earned_minutes || 0)} 分钟`);
      } else {
        const spendId = item.id.replace("-spend", "");
        if (supabase && userId) {
          const { data, error } = await supabase.from("entertainment_spends").delete().eq("id", spendId).eq("user_id", userId).select("id").maybeSingle();
          if (error || !data) { showToast(error ? `删除失败：${error.message}` : "请先执行数据库升级脚本", "error"); return; }
        }
        setSpends(current => current.filter(spend => spend.id !== spendId));
        showToast(`已删除消耗，可用娱乐时间 +${formatMinutes(item.amount || 0)} 分钟`);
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
    if (exists) { setCatMsg("已存在同名分类"); return; }
    const item: UserCategory = { id: crypto.randomUUID(), name: newCatName.trim(), color: newCatColor, created_at: new Date().toISOString() };
    const { error } = await supabase.from("categories").insert({ ...item, user_id: userId });
    if (error) { setCatMsg("添加失败: " + error.message); return; }
    setCategories(c => [...c, item]);
    setNewCatName(""); setCatMsg("");
    showToast("分类已添加");
  }

  async function handleDeleteCategory(cat: UserCategory) {
    if (!supabase || !userId) return;
    const hasRecords = records.some(r => r.category === cat.name);
    if (hasRecords) { setCatMsg("该分类已有记录，无法删除"); return; }
    const { error } = await supabase.from("categories").delete().eq("id", cat.id).eq("user_id", userId);
    if (error) { setCatMsg("删除失败: " + error.message); return; }
    setCategories(c => c.filter(x => x.id !== cat.id));
    if (selectedCat === cat.name && categories.length > 1) setSelectedCat(categories.find(x => x.id !== cat.id)?.name || "");
    showToast("分类已删除");
  }

  async function handleLogout() {
    if (supabase) await supabase.auth.signOut();
    router.replace("/login");
  }

  if (authLoading) return <main className="flex min-h-screen items-center justify-center"><p className="text-slate-400">加载中...</p></main>;

  const colorByCat = (name: string) => categories.find(c => c.name === name)?.color || "#0EA5A4";
  const idleProgressPct = Math.max(0, Math.min(100, (idleRemainingSec / AUTO_PLAY_IDLE_SECONDS) * 100));
  const projectedPlayBalance = totals.balance - livePlayMinutes;

  return (
    <>
      {/* Toast */}
      {toast && (
        <div className="toast-animate fixed left-1/2 top-[max(1rem,env(safe-area-inset-top))] z-[100] w-max max-w-[calc(100vw-2rem)] -translate-x-1/2">
          <div className={`rounded-lg px-5 py-3 text-sm font-semibold shadow-lg backdrop-blur ${toast.type === "success" ? "bg-aqua/95 text-white" : "bg-coral/95 text-white"}`}>
            {toast.msg}
          </div>
        </div>
      )}

      {/* Top bar */}
      <header className="safe-top fixed left-0 right-0 top-0 z-50 flex items-center justify-between gap-2 border-b border-line/70 bg-canvas/90 px-4 py-2 backdrop-blur-xl sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-aqua/25 bg-aqua/10 text-aqua">
            <Sparkles size={19} />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-slate-100">欢愉值时间银行</p>
            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
              <span className={`h-1.5 w-1.5 rounded-full ${syncState === "cloud" ? "bg-emerald-400" : "bg-amber-400"}`} />
              <span className="truncate">{userEmail || "本地模式"}</span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {timerHydrated && timer.mode === "activity" && (
            <div className="hidden items-center gap-1.5 rounded-lg border border-aqua/35 bg-aqua/10 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-aqua sm:flex">
              <span className="h-2 w-2 animate-pulse rounded-full bg-aqua" />
              <span className="max-w-20 truncate">{timer.category}</span>
              <span>{formatClock(activeElapsedSec)}</span>
            </div>
          )}
          {timerHydrated && timer.mode === "play" && (
            <div className="hidden items-center gap-1.5 rounded-lg border border-coral/40 bg-coral/15 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-coral sm:flex">
              <span className="h-2 w-2 animate-pulse rounded-full bg-coral" />
              <span>{timer.autoStartedPlay ? "自动游玩" : "游玩中"}</span>
              <span>{formatClock(activeElapsedSec)}</span>
            </div>
          )}
          {timerHydrated && timer.mode === "idle" && timer.autoPlayEnabled && (
            <div className="hidden items-center gap-1.5 rounded-lg border border-amber/35 bg-amber/10 px-2.5 py-1.5 text-xs font-semibold tabular-nums text-amber sm:flex">
              <span className="h-2 w-2 rounded-full bg-amber" />
              <span>待机 {formatClock(idleRemainingSec)}</span>
            </div>
          )}
          <button aria-label="管理分类" title="管理分类" onClick={() => setShowCatModal(true)} className="icon-button">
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
          <div className="w-full max-w-sm rounded-lg border border-line bg-panel p-5 shadow-deep" onClick={e => e.stopPropagation()}>
            <h3 className="mb-4 text-lg font-semibold">管理分类</h3>
            <div className="mb-4 flex max-h-48 flex-col gap-2 overflow-y-auto">
              {categories.map(c => (
                <div key={c.id} className="flex items-center justify-between rounded-lg bg-elevated px-3 py-2.5 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: c.color }} />
                    <span className="font-semibold">{c.name}</span>
                  </div>
                  <button aria-label={`删除分类 ${c.name}`} onClick={() => handleDeleteCategory(c)} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-line hover:text-coral">
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_44px] gap-2">
              <input className="h-11 min-w-0 rounded-lg border border-line bg-canvas px-3 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-aqua" placeholder="分类名称" value={newCatName} onChange={e => setNewCatName(e.target.value)} />
              <button aria-label="添加分类" onClick={handleAddCategory} className="flex h-11 w-11 items-center justify-center rounded-lg bg-aqua text-white transition hover:brightness-110"><Plus size={18} /></button>
              <div className="col-span-2 grid grid-cols-8 gap-1">
                {colorPalette.slice(0, 8).map(c => (
                  <button aria-label={`选择颜色 ${c}`} key={c} onClick={() => setNewCatColor(c)} className={`aspect-square w-full rounded-full border-2 ${newCatColor === c ? "border-white" : "border-transparent"}`} style={{ backgroundColor: c }} />
                ))}
              </div>
            </div>
            {catMsg && <p className="mt-2 text-xs text-red-500">{catMsg}</p>}
            <button onClick={() => setShowCatModal(false)} className="mt-4 h-11 w-full rounded-lg bg-aqua text-sm font-semibold text-white">完成</button>
          </div>
        </div>
      )}

      <main className="safe-bottom mx-auto flex min-h-screen w-full max-w-[1180px] flex-col gap-4 overflow-x-hidden px-4 pb-8 pt-24 sm:px-6 lg:grid lg:grid-cols-[minmax(0,0.94fr)_minmax(0,1.06fr)] lg:gap-5 lg:pt-28">

        {/* ===== Left Column ===== */}
        <section className="flex min-w-0 flex-col gap-4">
          <div className="relative overflow-hidden rounded-lg border border-line bg-ink p-5 text-white shadow-deep sm:p-6">
            <div className={`absolute inset-x-0 top-0 h-px ${totals.balance < 0 ? "bg-coral/80" : "bg-aqua/70"}`} />
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm text-white/65">
                  <span className={`h-2 w-2 rounded-full ${totals.balance < 0 ? "bg-coral" : "bg-emerald-400"}`} />
                  <p>当前可用娱乐时间</p>
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className={`min-w-0 text-4xl font-semibold tabular-nums tracking-normal sm:text-5xl ${totals.balance < 0 ? "text-coral" : ""}`}>{formatMinutes(totals.balance)}</span>
                  <span className="text-sm text-white/45">分钟</span>
                </div>
              </div>
              <div className="shrink-0 border-l border-white/10 pl-4 text-right">
                <p className="text-xs text-white/50">今日已娱乐</p>
                <p className="mt-1 text-xl font-semibold tabular-nums">{todayEntertainment.todayHours}<span className="ml-1 text-xs font-normal text-white/45">小时</span></p>
                <p className="mt-1 text-xs text-white/35">周均 {todayEntertainment.weekAvgHours}h · 月均 {todayEntertainment.monthAvgHours}h</p>
              </div>
            </div>
            <div className="mt-6 grid grid-cols-3 divide-x divide-white/10 border-t border-white/10 pt-4 text-sm">
              <GoalStat label="今日积分" value={totals.todayPoints} gap={targetGap.todayGap} target={DAILY_TARGET} />
              <GoalStat label="本周积分" value={weekPoints} gap={targetGap.weekGap} target={targetGap.weekExpected} />
              <GoalStat label="本月积分" value={monthPoints} gap={targetGap.monthGap} target={targetGap.monthExpected} />
            </div>
          </div>

          {/* ===== Live Supervision Timer Panel ===== */}
          <Panel
            title="全程计时器"
            icon={<Timer size={20} />}
            rightSlot={
              <button
                type="button"
                role="switch"
                aria-checked={timer.autoPlayEnabled}
                onClick={toggleAutoPlay}
                className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  timer.autoPlayEnabled
                    ? "border-amber/40 bg-amber/15 text-amber"
                    : "border-line bg-elevated text-slate-400 hover:text-slate-200"
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${timer.autoPlayEnabled ? "bg-amber" : "bg-slate-500"}`} />
                <span>{timer.autoPlayEnabled ? "空闲1分自动游玩：开" : "自动监督：暂停"}</span>
              </button>
            }
          >
            {timer.mode === "idle" && (
              <>
                {timer.autoPlayEnabled ? (
                  <div className="rounded-lg border border-amber/30 bg-amber/10 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-sm font-semibold text-amber">
                        <ShieldAlert size={16} />
                        <span>当前无计时，即将自动计入游玩时间</span>
                      </div>
                      <span className="text-lg font-bold tabular-nums text-amber">{formatClock(idleRemainingSec)}</span>
                    </div>
                    <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-canvas/80">
                      <div
                        className="h-full rounded-full bg-amber transition-all duration-500"
                        style={{ width: `${idleProgressPct}%` }}
                      />
                    </div>
                    <p className="mt-2 text-xs text-slate-300">超过 1 分钟未启动任何计时，将自动开始游玩计时并扣减娱乐时间。</p>
                  </div>
                ) : (
                  <div className="rounded-lg border border-line bg-elevated/70 px-4 py-3 text-xs text-slate-400">
                    自动监督已暂停（适合睡眠或离席）。重新开启后将恢复空闲 1 分钟自动游玩倒计时。
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={() => startActivityTimer()}
                    className="flex h-12 items-center justify-center gap-2 rounded-lg border border-aqua/35 bg-aqua px-4 text-sm font-bold text-[#0c1513] transition hover:bg-[#5bd3c8] active:scale-[0.985] disabled:opacity-55"
                  >
                    <Play size={16} fill="currentColor" />
                    <span className="truncate">开始「{selectedCat || categories[0]?.name || "活动"}」计时</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={startPlayTimer}
                    className="flex h-12 items-center justify-center gap-2 rounded-lg border border-coral/35 bg-coral/15 px-4 text-sm font-semibold text-coral transition hover:bg-coral hover:text-white active:scale-[0.985] disabled:opacity-55"
                  >
                    <Gamepad2 size={16} />
                    <span>开始游玩计时</span>
                  </button>
                </div>
              </>
            )}

            {timer.mode === "activity" && (
              <>
                <div className="rounded-lg border border-aqua/30 bg-aqua/10 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-aqua" />
                      <span className="rounded-md px-2 py-0.5 text-xs font-semibold" style={{ backgroundColor: colorByCat(timer.category), color: contrastTextColor(colorByCat(timer.category)) }}>
                        {timer.category}
                      </span>
                      <span className="text-xs text-slate-300">活动计时中</span>
                    </div>
                    <span className="text-xs text-slate-400">
                      预计 +{liveActivityPreview.points.toFixed(1)} 积分 · +{formatMinutes(liveActivityPreview.earned)} 分
                    </span>
                  </div>
                  <p className="mt-3 text-center text-4xl font-semibold tabular-nums tracking-wider text-white sm:text-5xl">
                    {formatClock(activeElapsedSec)}
                  </p>
                  <div className="mt-4 rounded-md border border-line/70 bg-canvas/50 px-3 py-2.5">
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-slate-400">结算专注评分</span>
                      <span className="font-semibold tabular-nums text-aqua">{focusScore}</span>
                    </div>
                    <input className="focus-slider h-7 w-full" type="range" min="0" max="20" value={focusScore} onChange={e => setFocusScore(Number(e.target.value))} />
                  </div>
                </div>

                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={() => finishActivityTimer("idle")}
                    className="flex h-11 items-center justify-center gap-1.5 rounded-lg bg-aqua px-3 text-sm font-bold text-[#0c1513] transition hover:bg-[#5bd3c8] disabled:opacity-55"
                  >
                    <Square size={14} fill="currentColor" />
                    <span>{saving === "activity" ? "保存中..." : "结束并记录"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={() => finishActivityTimer("play")}
                    className="flex h-11 items-center justify-center gap-1.5 rounded-lg border border-coral/35 bg-coral/15 px-3 text-sm font-semibold text-coral transition hover:bg-coral hover:text-white disabled:opacity-55"
                  >
                    <Gamepad2 size={15} />
                    <span>切去游玩</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={discardTimer}
                    title="放弃本次计时"
                    aria-label="放弃本次计时"
                    className="flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-elevated text-slate-400 transition hover:border-slate-500 hover:text-slate-100"
                  >
                    <RotateCcw size={16} />
                  </button>
                </div>
              </>
            )}

            {timer.mode === "play" && (
              <>
                <div className="rounded-lg border border-coral/40 bg-coral/10 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-coral" />
                      <span className="rounded-md bg-coral/20 px-2 py-0.5 text-xs font-semibold text-coral">
                        {timer.autoStartedPlay ? "空闲超时自动启动" : "手动游玩计时"}
                      </span>
                    </div>
                    <span className="text-xs text-slate-300">
                      本次约 -{formatMinutes(livePlayMinutes)} 分钟
                    </span>
                  </div>
                  <p className="mt-3 text-center text-4xl font-semibold tabular-nums tracking-wider text-coral sm:text-5xl">
                    {formatClock(activeElapsedSec)}
                  </p>
                  <p className={`mt-2 text-center text-xs tabular-nums ${projectedPlayBalance < 0 ? "text-coral" : "text-slate-300"}`}>
                    结算后预计可用娱乐时间：{formatMinutes(projectedPlayBalance)} 分钟
                    {projectedPlayBalance < 0 ? "（已透支，快切回活动赚积分！）" : ""}
                  </p>
                </div>

                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={() => finishPlayTimer("activity")}
                    className="flex h-11 items-center justify-center gap-1.5 rounded-lg bg-aqua px-3 text-sm font-bold text-[#0c1513] transition hover:bg-[#5bd3c8] disabled:opacity-55"
                  >
                    <Play size={14} fill="currentColor" />
                    <span className="truncate">切回「{selectedCat || categories[0]?.name || "活动"}」</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={() => finishPlayTimer("idle")}
                    className="flex h-11 items-center justify-center gap-1.5 rounded-lg border border-coral/35 bg-coral/15 px-3 text-sm font-semibold text-coral transition hover:bg-coral hover:text-white disabled:opacity-55"
                  >
                    <Square size={14} fill="currentColor" />
                    <span>{saving === "spend" ? "结算中..." : "结束并扣除"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={discardTimer}
                    title="放弃本次计时（不扣除）"
                    aria-label="放弃本次计时"
                    className="flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-elevated text-slate-400 transition hover:border-slate-500 hover:text-slate-100"
                  >
                    <RotateCcw size={16} />
                  </button>
                </div>
              </>
            )}
          </Panel>

          <Panel title="记录活动" icon={<Plus size={20} />}>
            <div className="flex flex-wrap gap-2" role="group" aria-label="活动分类">
              {categories.map(c => (
                <button key={c.id} onClick={() => setSelectedCat(c.name)} aria-pressed={selectedCat === c.name}
                  className={`flex h-11 items-center gap-2 rounded-lg border px-3.5 text-sm font-semibold transition ${selectedCat === c.name ? "border-transparent shadow-soft" : "border-line bg-elevated text-slate-200 hover:border-slate-500 hover:bg-line"}`}
                  style={selectedCat === c.name ? { backgroundColor: c.color, color: contrastTextColor(c.color) } : {}}>
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: selectedCat === c.name ? "currentColor" : c.color }} />
                  <span>{c.name}</span>
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <NumberField label="小时" value={hours} onChange={setHours} min={0} max={24} />
              <NumberField label="分钟" value={minutes} onChange={setMinutes} min={0} max={59} />
            </div>
            <div className="rounded-lg border border-line/80 bg-elevated p-4">
              <div className="mb-2 flex items-center justify-between"><label className="text-sm font-semibold text-slate-300">专注评分</label><span className="rounded-md bg-aqua/10 px-2.5 py-1 text-xl font-semibold tabular-nums text-aqua">{focusScore}</span></div>
              <input className="focus-slider h-10 w-full" type="range" min="0" max="20" value={focusScore} onChange={e => setFocusScore(Number(e.target.value))} />
              <div className="flex justify-between text-[11px] text-slate-600"><span>0</span><span>20</span></div>
            </div>
            <div className="grid grid-cols-3 divide-x divide-line rounded-lg border border-line bg-canvas/40 p-3 text-center text-sm">
              <Metric label="小时" value={preview.decimal.toFixed(2)} />
              <Metric label="积分" value={preview.points.toFixed(1)} />
              <Metric label="娱乐" value={`${preview.earned.toFixed(0)}分`} />
            </div>
            <button disabled={saving !== null} onClick={addRecord} className="primary-button group">{saving === "activity" ? "正在保存..." : <><span>记录本次活动</span><ArrowRight className="transition-transform group-hover:translate-x-0.5" size={19} /></>}</button>
          </Panel>

          <Panel title="消耗娱乐时间" icon={<Flame size={20} />}>
            <div className="flex gap-3">
              <div className="relative min-w-0 flex-1">
                <input className="h-14 w-full rounded-lg border border-line bg-canvas px-4 pr-14 text-lg text-slate-100 outline-none placeholder:text-slate-600 focus:border-coral/70" inputMode="numeric" placeholder="分钟数" value={spendMinutes} onChange={e => setSpendMinutes(e.target.value)} />
                <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm text-slate-500">分钟</span>
              </div>
              <button disabled={saving !== null} onClick={addSpend} className="h-14 min-w-20 shrink-0 rounded-lg border border-coral/30 bg-coral/15 px-5 font-semibold text-coral transition hover:bg-coral hover:text-white active:scale-[0.98] disabled:cursor-wait disabled:opacity-60">{saving === "spend" ? "保存中" : "确认"}</button>
            </div>
          </Panel>
        </section>

        {/* ===== Right Column ===== */}
        <section className="flex min-w-0 flex-col gap-4">


          <Panel title="数据看板" icon={<BarChart3 size={20} />}>
            <div className="grid grid-cols-3 gap-2 rounded-lg bg-elevated p-1">
              {(["week", "month", "year"] as Period[]).map(p => (
                <button key={p} onClick={() => setPeriod(p)} className={`h-11 rounded-md font-semibold transition ${period === p ? "bg-aqua text-white shadow-sm" : "text-slate-400 hover:text-slate-100"}`}>{p === "week" ? "周" : p === "month" ? "月" : "年"}</button>
              ))}
            </div>
            <ChartHeading title="积分与娱乐趋势" meta={period === "week" ? "本周" : period === "month" ? "本月" : "本年"} />
            <div className="h-60 w-full rounded-lg border border-line/60 bg-canvas/25 px-1 pt-2">
              <ResponsiveContainer>
                <LineChart data={trendData} margin={{ top: 12, right: 4, left: -24, bottom: 0 }}>
                  <CartesianGrid stroke="#2A2F2C" strokeDasharray="4 4" />
                  <XAxis dataKey="label" axisLine={{ stroke: "#454B47" }} tickLine={false} tick={chartTick} interval={period === "month" ? 5 : 0} />
                  <YAxis yAxisId="left" axisLine={false} tickLine={false} tick={chartTick} />
                  <YAxis yAxisId="right" orientation="right" axisLine={false} tickLine={false} tick={chartTick} label={{ value: "小时", angle: -90, position: "insideRight", offset: 2, fill: "#9CA3AF" }} />
                  <Tooltip contentStyle={chartTooltipStyle} labelStyle={chartLabelStyle} />
                  <Legend formatter={value => <span className="text-slate-300">{value}</span>} onMouseEnter={entry => setHighlightedLine(String(entry.value ?? ""))} onMouseLeave={() => setHighlightedLine(null)} />
                  <Line yAxisId="left" type="monotone" dataKey="积分" stroke="#20B8AE" strokeWidth={3} dot={false} name="积分" strokeOpacity={highlightedLine === null || highlightedLine === "积分" ? 1 : 0.15} />
                  <Line yAxisId="right" type="monotone" dataKey="娱乐" stroke="#FF745F" strokeWidth={2} dot={false} name="娱乐(小时)" strokeOpacity={highlightedLine === null || highlightedLine === "娱乐(小时)" ? 1 : 0.15} />
                  <Line yAxisId="right" type="monotone" dataKey="储藏" stroke="#16A34A" strokeWidth={2} dot={false} name="储藏(小时)" strokeOpacity={highlightedLine === null || highlightedLine === "储藏(小时)" ? 1 : 0.15} />
                </LineChart>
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
                  <CartesianGrid stroke="#2A2F2C" strokeDasharray="4 4" />
                  <XAxis dataKey="name" axisLine={{ stroke: "#454B47" }} tickLine={false} tick={{ ...chartTick, fontSize: 12 }} /><YAxis axisLine={false} tickLine={false} tick={chartTick} />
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
          <Panel title="时间线" icon={syncState === "cloud" && hasSupabaseConfig ? <Wifi size={20} /> : <WifiOff size={20} />}>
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
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-coral/20 bg-coral/10 text-coral"><ArrowDown size={14} /></span>
                          <p className="font-semibold text-coral">消耗</p>
                          <p className="text-sm text-slate-400">{format(parseISO(item.created_at), "MM/dd HH:mm")}</p>
                        </div>
                      )}
                      {item.kind === "activity" ? (
                        <p className="mt-1.5 text-sm text-slate-300">{item.hours}小时{item.minutes}分钟 · 专注 {item.focus_score} · {Number(item.points || 0).toFixed(1)} 积分 · <span className="font-semibold text-aqua">+{formatMinutes(item.earned_minutes || 0)} 分钟</span></p>
                      ) : (
                        <p className="mt-1.5 text-sm text-slate-300"><span className="font-semibold text-coral">-{formatMinutes(item.amount || 0)} 分钟</span> 娱乐时间</p>
                      )}
                    </div>
                    <button disabled={deletingId !== null} aria-label="删除" onClick={() => deleteItem(item)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-coral/10 hover:text-coral disabled:cursor-wait disabled:opacity-50 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"><Trash2 className={deletingId === item.id ? "animate-pulse" : ""} size={16} /></button>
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

function Panel({ title, icon, rightSlot, children }: { title: string; icon: React.ReactNode; rightSlot?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-line/90 bg-panel p-4 shadow-deep sm:p-5">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-elevated text-aqua">{icon}</div>
          <h2 className="text-base font-semibold text-slate-100">{title}</h2>
        </div>
        {rightSlot}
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

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 px-2"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 truncate font-semibold tabular-nums text-slate-200">{value}</p></div>;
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
      <p className={`mt-1.5 text-[11px] tabular-nums ${gap >= 0 ? "text-emerald-400" : "text-coral"}`}>{gap >= 0 ? "+" : ""}{gap.toFixed(1)} · 目标 {target.toFixed(0)}</p>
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
