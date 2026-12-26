import { calculateChecklistEffectiveReward, type ChecklistItem } from "./checklist";
import { buildDailyNetHistory } from "./gamification";
import { addBusinessDays, businessDateParts, formatBusinessDate, startOfBusinessDay } from "./timezone";
import type { ActivityRecord, EntertainmentSpend, GameLedgerEvent, UserCategory } from "./types";

export type CircadianHourBucket = {
  hour: number;
  label: string;
  growthMinutes: number;
  avgGrowthScore: number | null;
  playMinutes: number;
  avgPlayScore: number | null;
  lowPlayMinutes: number;
};

export type CircadianWindowSummary = {
  startHour: number;
  endHour: number;
  label: string;
  avgScore: number;
  minutes: number;
};

export type CircadianHeatmapSummary = {
  days: number;
  buckets: CircadianHourBucket[];
  peakGrowthWindow: CircadianWindowSummary | null;
  dangerPlayWindow: CircadianWindowSummary | null;
  totalGrowthMinutes: number;
  totalPlayMinutes: number;
};

const HOUR_MS = 60 * 60 * 1000;
const SHANGHAI_OFFSET_MS = 8 * HOUR_MS;

function distributeSpanAcrossShanghaiHours(
  endMs: number,
  durationMs: number,
  onSlice: (shanghaiHour: number, sliceMinutes: number) => void,
) {
  if (!Number.isFinite(endMs) || !Number.isFinite(durationMs) || durationMs <= 0) return;
  const clampedDuration = Math.min(durationMs, 24 * HOUR_MS);
  let cursor = endMs - clampedDuration;
  while (cursor < endMs) {
    const shifted = cursor + SHANGHAI_OFFSET_MS;
    const hourIndex = Math.floor(shifted / HOUR_MS);
    const nextBoundary = (hourIndex + 1) * HOUR_MS - SHANGHAI_OFFSET_MS;
    const sliceEnd = Math.min(endMs, nextBoundary);
    const sliceMin = (sliceEnd - cursor) / 60000;
    const shanghaiHour = ((hourIndex % 24) + 24) % 24;
    if (sliceMin > 0) onSlice(shanghaiHour, sliceMin);
    cursor = sliceEnd;
  }
}

function formatHourRange(startHour: number, endHour: number) {
  const pad = (h: number) => `${String(((h % 24) + 24) % 24).padStart(2, "0")}:00`;
  return `${pad(startHour)}–${pad(endHour)}`;
}

