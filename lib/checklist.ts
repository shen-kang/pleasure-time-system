import type { SupabaseClient } from "@supabase/supabase-js";
import { differenceInBusinessCalendarDays, endOfBusinessDay, formatBusinessDate, parseBusinessDateKey, startOfBusinessDay } from "./timezone";

export const CHECKLIST_CATEGORIES = [
  { key: "focus", label: "专注事项", placeholder: "添加一项专注任务（完成后自动赠送娱乐时间）" },
  { key: "micro", label: "微行动", placeholder: "记下一件顺手能做的小事" },
  { key: "joy", label: "快乐清单", placeholder: "记下想体验的快乐" },
  { key: "shopping", label: "待买物品", placeholder: "想买什么？" },
] as const;

export const MAX_CHECKLIST_REWARD_MINUTES = 240;
export const OVERDUE_DAILY_DECAY_FACTOR = 0.8;
export const OVERDUE_MIN_REWARD_RATIO = 0.2;

export type ChecklistDeadlineStatus = "none" | "on_track" | "due_today" | "overdue";

export type ChecklistEffectiveReward = {
  baseReward: number;
  effectiveReward: number;
  multiplier: number;
  overdueDays: number;
  remainingDays: number | null;
  status: ChecklistDeadlineStatus;
  deadlineDateKey: string | null;
};

export function normalizeChecklistDeadline(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new Error("截止日期格式不正确");
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return endOfBusinessDay(parseBusinessDateKey(trimmed)).toISOString();
  }
  const ts = Date.parse(trimmed);
  if (!Number.isFinite(ts)) throw new Error("截止日期格式不正确");
  return new Date(ts).toISOString();
}

/**
 * Calculates the active bounty reward for a checklist task considering an optional deadline.
 * - On time or no deadline: 100% reward
 * - Each overdue Shanghai calendar day decays reward by 20% (0.8^days), floored at 20%
 */
export function calculateChecklistEffectiveReward(
  baseRewardMinutes: number | null | undefined,
  deadlineAt: string | null | undefined,
  now: Date | number = Date.now(),
): ChecklistEffectiveReward {
  const baseReward = Number(Math.max(0, Number(baseRewardMinutes || 0)).toFixed(1));
  if (!deadlineAt || !Number.isFinite(Date.parse(deadlineAt))) {
    return {
      baseReward,
      effectiveReward: baseReward,
      multiplier: 1,
      overdueDays: 0,
      remainingDays: null,
      status: "none",
      deadlineDateKey: null,
    };
  }
  const deadlineDateKey = formatBusinessDate(deadlineAt, "date-key");
  const todayStart = startOfBusinessDay(now);
  const deadlineStart = startOfBusinessDay(deadlineAt);
  const diffDays = differenceInBusinessCalendarDays(deadlineStart, todayStart);

  if (diffDays > 0) {
    return {
      baseReward,
      effectiveReward: baseReward,
      multiplier: 1,
      overdueDays: 0,
      remainingDays: diffDays,
      status: "on_track",
      deadlineDateKey,
    };
  }
  if (diffDays === 0) {
    return {
      baseReward,
      effectiveReward: baseReward,
      multiplier: 1,
      overdueDays: 0,
      remainingDays: 0,
      status: "due_today",
      deadlineDateKey,
    };
  }

  const overdueDays = Math.abs(diffDays);
  const multiplier = Math.max(OVERDUE_MIN_REWARD_RATIO, Math.pow(OVERDUE_DAILY_DECAY_FACTOR, overdueDays));
  const effectiveReward = baseReward > 0 ? Math.max(1, Number((baseReward * multiplier).toFixed(1))) : 0;
  return {
    baseReward,
    effectiveReward,
    multiplier: Number(multiplier.toFixed(3)),
    overdueDays,
    remainingDays: -overdueDays,
    status: "overdue",
    deadlineDateKey,
  };
}

export const DEFAULT_CHECKLIST_REWARD_MINUTES: Record<ChecklistCategory, number> = {
  focus: 15,
  micro: 5,
  joy: 0,
  shopping: 0,
};

export const CHECKLIST_REWARD_PRESETS: Record<ChecklistCategory, readonly number[]> = {
  focus: [0, 10, 15, 30, 45, 60],
  micro: [0, 5, 10, 15, 20],
  joy: [0, 5, 10],
  shopping: [0, 5, 10],
};

export function checklistRewardEventKey(itemId: string): string {
  return `checklist-${itemId}`;
}

export function normalizeChecklistRewardMinutes(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > MAX_CHECKLIST_REWARD_MINUTES) {
    throw new Error(`完工赠送娱乐时间需在 0–${MAX_CHECKLIST_REWARD_MINUTES} 分钟之间`);
  }
  return Number(num.toFixed(1));
}

