"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Gamepad2,
  Gift,
  ListChecks,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  ShoppingBag,
  Sparkles,
  Target,
  Trash2,
  Undo2,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { supabase } from "@/lib/supabase";
import {
  CHECKLIST_CATEGORIES,
  CHECKLIST_REWARD_PRESETS,
  calculateChecklistEffectiveReward,
  checklistGroups,
  checklistRewardEventKey,
  DEFAULT_CHECKLIST_REWARD_MINUTES,
  fetchChecklistItems,
  MAX_CHECKLIST_REWARD_MINUTES,
  moveChecklistItemIds,
  validateChecklistDraft,
  type ChecklistCategory,
  type ChecklistDraft,
  type ChecklistItem,
} from "@/lib/checklist";
import { addBusinessDays, formatBusinessDate } from "@/lib/timezone";
import type { TimerKind, UserCategory } from "@/lib/types";

const icons = { focus: Target, micro: Zap, joy: Gamepad2, shopping: ShoppingBag };
const colors = { focus: "text-aqua", micro: "text-sky-400", joy: "text-berry", shopping: "text-amber-400" };
const badgeBg = {
  focus: "border-aqua/30 bg-aqua/10 text-aqua",
  micro: "border-sky-400/30 bg-sky-400/10 text-sky-400",
  joy: "border-berry/30 bg-berry/10 text-berry",
  shopping: "border-amber-400/30 bg-amber-400/10 text-amber-300",
};
const iconBtnClass =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-transparent text-slate-400 transition hover:border-line hover:bg-elevated hover:text-slate-100 disabled:opacity-35";
const inputClass =
  "w-full min-w-0 rounded-xl border border-line/90 bg-canvas/85 px-3.5 py-2.5 text-sm text-slate-100 outline-none placeholder:text-slate-500 focus:border-aqua";

function formatRewardMins(value: number) {
  return Number(value.toFixed(1)).toLocaleString("zh-CN", { maximumFractionDigits: 1 });
}

function deadlineOffsetDateKey(daysAhead: number): string {
  return formatBusinessDate(addBusinessDays(new Date(), daysAhead), "date-key");
}

type Props = {
  userId: string;
  categories: UserCategory[];
  timerBusy: boolean;
  claimedEventKeys?: Set<string>;
  requestedCategory?: ChecklistCategory | null;
  onStart: (kind: TimerKind, category: string | null) => Promise<boolean>;
  onItemsChange?: (items: ChecklistItem[]) => void;
  onCompleteItem?: (item: ChecklistItem) => Promise<void> | void;
};