export function buildCircadianHeatmap(params: {
  records: ActivityRecord[];
  spends: EntertainmentSpend[];
  days?: number;
  now?: Date;
}): CircadianHeatmapSummary {
  const { records, spends, days = 30, now = new Date() } = params;
  const safeDays = Math.max(1, Math.min(90, Math.floor(days)));
  const rangeStartMs = addBusinessDays(startOfBusinessDay(now), -(safeDays - 1)).getTime();

  const growthMin = new Array<number>(24).fill(0);
  const growthWeighted = new Array<number>(24).fill(0);
  const playMin = new Array<number>(24).fill(0);
  const playWeighted = new Array<number>(24).fill(0);
  const lowPlayMin = new Array<number>(24).fill(0);

  for (const r of records) {
    if (r.record_kind === "neutral") continue;
    const endMs = Date.parse(r.created_at);
    if (!Number.isFinite(endMs) || endMs < rangeStartMs) continue;
    const durMs = r.duration_seconds && r.duration_seconds > 0
      ? r.duration_seconds * 1000
      : (Number(r.decimal_hours) || 0) * HOUR_MS;
    const score = Number(r.focus_score) || 0;
    distributeSpanAcrossShanghaiHours(endMs, durMs, (h, mins) => {
      growthMin[h] += mins;
      growthWeighted[h] += mins * score;
    });
  }

  for (const sp of spends) {
    const endMs = Date.parse(sp.created_at);
    if (!Number.isFinite(endMs) || endMs < rangeStartMs) continue;
    const durMs = sp.duration_seconds && sp.duration_seconds > 0
      ? sp.duration_seconds * 1000
      : (Number(sp.actual_minutes ?? sp.minutes) || 0) * 60000;
    const score = sp.enjoyment_score != null && Number.isFinite(Number(sp.enjoyment_score))
      ? Number(sp.enjoyment_score)
      : 5;
    distributeSpanAcrossShanghaiHours(endMs, durMs, (h, mins) => {
      playMin[h] += mins;
      playWeighted[h] += mins * score;
      if (score <= 4.5) lowPlayMin[h] += mins;
    });
  }

  const buckets: CircadianHourBucket[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: `${String(hour).padStart(2, "0")}:00`,
    growthMinutes: Number(growthMin[hour].toFixed(1)),
    avgGrowthScore: growthMin[hour] >= 5 ? Number((growthWeighted[hour] / growthMin[hour]).toFixed(1)) : null,
    playMinutes: Number(playMin[hour].toFixed(1)),
    avgPlayScore: playMin[hour] >= 5 ? Number((playWeighted[hour] / playMin[hour]).toFixed(1)) : null,
    lowPlayMinutes: Number(lowPlayMin[hour].toFixed(1)),
  }));

  // Find best 2-hour contiguous growth window (min 30m growth)
  let peakGrowthWindow: CircadianWindowSummary | null = null;
  let bestGrowthScore = -1;
  for (let h = 0; h < 24; h++) {
    const h2 = (h + 1) % 24;
    const mins = growthMin[h] + growthMin[h2];
    if (mins < 30) continue;
    const avg = (growthWeighted[h] + growthWeighted[h2]) / mins;
    if (avg > bestGrowthScore || (avg === bestGrowthScore && mins > (peakGrowthWindow?.minutes ?? 0))) {
      bestGrowthScore = avg;
      peakGrowthWindow = {
        startHour: h,
        endHour: (h + 2) % 24,
        label: formatHourRange(h, h + 2),
        avgScore: Number(avg.toFixed(1)),
        minutes: Number(mins.toFixed(0)),
      };
    }
  }

  // Find worst 2-hour low-quality play window (most minutes of <=4.5 score play, min 20m)
  let dangerPlayWindow: CircadianWindowSummary | null = null;
  let maxLowMins = 0;
  for (let h = 0; h < 24; h++) {
    const h2 = (h + 1) % 24;
    const lowMins = lowPlayMin[h] + lowPlayMin[h2];
    if (lowMins < 20) continue;
    const totalP = playMin[h] + playMin[h2];
    const avg = totalP > 0 ? (playWeighted[h] + playWeighted[h2]) / totalP : 0;
    if (lowMins > maxLowMins) {
      maxLowMins = lowMins;
      dangerPlayWindow = {
        startHour: h,
        endHour: (h + 2) % 24,
        label: formatHourRange(h, h + 2),
        avgScore: Number(avg.toFixed(1)),
        minutes: Number(lowMins.toFixed(0)),
      };
    }
  }

  return {
    days: safeDays,
    buckets,
    peakGrowthWindow,
    dangerPlayWindow,
    totalGrowthMinutes: Number(growthMin.reduce((a, b) => a + b, 0).toFixed(1)),
    totalPlayMinutes: Number(playMin.reduce((a, b) => a + b, 0).toFixed(1)),
  };
}

export type AiCoachCard = {
  id: "golden" | "trap" | "bounty" | "action";
  title: string;
  tone: "aqua" | "coral" | "amber" | "emerald";
  headline: string;
  detail: string;
};

export type AiCoachBrief = {
  days: number;
  cards: AiCoachCard[];
  promptMarkdown: string;
};