export type ChecklistCategory = typeof CHECKLIST_CATEGORIES[number]["key"];
export type ChecklistItem = {
  id: string;
  user_id: string;
  category: ChecklistCategory;
  title: string;
  next_step: string;
  notes: string;
  completed_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  sort_order?: number | null;
  reward_minutes?: number | null;
  deadline_at?: string | null;
};
export type ChecklistDraft = Pick<ChecklistItem, "category" | "title" | "next_step" | "notes"> & {
  reward_minutes?: number | null;
  deadline_at?: string | null;
};

export function validateChecklistDraft(draft: ChecklistDraft): ChecklistDraft {
  if (!CHECKLIST_CATEGORIES.some(category => category.key === draft.category)) throw new Error("请选择清单分类");
  const title = draft.title.trim();
  const next_step = draft.next_step.trim();
  const notes = draft.notes.trim();
  if (!title || title.length > 200) throw new Error("事项名称需为 1–200 个字");
  if (next_step.length > 500 || notes.length > 2000) throw new Error("下一步最多 500 字，备注最多 2000 字");
  const reward_minutes = normalizeChecklistRewardMinutes(draft.reward_minutes ?? 0);
  const deadline_at = normalizeChecklistDeadline(draft.deadline_at ?? null);
  return { category: draft.category, title, next_step, notes, reward_minutes, deadline_at };
}

export function isChecklistItem(value: unknown): value is ChecklistItem {
  if (!value || typeof value !== "object") return false;
  const row = value as ChecklistItem;
  const date = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v));
  if (typeof row.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.id)
    || typeof row.user_id !== "string" || typeof row.title !== "string"
    || typeof row.next_step !== "string" || typeof row.notes !== "string"
    || !date(row.created_at) || !date(row.updated_at)
    || !(row.sort_order == null || (Number.isSafeInteger(row.sort_order) && row.sort_order >= 0))
    || !(row.reward_minutes == null || (typeof row.reward_minutes === "number" && Number.isFinite(row.reward_minutes) && row.reward_minutes >= 0 && row.reward_minutes <= MAX_CHECKLIST_REWARD_MINUTES))
    || !(row.deadline_at == null || date(row.deadline_at))
    || !(row.completed_at === null || date(row.completed_at))
    || !(row.deleted_at === null || date(row.deleted_at))) return false;
  try { validateChecklistDraft(row); return true; } catch { return false; }
}

export function checklistGroups(items: ChecklistItem[], category: ChecklistCategory) {
  const current = items.filter(item => item.category === category && !item.deleted_at);
  return {
    open: current.filter(item => !item.completed_at).sort((a, b) => {
      if (a.sort_order != null && b.sort_order == null) return -1;
      if (a.sort_order == null && b.sort_order != null) return 1;
      return (a.sort_order ?? 0) - (b.sort_order ?? 0)
        || Date.parse(a.created_at) - Date.parse(b.created_at)
        // Preserve PostgreSQL microseconds when two inserts share a millisecond.
        || (a.created_at.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0").localeCompare((b.created_at.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0"))
        || a.id.localeCompare(b.id);
    }),
    completed: current.filter(item => item.completed_at).sort((a, b) => b.completed_at!.localeCompare(a.completed_at!) || b.id.localeCompare(a.id)),
    deleted: items.filter(item => item.deleted_at).sort((a, b) => b.deleted_at!.localeCompare(a.deleted_at!) || b.id.localeCompare(a.id)),
  };
}

export function moveChecklistItemIds(items: ChecklistItem[], itemId: string, direction: -1 | 1): string[] | null {
  const index = items.findIndex(item => item.id === itemId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= items.length) return null;
  const ids = items.map(item => item.id);
  [ids[index], ids[target]] = [ids[target], ids[index]];
  return ids;
}

export async function fetchChecklistItems(client: SupabaseClient, userId: string): Promise<ChecklistItem[]> {
  const rows: ChecklistItem[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await client.from("life_checklist_items").select("*").eq("user_id", userId)
      .order("created_at", { ascending: true }).order("id").range(from, from + 499);
    if (error) throw new Error("清单同步失败，请检查网络后重试");
    rows.push(...(data as ChecklistItem[]));
    if (data.length < 500) return rows;
  }
}

export function checklistRestoreRows(items: ChecklistItem[], userId: string) {
  return items.map(item => ({
    ...validateChecklistDraft(item), id: item.id, user_id: userId,
    created_at: item.created_at, updated_at: item.updated_at,
    completed_at: item.completed_at, deleted_at: item.deleted_at,
    ...(item.sort_order != null ? { sort_order: item.sort_order } : {}),
  }));
}