export function LifeChecklist({
  userId,
  categories,
  timerBusy,
  claimedEventKeys,
  requestedCategory,
  onStart,
  onItemsChange,
  onCompleteItem,
}: Props) {
  const [items, setItems] = useState<ChecklistItem[]>([]);
  const [category, setCategory] = useState<ChecklistCategory>("focus");
  const [title, setTitle] = useState("");
  const [rewardMinutes, setRewardMinutes] = useState<number>(DEFAULT_CHECKLIST_REWARD_MINUTES.focus);
  const [customRewardInput, setCustomRewardInput] = useState("");
  const [deadlineDateInput, setDeadlineDateInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ChecklistItem | null>(null);
  const [timing, setTiming] = useState<ChecklistItem | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [sorting, setSorting] = useState(false);
  const [notice, setNotice] = useState("");
  const request = useRef(0);
  const writing = useRef(false);
  const mounted = useRef(true);
  const titleInput = useRef<HTMLInputElement>(null);
  const onItemsChangeRef = useRef(onItemsChange);
  onItemsChangeRef.current = onItemsChange;

  useEffect(() => {
    onItemsChangeRef.current?.(items);
  }, [items]);

  useEffect(() => {
    if (requestedCategory) {
      setCategory(requestedCategory);
      setRewardMinutes(DEFAULT_CHECKLIST_REWARD_MINUTES[requestedCategory]);
      setCustomRewardInput("");
      setDeadlineDateInput("");
      setTrashOpen(false);
    }
  }, [requestedCategory]);

  function selectCategory(next: ChecklistCategory) {
    setCategory(next);
    setRewardMinutes(DEFAULT_CHECKLIST_REWARD_MINUTES[next]);
    setCustomRewardInput("");
    setDeadlineDateInput("");
    setTrashOpen(false);
    setNotice("");
    setSorting(false);
  }

  const refresh = useCallback(async () => {
    if (!supabase || writing.current) return;
    const generation = ++request.current;
    try {
      const rows = await fetchChecklistItems(supabase, userId);
      if (mounted.current && generation === request.current) {
        setItems(rows);
        setError("");
      }
    } catch (cause) {
      if (mounted.current && generation === request.current) {
        setError(cause instanceof Error ? cause.message : "清单同步失败");
      }
    } finally {
      if (mounted.current && generation === request.current) setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", onVisible);
    window.addEventListener("checklist-restored", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    const interval = window.setInterval(onVisible, 60_000);
    return () => {
      mounted.current = false;
      request.current++;
      window.clearInterval(interval);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", onVisible);
      window.removeEventListener("checklist-restored", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  async function save(
    item: ChecklistItem | null,
    changes: Partial<ChecklistDraft & Pick<ChecklistItem, "completed_at" | "deleted_at">>,
  ): Promise<ChecklistItem | null> {
    if (!supabase || writing.current) return null;
    writing.current = true;
    request.current++;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const values = "title" in changes
        ? { ...changes, ...validateChecklistDraft({ ...item, ...changes } as ChecklistDraft) }
        : changes;
      const result = item
        ? await supabase
            .from("life_checklist_items")
            .update(values)
            .eq("user_id", userId)
            .eq("id", item.id)
            .eq("updated_at", item.updated_at)
            .select("*")
            .maybeSingle()
        : await supabase
            .from("life_checklist_items")
            .insert({ ...validateChecklistDraft(changes as ChecklistDraft), user_id: userId })
            .select("*")
            .single();
      if (result.error) throw new Error(result.error.message || "保存失败，请检查网络后重试");
      if (!result.data) throw new Error("这条事项已在其他设备更新，请刷新清单后重试");
      const saved = result.data as ChecklistItem;
      if (mounted.current) {
        setItems(current => [saved, ...current.filter(row => row.id !== saved.id)]);
      }
      return saved;
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "保存失败");
      return null;
    } finally {
      writing.current = false;
      if (mounted.current) {
        setBusy(false);
        setLoading(false);
      }
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    const effectiveReward = customRewardInput.trim() !== ""
      ? Number(customRewardInput)
      : rewardMinutes;
    const created = await save(null, {
      category,
      title,
      next_step: "",
      notes: "",
      reward_minutes: Number.isFinite(effectiveReward) ? effectiveReward : 0,
      deadline_at: deadlineDateInput.trim() || null,
    });
    if (created) {
      setTitle("");
      setCustomRewardInput("");
      setDeadlineDateInput("");
      setNotice("已添加");
      titleInput.current?.focus();
    }
  }

  const group = checklistGroups(items, category);
  const selected = CHECKLIST_CATEGORIES.find(option => option.key === category)!;
  const Icon = icons[category];
  const presets = CHECKLIST_REWARD_PRESETS[category];
  const pendingRewardMinutes = group.open.reduce((sum, row) => {
    if (claimedEventKeys?.has(checklistRewardEventKey(row.id))) return sum;
    const eff = calculateChecklistEffectiveReward(row.reward_minutes, row.deadline_at);
    return sum + eff.effectiveReward;
  }, 0);

  async function move(item: ChecklistItem, direction: -1 | 1) {
    if (!supabase || writing.current) return;
    const orderedIds = moveChecklistItemIds(group.open, item.id, direction);
    if (!orderedIds) return;
    writing.current = true;
    request.current++;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { data, error: moveError } = await supabase.rpc("reorder_life_checklist", {
        p_category: category,
        p_expected_ids: group.open.map(row => row.id),
        p_ordered_ids: orderedIds,
      });
      if (moveError) {
        throw new Error(
          moveError.message.includes("CHECKLIST_ORDER_CONFLICT")
            ? "清单已在其他设备更新，请刷新后重新排序"
            : "排序保存失败，请检查网络后重试",
        );
      }
      if (!Array.isArray(data)) throw new Error("排序保存失败，请刷新后重试");
      const rows = data as ChecklistItem[];
      const changedIds = new Set(rows.map(row => row.id));
      if (mounted.current) {
        setItems(current => [...current.filter(row => !changedIds.has(row.id)), ...rows]);
        setNotice("顺序已保存");
      }
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : "排序保存失败");
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function row(item: ChecklistItem, deleted = false, index = -1) {
    const itemReward = Math.max(0, Number(item.reward_minutes || 0));
    const effReward = calculateChecklistEffectiveReward(itemReward, item.deadline_at);
    const rewardClaimed = Boolean(claimedEventKeys?.has(checklistRewardEventKey(item.id)));
    const completed = Boolean(item.completed_at);

    return (
      <li
        key={item.id}
        className={`group flex min-w-0 items-start gap-2.5 rounded-xl border px-3 py-2.5 transition ${
          completed || deleted
            ? "border-line/50 bg-canvas/30 opacity-80"
            : "border-line/75 bg-elevated/45 hover:border-aqua/40 hover:bg-elevated/70"
        }`}
      >
        {deleted ? (
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-elevated text-slate-500">
            <Trash2 size={15} />
          </span>
        ) : (
          <button
            type="button"
            disabled={busy || sorting}
            aria-label={`${completed ? "恢复待办" : "完成"}：${item.title}`}
            aria-pressed={completed}
            onClick={async () => {
              const completing = !completed;
              const saved = await save(item, { completed_at: completing ? new Date().toISOString() : null });
              if (saved && completing) {
                await onCompleteItem?.(saved);
              }
            }}
            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border transition disabled:opacity-40 ${
              completed
                ? "border-emerald-400/50 bg-emerald-400/20 text-emerald-300"
                : itemReward > 0
                  ? "border-amber-400/50 bg-amber-400/10 text-transparent hover:border-amber-300 hover:bg-amber-400/20 hover:text-amber-300"
                  : "border-line bg-canvas/70 text-transparent hover:border-aqua hover:text-aqua"
            }`}
          >
            <Check size={15} strokeWidth={2.6} />
          </button>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={busy || deleted || sorting}
              onClick={() => { setError(""); setEditing(item); }}
              className={`min-w-0 break-words text-left text-sm font-medium leading-6 [overflow-wrap:anywhere] ${
                completed ? "text-slate-500 line-through" : "text-slate-100"
              }`}
            >
              {item.title}
            </button>
            {itemReward > 0 && !deleted && (
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                  rewardClaimed
                    ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300"
                    : effReward.status === "overdue"
                      ? "border-coral/40 bg-coral/15 text-coral"
                      : "border-amber-400/40 bg-amber-400/15 text-amber-300"
                }`}
              >
                {rewardClaimed ? <CheckCircle2 size={11} /> : <Gift size={11} />}
                {rewardClaimed
                  ? `已赠 +${formatRewardMins(itemReward)}m`
                  : effReward.status === "overdue"
                    ? `+${formatRewardMins(effReward.effectiveReward)}m（原${formatRewardMins(itemReward)}m·${Math.round(effReward.multiplier * 100)}%）`
                    : `+${formatRewardMins(itemReward)}m 娱乐`}
              </span>
            )}
            {!completed && !deleted && effReward.status !== "none" && (
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                  effReward.status === "overdue"
                    ? "border-coral/45 bg-coral/15 text-coral"
                    : effReward.status === "due_today"
                      ? "border-amber-400/45 bg-amber-400/15 text-amber-300"
                      : "border-sky-400/35 bg-sky-400/10 text-sky-300"
                }`}
              >
                <Clock3 size={10} />
                {effReward.status === "overdue"
                  ? `已超期 ${effReward.overdueDays} 天`
                  : effReward.status === "due_today"
                    ? "今日截止"
                    : `剩 ${effReward.remainingDays} 天`}
              </span>
            )}
          </div>
          {item.next_step && !completed && !deleted && (
            <p className="mt-1 break-words text-xs leading-5 text-slate-400 [overflow-wrap:anywhere]">
              下一步 · {item.next_step}
            </p>
          )}
          {deleted && (
            <p className="mt-1 text-xs text-slate-500">
              {CHECKLIST_CATEGORIES.find(option => option.key === item.category)?.label}
            </p>
          )}
          {completed && !deleted && (
            <p className="mt-1 text-[11px] text-slate-500">
              {formatBusinessDate(item.completed_at!, "month-day")} 完成
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {deleted ? (
            <button
              type="button"
              className={iconBtnClass}
              title="恢复事项"
              aria-label={`恢复事项：${item.title}`}
              disabled={busy}
              onClick={() => void save(item, { deleted_at: null })}
            >
              <Undo2 size={15} />
            </button>
          ) : sorting && !completed ? (
            <>
              <button
                type="button"
                className={iconBtnClass}
                title="上移"
                aria-label={`上移：${item.title}`}
                disabled={busy || index <= 0}
                onClick={() => void move(item, -1)}
              >
                <ArrowUp size={16} />
              </button>
              <button
                type="button"
                className={iconBtnClass}
                title="下移"
                aria-label={`下移：${item.title}`}
                disabled={busy || index >= group.open.length - 1}
                onClick={() => void move(item, 1)}
              >
                <ArrowDown size={16} />
              </button>
            </>
          ) : (
            <>
              {!completed && category !== "shopping" && (
                <button
                  type="button"
                  className="flex h-8 shrink-0 items-center gap-1 rounded-lg border border-aqua/30 bg-aqua/10 px-2.5 text-xs font-semibold text-aqua transition hover:bg-aqua hover:text-ink disabled:opacity-35"
                  title={timerBusy ? "已有计时进行中" : "开始专注计时"}
                  aria-label={`开始计时：${item.title}`}
                  disabled={busy || timerBusy}
                  onClick={() => setTiming(item)}
                >
                  <Play size={12} fill="currentColor" />
                  <span className="hidden sm:inline">计时</span>
                </button>
              )}
              <button
                type="button"
                className={iconBtnClass}
                title="编辑事项与赏金"
                aria-label={`编辑事项：${item.title}`}
                disabled={busy || sorting}
                onClick={() => { setError(""); setEditing(item); }}
              >
                <Pencil size={14} />
              </button>
            </>
          )}
        </div>
      </li>
    );
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className={`flex h-9 w-9 items-center justify-center rounded-xl border ${badgeBg[category]}`}>
            <ListChecks size={19} />
          </span>
          <div>
            <h2 className="text-base font-semibold text-slate-100">专注与任务清单</h2>
            <p className="text-xs text-slate-500">勾选完工即刻赠送娱乐时间</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={`${iconBtnClass} ${sorting ? "border-aqua/40 bg-aqua/15 text-aqua" : ""}`}
            title={sorting ? "完成排序" : "调整顺序"}
            aria-label="调整顺序"
            aria-pressed={sorting}
            disabled={busy || loading || trashOpen || (!sorting && group.open.length < 2)}
            onClick={() => setSorting(value => !value)}
          >
            {sorting ? <Check size={16} /> : <ArrowUpDown size={16} />}
          </button>
          <button
            type="button"
            className={iconBtnClass}
            title="刷新清单"
            aria-label="刷新清单"
            disabled={busy || loading}
            onClick={() => void refresh()}
          >
            <RefreshCw size={15} />
          </button>
          <button
            type="button"
            className={`${iconBtnClass} ${trashOpen ? "border-aqua/40 bg-aqua/15 text-aqua" : ""}`}
            title="回收站"
            aria-label="回收站"
            aria-pressed={trashOpen}
            disabled={busy}
            onClick={() => { setTrashOpen(value => !value); setSorting(false); }}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      {/* Category Tabs */}
      <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl bg-elevated/80 p-1 sm:grid-cols-4" role="tablist" aria-label="生活清单分类">
        {CHECKLIST_CATEGORIES.map((option, index) => {
          const CategoryIcon = icons[option.key];
          const count = items.filter(item => item.category === option.key && !item.completed_at && !item.deleted_at).length;
          const active = category === option.key && !trashOpen;
          return (
            <button
              type="button"
              key={option.key}
              id={`checklist-tab-${option.key}`}
              role="tab"
              aria-selected={active}
              aria-controls="checklist-content"
              tabIndex={category === option.key ? 0 : -1}
              onKeyDown={event => {
                const next =
                  event.key === "ArrowRight" ? (index + 1) % 4
                    : event.key === "ArrowLeft" ? (index + 3) % 4
                      : event.key === "Home" ? 0
                        : event.key === "End" ? 3
                          : -1;
                if (next < 0) return;
                event.preventDefault();
                selectCategory(CHECKLIST_CATEGORIES[next].key);
                document.getElementById(`checklist-tab-${CHECKLIST_CATEGORIES[next].key}`)?.focus();
              }}
              onClick={() => selectCategory(option.key)}
              className={`flex min-h-10 min-w-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition ${
                active ? "bg-panel text-slate-100 shadow-soft" : "text-slate-500 hover:text-slate-200"
              }`}
            >
              <CategoryIcon size={14} className={`shrink-0 ${colors[option.key]}`} />
              <span className="truncate">{option.label}</span>
              <span className="rounded-full bg-canvas/60 px-1.5 py-0.2 text-[10px] tabular-nums text-slate-400">
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Pending Bounty Summary Strip */}
      {!trashOpen && pendingRewardMinutes > 0 && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-400/30 bg-amber-400/[0.07] px-3.5 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-200">
            <Sparkles size={13} className="text-amber-300" />
            待办赏金池 · {group.open.length} 项待完成
          </span>
          <span className="font-bold tabular-nums text-amber-300">
            全部完成可领 +{formatRewardMins(pendingRewardMinutes)} 分钟
          </span>
        </div>
      )}

      <div id="checklist-content" role={trashOpen ? "region" : "tabpanel"} aria-label={trashOpen ? "回收站" : selected.label} className="mt-3.5">
        {!trashOpen && (
          <form onSubmit={add} className="space-y-2.5 rounded-xl border border-line/80 bg-canvas/45 p-3">
            <div className="flex gap-2">
              <input
                ref={titleInput}
                value={title}
                onChange={event => setTitle(event.target.value)}
                maxLength={200}
                aria-label={`新增${selected.label}`}
                placeholder={selected.placeholder}
                className={inputClass}
                disabled={busy || loading || sorting}
              />
              <button
                type="submit"
                disabled={busy || loading || sorting || !title.trim()}
                title="添加事项"
                aria-label="添加事项"
                className="flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-aqua px-3.5 text-sm font-bold text-ink transition hover:brightness-105 disabled:opacity-40"
              >
                {busy ? <Loader2 size={17} className="animate-spin" /> : <Plus size={18} />}
                <span className="hidden sm:inline">添加</span>
              </button>
            </div>

            {/* Quick Bounty Picker */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 font-semibold text-slate-400">
                <Gift size={12} className="text-amber-300" />完工赠娱乐：
              </span>
              {presets.map(mins => {
                const selectedChip = customRewardInput.trim() === "" && rewardMinutes === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    disabled={busy || sorting}
                    onClick={() => { setRewardMinutes(mins); setCustomRewardInput(""); }}
                    className={`rounded-lg border px-2 py-1 font-semibold tabular-nums transition ${
                      selectedChip
                        ? mins > 0
                          ? "border-amber-400/50 bg-amber-400/20 text-amber-200"
                          : "border-aqua/40 bg-aqua/15 text-aqua"
                        : "border-line/70 bg-elevated/60 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                    }`}
                  >
                    {mins === 0 ? "无" : `+${mins}m`}
                  </button>
                );
              })}
              <div className="inline-flex items-center gap-1 rounded-lg border border-line/70 bg-canvas/70 px-2 py-0.5">
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={MAX_CHECKLIST_REWARD_MINUTES}
                  step={1}
                  placeholder="自定义"
                  aria-label="自定义完工赠送娱乐分钟数"
                  value={customRewardInput}
                  onChange={e => setCustomRewardInput(e.target.value)}
                  className="w-12 bg-transparent text-xs tabular-nums text-slate-100 outline-none placeholder:text-slate-500"
                />
                <span className="text-[10px] text-slate-500">m</span>
              </div>
            </div>

            {/* Optional Deadline Picker (Time-Limited Bounty) */}
            {(category === "focus" || category === "micro") && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-400">
                  <Clock3 size={12} className="text-sky-400" />限时悬赏：
                </span>
                {([
                  { label: "不限时", value: "" },
                  { label: "今日", value: deadlineOffsetDateKey(0) },
                  { label: "3天内", value: deadlineOffsetDateKey(3) },
                  { label: "7天内", value: deadlineOffsetDateKey(7) },
                ]).map(opt => {
                  const active = deadlineDateInput === opt.value;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={busy || sorting}
                      onClick={() => setDeadlineDateInput(opt.value)}
                      className={`rounded-lg border px-2 py-0.5 font-semibold transition ${
                        active
                          ? opt.value
                            ? "border-sky-400/50 bg-sky-400/20 text-sky-300"
                            : "border-aqua/40 bg-aqua/15 text-aqua"
                          : "border-line/70 bg-elevated/60 text-slate-400 hover:border-slate-500 hover:text-slate-200"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
                <input
                  type="date"
                  aria-label="自定义悬赏截止日期"
                  value={deadlineDateInput}
                  onChange={e => setDeadlineDateInput(e.target.value)}
                  className="rounded-lg border border-line/70 bg-canvas/70 px-2 py-0.5 text-[11px] tabular-nums text-slate-200 outline-none focus:border-sky-400"
                />
              </div>
            )}
          </form>
        )}

        {error && <p role="alert" className="mt-3 rounded-lg border border-coral/30 bg-coral/10 px-3 py-2 text-xs text-coral">{error}</p>}
        <span role="status" className="sr-only">{notice}</span>

        {loading ? (
          <p className="flex min-h-28 items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 size={17} className="animate-spin" />正在同步清单
          </p>
        ) : trashOpen ? (
          <>
            <h3 className="mb-2.5 text-xs font-semibold text-slate-400">回收站 · {group.deleted.length}</h3>
            {group.deleted.length ? (
              <ul className="space-y-2">{group.deleted.map(item => row(item, true))}</ul>
            ) : (
              <p className="py-10 text-center text-sm text-slate-500">回收站为空</p>
            )}
          </>
        ) : (
          <>
            {group.open.length ? (
              <ul className="mt-3 space-y-2">{group.open.map((item, index) => row(item, false, index))}</ul>
            ) : (
              !error && (
                <div className="mt-3 flex min-h-32 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line/80 bg-canvas/25 text-slate-500">
                  <Icon size={24} strokeWidth={1.6} className={colors[category]} />
                  <p className="text-sm">{group.completed.length ? "当前事项已全部完成" : "添加你的第一条专注任务吧"}</p>
                </div>
              )
            )}
            {group.completed.length > 0 && (
              <details key={category} className="mt-4 border-t border-line/70 pt-3">
                <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-semibold text-slate-500 hover:text-slate-300">
                  <ChevronDown size={15} />已完成 · {group.completed.length}
                </summary>
                <ul className="mt-2.5 space-y-2">{group.completed.map(item => row(item))}</ul>
              </details>
            )}
          </>
        )}
      </div>

      {editing && (
        <ChecklistEditor
          item={editing}
          busy={busy}
          error={error}
          onClose={() => { setEditing(null); setError(""); }}
          onSave={async draft => {
            if (await save(editing, draft)) {
              setCategory(draft.category);
              setEditing(null);
            }
          }}
          onDelete={async () => {
            if (await save(editing, { deleted_at: new Date().toISOString() })) {
              setEditing(null);
              setNotice("已移入回收站");
            }
          }}
        />
      )}
      {timing && (
        <TimerPicker
          item={timing}
          categories={categories}
          disabled={timerBusy}
          onClose={() => setTiming(null)}
          onStart={onStart}
        />
      )}
    </>
  );
}

function ChecklistDialog({
  title,
  busy = false,
  onClose,
  children,
}: {
  title: string;
  busy?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      className="m-auto max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-2xl border border-line bg-panel p-5 text-slate-100 shadow-deep backdrop:bg-black/60 backdrop:backdrop-blur-sm"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h3 className="text-base font-semibold">{title}</h3>
        <button type="button" className={iconBtnClass} disabled={busy} title="关闭" aria-label="关闭清单窗口" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

function ChecklistEditor({
  item,
  busy,
  error,
  onClose,
  onSave,
  onDelete,
}: {
  item: ChecklistItem;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (draft: ChecklistDraft) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<ChecklistDraft>({
    title: item.title,
    category: item.category,
    next_step: item.next_step,
    notes: item.notes,
    reward_minutes: Number(item.reward_minutes || 0),
    deadline_at: item.deadline_at ? formatBusinessDate(item.deadline_at, "date-key") : "",
  });
  const presets = CHECKLIST_REWARD_PRESETS[draft.category];

  return (
    <ChecklistDialog title="编辑事项与赏金" busy={busy} onClose={onClose}>
      <form onSubmit={event => { event.preventDefault(); void onSave(draft); }} className="space-y-4">
        <label className="block space-y-1.5 text-xs text-slate-400">
          <span>事项名称</span>
          <input
            autoFocus
            required
            maxLength={200}
            className={inputClass}
            value={draft.title}
            onChange={event => setDraft({ ...draft, title: event.target.value })}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1.5 text-xs text-slate-400">
            <span>所属分类</span>
            <select
              className={inputClass}
              value={draft.category}
              onChange={event => setDraft({ ...draft, category: event.target.value as ChecklistCategory })}
            >
              {CHECKLIST_CATEGORIES.map(option => (
                <option key={option.key} value={option.key}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="block space-y-1.5 text-xs text-slate-400">
            <span>完工赠娱乐（分钟）</span>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              max={MAX_CHECKLIST_REWARD_MINUTES}
              step={1}
              className={inputClass}
              value={draft.reward_minutes ?? 0}
              onChange={event => setDraft({ ...draft, reward_minutes: Number(event.target.value) || 0 })}
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {presets.map(mins => (
            <button
              key={mins}
              type="button"
              onClick={() => setDraft({ ...draft, reward_minutes: mins })}
              className={`rounded-lg border px-2.5 py-1 text-xs font-semibold tabular-nums transition ${
                Number(draft.reward_minutes || 0) === mins
                  ? "border-amber-400/50 bg-amber-400/20 text-amber-200"
                  : "border-line bg-elevated text-slate-400 hover:text-slate-100"
              }`}
            >
              {mins === 0 ? "无赠送" : `+${mins} 分钟`}
            </button>
          ))}
        </div>
        <label className="block space-y-1.5 text-xs text-slate-400">
          <span>限时截止日期（选填 · 超期后赏金每日 8 折衰减）</span>
          <div className="flex items-center gap-2">
            <input
              type="date"
              className={inputClass}
              value={draft.deadline_at || ""}
              onChange={event => setDraft({ ...draft, deadline_at: event.target.value || null })}
            />
            {draft.deadline_at && (
              <button
                type="button"
                onClick={() => setDraft({ ...draft, deadline_at: null })}
                className="h-10 shrink-0 rounded-xl border border-line bg-elevated px-3 text-xs font-semibold text-slate-300 hover:border-coral/40 hover:text-coral"
              >
                清除
              </button>
            )}
          </div>
        </label>
        <label className="block space-y-1.5 text-xs text-slate-400">
          <span>下一步（选填）</span>
          <input
            maxLength={500}
            className={inputClass}
            value={draft.next_step}
            onChange={event => setDraft({ ...draft, next_step: event.target.value })}
          />
        </label>
        <label className="block space-y-1.5 text-xs text-slate-400">
          <span>备注（选填）</span>
          <textarea
            rows={3}
            maxLength={2000}
            className={`${inputClass} resize-y`}
            value={draft.notes}
            onChange={event => setDraft({ ...draft, notes: event.target.value })}
          />
        </label>
        {error && <p role="alert" className="text-sm text-coral">{error}</p>}
        <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
          <button
            type="button"
            className={iconBtnClass}
            title="移入回收站"
            aria-label="移入回收站"
            disabled={busy}
            onClick={() => void onDelete()}
          >
            <Trash2 size={18} />
          </button>
          <button
            type="submit"
            disabled={busy || !draft.title.trim()}
            className="flex h-11 items-center gap-2 rounded-xl bg-aqua px-5 text-sm font-bold text-ink disabled:opacity-40"
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}保存
          </button>
        </div>
      </form>
    </ChecklistDialog>
  );
}

function TimerPicker({
  item,
  categories,
  disabled,
  onClose,
  onStart,
}: {
  item: ChecklistItem;
  categories: UserCategory[];
  disabled: boolean;
  onClose: () => void;
  onStart: Props["onStart"];
}) {
  const [selection, setSelection] = useState(item.category === "joy" ? "entertainment" : categories[0]?.id || "");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const itemReward = Math.max(0, Number(item.reward_minutes || 0));

  return (
    <ChecklistDialog title="开始专注计时" busy={starting} onClose={onClose}>
      <div className="mb-4 rounded-xl border border-line/80 bg-canvas/50 p-3">
        <p className="break-words text-sm font-medium text-slate-200 [overflow-wrap:anywhere]">{item.title}</p>
        {itemReward > 0 && (
          <p className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-amber-300">
            <Gift size={13} />完成此任务将自动赠送 +{formatRewardMins(itemReward)} 分钟娱乐时间
          </p>
        )}
      </div>
      <form
        className="space-y-4"
        onSubmit={async event => {
          event.preventDefault();
          if (starting) return;
          setStarting(true);
          setError("");
          try {
            const category = categories.find(option => option.id === selection);
            const started = await onStart(selection === "entertainment" ? "entertainment" : "activity", category?.name || null);
            if (started) onClose();
            else setError("未能开始计时，请检查网络、时间余额或当前计时状态");
          } catch {
            setError("开始计时失败，请稍后重试");
          } finally {
            setStarting(false);
          }
        }}
      >
        <label className="block space-y-2 text-xs text-slate-400">
          <span>计时项目</span>
          <select required className={inputClass} value={selection} onChange={event => setSelection(event.target.value)}>
            <option disabled value="">选择项目</option>
            {categories.map(option => <option value={option.id} key={option.id}>{option.name}</option>)}
            <option value="entertainment">游玩</option>
          </select>
        </label>
        {error && <p role="alert" className="text-sm text-coral">{error}</p>}
        <button
          type="submit"
          disabled={starting || disabled || !selection}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-aqua text-sm font-bold text-ink disabled:opacity-40"
        >
          <Play size={16} />
          {starting ? "正在开始…" : disabled ? "已有计时进行中" : "开始计时"}
        </button>
      </form>
    </ChecklistDialog>
  );
}