export function buildAiCoachBrief(params: {
  records: ActivityRecord[];
  spends: EntertainmentSpend[];
  checklistItems: ChecklistItem[];
  categories: UserCategory[];
  gameLedgerEvents: GameLedgerEvent[];
  heatmap: CircadianHeatmapSummary;
  days?: number;
  now?: Date;
}): AiCoachBrief {
  const {
    records,
    spends,
    checklistItems,
    categories,
    gameLedgerEvents,
    heatmap,
    days = 14,
    now = new Date(),
  } = params;

  const rangeStartMs = addBusinessDays(startOfBusinessDay(now), -(days - 1)).getTime();
  const recentGrowth = records.filter(r => r.record_kind !== "neutral" && Date.parse(r.created_at) >= rangeStartMs);
  const recentSpends = spends.filter(sp => Date.parse(sp.created_at) >= rangeStartMs);

  // Growth summary
  const growthByCat = new Map<string, { hours: number; weighted: number; cnt: number }>();
  let totalGrowthHours = 0;
  let totalGrowthWeighted = 0;
  for (const r of recentGrowth) {
    const h = Number(r.decimal_hours) || 0;
    const s = Number(r.focus_score) || 0;
    totalGrowthHours += h;
    totalGrowthWeighted += h * s;
    const prev = growthByCat.get(r.category) || { hours: 0, weighted: 0, cnt: 0 };
    prev.hours += h;
    prev.weighted += h * s;
    prev.cnt += 1;
    growthByCat.set(r.category, prev);
  }
  const avgGrowthScore = totalGrowthHours > 0 ? Number((totalGrowthWeighted / totalGrowthHours).toFixed(1)) : 0;
  const topGrowthEntry = [...growthByCat.entries()].sort((a, b) => b[1].hours - a[1].hours)[0];

  // Play summary & low-quality trap
  const playByCat = new Map<string, { hours: number; weighted: number; cnt: number }>();
  let lowPlayHours = 0;
  for (const sp of recentSpends) {
    const h = (Number(sp.actual_minutes ?? sp.minutes) || 0) / 60;
    const s = sp.enjoyment_score != null ? Number(sp.enjoyment_score) : 5;
    if (s <= 4.5) lowPlayHours += h;
    const name = sp.category || "未分类";
    const prev = playByCat.get(name) || { hours: 0, weighted: 0, cnt: 0 };
    prev.hours += h;
    prev.weighted += h * s;
    prev.cnt += 1;
    playByCat.set(name, prev);
  }
  const worstPlayEntry = [...playByCat.entries()]
    .filter(([, v]) => v.hours >= 0.5 && v.weighted / v.hours <= 5.0)
    .sort((a, b) => b[1].hours - a[1].hours)[0];

  // Trigger antecedent detection: what happened within 45 min before low-score play?
  type TimelineEvent = { kind: "growth" | "play"; category: string; startMs: number; endMs: number; score: number };
  const allEvents: TimelineEvent[] = [
    ...recentGrowth.map(r => {
      const endMs = Date.parse(r.created_at);
      const durMs = (Number(r.decimal_hours) || 0) * HOUR_MS;
      return { kind: "growth" as const, category: r.category, startMs: endMs - durMs, endMs, score: Number(r.focus_score) || 0 };
    }),
    ...recentSpends.map(sp => {
      const endMs = Date.parse(sp.created_at);
      const durMs = (Number(sp.actual_minutes ?? sp.minutes) || 0) * 60000;
      return { kind: "play" as const, category: sp.category || "未分类", startMs: endMs - durMs, endMs, score: sp.enjoyment_score != null ? Number(sp.enjoyment_score) : 5 };
    }),
  ].sort((a, b) => a.startMs - b.startMs);

  const antecedentCounts = new Map<string, number>();
  for (let i = 1; i < allEvents.length; i++) {
    const curr = allEvents[i];
    if (curr.kind !== "play" || curr.score > 4.5) continue;
    const prev = allEvents[i - 1];
    const gapMin = (curr.startMs - prev.endMs) / 60000;
    if (gapMin >= -5 && gapMin <= 45) {
      const key = `${prev.kind === "growth" ? "成长" : "娱乐"}「${prev.category}」`;
      antecedentCounts.set(key, (antecedentCounts.get(key) || 0) + 1);
    }
  }
  const topAntecedent = [...antecedentCounts.entries()].sort((a, b) => b[1] - a[1])[0];

  // Checklist & neglected growth categories
  const openFocus = checklistItems.filter(i => i.category === "focus" && !i.completed_at && !i.deleted_at);
  const openRewardTotal = openFocus.reduce((sum, i) => sum + calculateChecklistEffectiveReward(i.reward_minutes, i.deadline_at, now).effectiveReward, 0);
  const urgentTasks = openFocus
    .map(item => ({ item, eff: calculateChecklistEffectiveReward(item.reward_minutes, item.deadline_at, now) }))
    .filter(x => x.eff.status === "overdue" || x.eff.status === "due_today");
  const openJoy = checklistItems.filter(i => i.category === "joy" && !i.completed_at && !i.deleted_at);

  const growthCats = categories.filter(c => c.kind !== "neutral" && c.kind !== "entertainment");
  const neglectedCats = growthCats.filter(c => (growthByCat.get(c.name)?.hours ?? 0) < 0.5).map(c => c.name);

  // Daily net trend
  const dailyNet = buildDailyNetHistory({ records, spends, gameLedgerEvents, days: Math.min(days, 14), now });
  const gainDays = dailyNet.filter(d => d.netMinutes > 0.05).length;
  const lossDays = dailyNet.filter(d => d.netMinutes < -0.05).length;
  const totalBaseNet = Number(dailyNet.reduce((s, d) => s + d.netMinutes, 0).toFixed(1));

  // Build 4 concise coach cards
  const goldenCard: AiCoachCard = {
    id: "golden",
    title: "黄金高能窗口",
    tone: "aqua",
    headline: heatmap.peakGrowthWindow
      ? `${heatmap.peakGrowthWindow.label} · 均分 ${heatmap.peakGrowthWindow.avgScore} /10`
      : `近 ${days} 日成长均分 ${avgGrowthScore} /10`,
    detail: topGrowthEntry
      ? `主力「${topGrowthEntry[0]}」累计 ${topGrowthEntry[1].hours.toFixed(1)}h（均 ${(topGrowthEntry[1].weighted / topGrowthEntry[1].hours).toFixed(1)} 分）${avgGrowthScore < 6 ? `，距 6.0 密度提档仅差 ${(6 - avgGrowthScore).toFixed(1)} 分。` : avgGrowthScore < 7 ? `，距 7.0 满贯追加仅差 ${(7 - avgGrowthScore).toFixed(1)} 分。` : "，已稳居高能区间！"}`
      : "继续记录成长计时，系统将自动定位你效率最高的生物钟黄金窗。",
  };

  const trapCard: AiCoachCard = {
    id: "trap",
    title: "低分娱乐诱因",
    tone: "coral",
    headline: worstPlayEntry
      ? `「${worstPlayEntry[0]}」${worstPlayEntry[1].hours.toFixed(1)}h · 均 ${(worstPlayEntry[1].weighted / worstPlayEntry[1].hours).toFixed(1)} 分`
      : lowPlayHours > 0
        ? `低分娱乐合计 ${lowPlayHours.toFixed(1)}h`
        : "低分娱乐控制极佳",
    detail: heatmap.dangerPlayWindow
      ? `高发警戒时段 ${heatmap.dangerPlayWindow.label}${topAntecedent ? `；常紧跟在 ${topAntecedent[0]} 之后（${topAntecedent[1]} 次）。` : "，建议到点切去高分快乐清单。"}`
      : topAntecedent
        ? `低分娱乐常紧跟在 ${topAntecedent[0]} 之后发生（${topAntecedent[1]} 次），切换间歇建议先站起休息 3 分钟。`
        : `近 ${days} 日未出现明显低分娱乐黑洞，继续保持高质量放松。`,
  };

  const bountyCard: AiCoachCard = {
    id: "bounty",
    title: "悬赏与均衡扫描",
    tone: "amber",
    headline: urgentTasks.length > 0
      ? `${urgentTasks.length} 项限时任务已临期/超期`
      : openFocus.length > 0
        ? `${openFocus.length} 项待办悬赏池 +${Math.round(openRewardTotal)}m`
        : "专注待办已清空",
    detail: urgentTasks.length > 0
      ? `优先攻克「${urgentTasks[0].item.title}」（当前有效赏金 +${urgentTasks[0].eff.effectiveReward}m，超期将每日 8 折衰减）。`
      : neglectedCats.length > 0
        ? `近 ${days} 日偏科提醒：「${neglectedCats.slice(0, 2).join("」「")}」几乎断档${openJoy.length === 0 ? "；快乐清单为空，可顺手记 3 件 8 分爽事。" : "。"}`
        : openJoy.length === 0
          ? "快乐清单目前为空，写下 3 件真正能带来 8 分快乐的活动，放松时一键点选。"
          : "任务节奏与分类覆盖都比较均衡，稳扎稳打推进即可。",
  };

  const actionHeadline = worstPlayEntry && worstPlayEntry[1].hours >= 4
    ? `把「${worstPlayEntry[0]}」每日砍半，换成快乐清单活动`
    : urgentTasks.length > 0
      ? `今天先拿下「${urgentTasks[0].item.title}」止损赏金`
      : avgGrowthScore > 0 && avgGrowthScore < 6
        ? `在 ${heatmap.peakGrowthWindow?.label || "黄金时段"} 打一场 7+ 分深度专注`
        : `守住每日净挣绿区，吃满次日 0.5 倍赠时`;

  const actionCard: AiCoachCard = {
    id: "action",
    title: "下周最高杠杆行动",
    tone: "emerald",
    headline: actionHeadline,
    detail: `近 ${Math.min(days, 14)} 日净挣 ${gainDays} 天 / 净耗 ${lossDays} 天（累计 ${totalBaseNet >= 0 ? "+" : ""}${(totalBaseNet / 60).toFixed(1)}h）。先动这 1 个最小杠杆，复利滚雪球最快。`,
  };

  // Assemble rich structured prompt for external AI deep coaching
  const recentNotes = [
    ...recentGrowth
      .filter(r => r.note && r.note.trim().length > 0)
      .map(r => `- [${formatBusinessDate(r.created_at, "month-day")}] 成长「${r.category}」${Math.round((Number(r.decimal_hours) || 0) * 60)}m (${r.focus_score}分)：${r.note}`),
    ...recentSpends
      .filter(sp => sp.note && sp.note.trim().length > 0)
      .map(sp => `- [${formatBusinessDate(sp.created_at, "month-day")}] 娱乐「${sp.category || "未分类"}」${Math.round(Number(sp.actual_minutes ?? sp.minutes) || 0)}m (${sp.enjoyment_score ?? 5}分)：${sp.note}`),
  ].slice(0, 15);

  const growthLines = [...growthByCat.entries()]
    .sort((a, b) => b[1].hours - a[1].hours)
    .map(([name, v]) => `- ${name}：${v.hours.toFixed(1)}h（${v.cnt}场，均分 ${(v.weighted / v.hours).toFixed(1)}/10）`);

  const playLines = [...playByCat.entries()]
    .sort((a, b) => b[1].hours - a[1].hours)
    .map(([name, v]) => `- ${name}：${v.hours.toFixed(1)}h（${v.cnt}场，均分 ${(v.weighted / v.hours).toFixed(1)}/10）`);

  const taskLines = openFocus.slice(0, 10).map(item => {
    const eff = calculateChecklistEffectiveReward(item.reward_minutes, item.deadline_at, now);
    const dl = eff.deadlineDateKey ? `，截止 ${eff.deadlineDateKey}${eff.overdueDays > 0 ? `（已超期 ${eff.overdueDays} 天）` : ""}` : "";
    return `- ${item.title}（有效赏金 +${eff.effectiveReward}m${dl}）`;
  });

  const promptMarkdown = [
    `你现在是我的「人生游戏系统」私人战略军师。请基于我最近 ${days} 天（截至 ${formatBusinessDate(now, "date-key")}）的真实行为数据，直接给出犀利、具体、可立即执行的复盘与下周改进策略（不要说空话）：`,
    "",
    `## 1. 整体收支与净挣趋势（近 ${Math.min(days, 14)} 日）`,
    `- 净挣天数：${gainDays} 天 / 净耗天数：${lossDays} 天 / 区间基础净收支：${totalBaseNet >= 0 ? "+" : ""}${totalBaseNet} 分钟（${totalBaseNet >= 0 ? "+" : ""}${(totalBaseNet / 60).toFixed(1)}h）`,
    `- 成长总计：${totalGrowthHours.toFixed(1)}h（均分 ${avgGrowthScore}/10）；低分娱乐（≤4.5分）：${lowPlayHours.toFixed(1)}h`,
    "",
    "## 2. 24 小时生物钟规律",
    `- 黄金高能成长窗：${heatmap.peakGrowthWindow ? `${heatmap.peakGrowthWindow.label}（均分 ${heatmap.peakGrowthWindow.avgScore}/10，${heatmap.peakGrowthWindow.minutes}m）` : "样本不足"}`,
    `- 低分娱乐警戒时段：${heatmap.dangerPlayWindow ? `${heatmap.dangerPlayWindow.label}（低分娱乐 ${heatmap.dangerPlayWindow.minutes}m，均分 ${heatmap.dangerPlayWindow.avgScore}/10）` : "暂无明显黑洞"}`,
    topAntecedent ? `- 低分娱乐最高频前序诱因：${topAntecedent[0]}（紧随发生 ${topAntecedent[1]} 次）` : "- 低分娱乐前序诱因：暂无显著集中触发源",
    "",
    "## 3. 成长分布",
    ...(growthLines.length > 0 ? growthLines : ["- 暂无记录"]),
    "",
    "## 4. 娱乐分布",
    ...(playLines.length > 0 ? playLines : ["- 暂无记录"]),
    "",
    "## 5. 待办悬赏清单",
    ...(taskLines.length > 0 ? taskLines : ["- 当前无待办专注事项"]),
    ...(recentNotes.length > 0 ? ["", "## 6. 近期一句话复盘笔记", ...recentNotes] : []),
    "",
    "请输出：",
    "1) 我本周做得最好的 2 个高杠杆行为；",
    "2) 最隐蔽的 2 个时间黑洞与真实心理诱因；",
    "3) 下周只需执行的 3 条具体微调动作（精确到具体时段、任务和替代娱乐方案）。",
  ].join("\n");

  return {
    days,
    cards: [goldenCard, trapCard, bountyCard, actionCard],
    promptMarkdown,
  };
}

export type MonthlyBackupReminderState = {
  shouldRemind: boolean;
  badgeActive: boolean;
  currentMonthKey: string;
  lastBackupMonthKey: string | null;
  daysSinceLastBackup: number | null;
  message: string;
};

export function evaluateMonthlyBackupReminder(params: {
  lastBackupAt: string | null;
  dismissedMonthKey: string | null;
  hasAnyRecords: boolean;
  now?: Date;
}): MonthlyBackupReminderState {
  const { lastBackupAt, dismissedMonthKey, hasAnyRecords, now = new Date() } = params;
  const parts = businessDateParts(now);
  const currentMonthKey = `${parts.year}-${String(parts.month).padStart(2, "0")}`;

  if (!hasAnyRecords) {
    return {
      shouldRemind: false,
      badgeActive: false,
      currentMonthKey,
      lastBackupMonthKey: null,
      daysSinceLastBackup: null,
      message: "暂无需要备份的记录",
    };
  }

  const lastTs = lastBackupAt ? Date.parse(lastBackupAt) : Number.NaN;
  const hasValidBackup = Number.isFinite(lastTs);
  const lastBackupMonthKey = hasValidBackup
    ? (() => {
        const lp = businessDateParts(lastTs);
        return `${lp.year}-${String(lp.month).padStart(2, "0")}`;
      })()
    : null;
  const daysSinceLastBackup = hasValidBackup
    ? Math.max(0, Math.floor((now.getTime() - lastTs) / (24 * HOUR_MS)))
    : null;

  const needsBackupThisMonth = !hasValidBackup || lastBackupMonthKey !== currentMonthKey || (daysSinceLastBackup ?? 0) >= 30;
  const dismissedThisMonth = dismissedMonthKey === currentMonthKey;

  const message = !hasValidBackup
    ? "尚未导出过本地 JSON 备份，建议每月备份一次防云端意外丢失。"
    : needsBackupThisMonth
      ? `距离上次备份已过去 ${daysSinceLastBackup} 天（${lastBackupMonthKey}），建议下载本月离线备份。`
      : `本月已于 ${formatBusinessDate(lastTs, "month-day")} 完成备份，数据安心。`;

  return {
    shouldRemind: needsBackupThisMonth && !dismissedThisMonth,
    badgeActive: needsBackupThisMonth,
    currentMonthKey,
    lastBackupMonthKey,
    daysSinceLastBackup,
    message,
  };
}
