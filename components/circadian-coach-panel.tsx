"use client";

import { Bot, Check, Clock3, Copy, Flame, Sparkles, Target, Zap } from "lucide-react";
import { useState } from "react";
import type { AiCoachBrief, CircadianHeatmapSummary, CircadianHourBucket } from "@/lib/insights";

type HeatmapMode = "growth" | "play" | "dual";

function growthCellStyle(bucket: CircadianHourBucket): { bg: string; border: string; text: string } {
  if (bucket.avgGrowthScore === null || bucket.growthMinutes < 5) {
    return { bg: "bg-canvas/45", border: "border-line/50", text: "text-slate-600" };
  }
  if (bucket.avgGrowthScore >= 7.5) {
    return { bg: "bg-aqua/35", border: "border-amber-400/60", text: "text-amber-200" };
  }
  if (bucket.avgGrowthScore >= 6.0) {
    return { bg: "bg-aqua/25", border: "border-aqua/55", text: "text-aqua" };
  }
  if (bucket.avgGrowthScore >= 4.5) {
    return { bg: "bg-aqua/14", border: "border-aqua/30", text: "text-slate-200" };
  }
  return { bg: "bg-sky-400/10", border: "border-line/80", text: "text-slate-400" };
}

function playCellStyle(bucket: CircadianHourBucket): { bg: string; border: string; text: string } {
  if (bucket.avgPlayScore === null || bucket.playMinutes < 5) {
    return { bg: "bg-canvas/45", border: "border-line/50", text: "text-slate-600" };
  }
  if (bucket.avgPlayScore >= 6.5) {
    return { bg: "bg-emerald-400/22", border: "border-emerald-400/45", text: "text-emerald-300" };
  }
  if (bucket.avgPlayScore <= 4.5) {
    return { bg: "bg-coral/28", border: "border-coral/55", text: "text-coral" };
  }
  return { bg: "bg-amber-400/14", border: "border-amber-400/30", text: "text-amber-200" };
}

export function CircadianCoachPanel({
  heatmap,
  coach,
  onToast,
}: {
  heatmap: CircadianHeatmapSummary;
  coach: AiCoachBrief;
  onToast?: (msg: string) => void;
}) {
  const [mode, setMode] = useState<HeatmapMode>("growth");
  const [selectedHour, setSelectedHour] = useState<number | null>(() => {
    if (heatmap.peakGrowthWindow) return heatmap.peakGrowthWindow.startHour;
    const firstActive = heatmap.buckets.find(b => b.growthMinutes > 0 || b.playMinutes > 0);
    return firstActive ? firstActive.hour : 10;
  });
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const activeBucket = selectedHour !== null ? heatmap.buckets[selectedHour] : null;

  async function handleCopyPrompt() {
    try {
      await navigator.clipboard.writeText(coach.promptMarkdown);
      setCopiedPrompt(true);
      onToast?.("已复制 AI 私人军师周报 Prompt，可直接发给任意 AI 深度复盘");
      setTimeout(() => setCopiedPrompt(false), 2200);
    } catch {
      onToast?.("复制失败，请检查浏览器剪贴板权限");
    }
  }

  const toneClasses = {
    aqua: { border: "border-aqua/30", bg: "bg-aqua/[0.06]", title: "text-aqua", icon: Sparkles },
    coral: { border: "border-coral/30", bg: "bg-coral/[0.06]", title: "text-coral", icon: Flame },
    amber: { border: "border-amber-400/30", bg: "bg-amber-400/[0.06]", title: "text-amber-300", icon: Target },
    emerald: { border: "border-emerald-400/30", bg: "bg-emerald-400/[0.06]", title: "text-emerald-300", icon: Zap },
  };

  return (
    <div className="space-y-4">
      {/* 1. AI Personal Strategist / Coach */}
      <section className="rounded-xl border border-aqua/25 bg-elevated/45 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-aqua/30 bg-aqua/15 text-aqua">
              <Bot size={17} />
            </span>
            <div>
              <h3 className="text-sm font-semibold text-slate-100">AI 私人军师 · 近 {coach.days} 日诊断</h3>
              <p className="text-[11px] text-slate-500">基于你的真实作息、评分、前序诱因与待办悬赏实时生成</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyPrompt()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-aqua/35 bg-aqua/15 px-3 text-xs font-semibold text-aqua transition hover:bg-aqua hover:text-ink"
          >
            {copiedPrompt ? <><Check size={14} />已复制深度复盘 Prompt</> : <><Copy size={14} />一键复制 AI 深度周报</>}
          </button>
        </div>

        <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {coach.cards.map(card => {
            const style = toneClasses[card.tone];
            const Icon = style.icon;
            return (
              <div key={card.id} className={`rounded-xl border p-3 ${style.border} ${style.bg}`}>
                <p className={`flex items-center gap-1.5 text-[11px] font-semibold ${style.title}`}>
                  <Icon size={13} />{card.title}
                </p>
                <p className="mt-1 text-sm font-bold text-slate-100">{card.headline}</p>
                <p className="mt-1 text-xs leading-5 text-slate-400">{card.detail}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. 24-Hour Circadian Heatmap */}
      <section className="rounded-xl border border-line bg-elevated/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
              <Clock3 size={16} className="text-aqua" />24 小时生物钟效率热力图
              <span className="text-xs font-normal text-slate-500">· 近 {heatmap.days} 日</span>
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {heatmap.peakGrowthWindow && (
                <span>
                  黄金窗 <strong className="text-aqua">{heatmap.peakGrowthWindow.label}</strong>（均 {heatmap.peakGrowthWindow.avgScore}/10）
                </span>
              )}
              {heatmap.peakGrowthWindow && heatmap.dangerPlayWindow && " · "}
              {heatmap.dangerPlayWindow && (
                <span>
                  低分娱乐高发 <strong className="text-coral">{heatmap.dangerPlayWindow.label}</strong>（{heatmap.dangerPlayWindow.minutes}m）
                </span>
              )}
              {!heatmap.peakGrowthWindow && !heatmap.dangerPlayWindow && "点击任意小时查看该时段成长与娱乐分布"}
            </p>
          </div>

          <div role="tablist" aria-label="热力图维度" className="grid grid-cols-3 rounded-lg bg-canvas/70 p-0.5 text-xs font-semibold">
            {([
              { key: "growth" as const, label: "成长效率" },
              { key: "play" as const, label: "娱乐体验" },
              { key: "dual" as const, label: "双轨对比" },
            ]).map(tab => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={mode === tab.key}
                onClick={() => setMode(tab.key)}
                className={`h-7 rounded-md px-2.5 transition ${mode === tab.key ? "bg-panel text-aqua shadow-sm" : "text-slate-500 hover:text-slate-200"}`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 grid grid-cols-6 gap-1.5 sm:grid-cols-12">
          {heatmap.buckets.map(bucket => {
            const isSelected = selectedHour === bucket.hour;
            const totalMin = bucket.growthMinutes + bucket.playMinutes;
            const gPct = totalMin > 0 ? Math.round((bucket.growthMinutes / totalMin) * 100) : 0;
            const style = mode === "growth" ? growthCellStyle(bucket) : playCellStyle(bucket);
            return (
              <button
                key={bucket.hour}
                type="button"
                onClick={() => setSelectedHour(bucket.hour)}
                onMouseEnter={() => setSelectedHour(bucket.hour)}
                className={`flex flex-col items-center justify-between rounded-lg border px-1 py-2 text-center transition ${
                  mode === "dual"
                    ? "border-line/70 bg-canvas/50"
                    : `${style.bg} ${style.border}`
                } ${isSelected ? "ring-2 ring-aqua/80" : "hover:border-slate-500"}`}
              >
                <span className="font-mono text-[10px] text-slate-400">
                  {String(bucket.hour).padStart(2, "0")}h
                </span>
                {mode === "dual" ? (
                  <div className="mt-1.5 flex h-4 w-full flex-col justify-end gap-0.5 px-0.5">
                    {totalMin > 0 ? (
                      <div className="flex h-2 w-full overflow-hidden rounded-full bg-elevated">
                        <div className="h-full bg-aqua" style={{ width: `${gPct}%` }} />
                        <div className="h-full bg-coral" style={{ width: `${100 - gPct}%` }} />
                      </div>
                    ) : (
                      <div className="h-2 w-full rounded-full bg-elevated/50" />
                    )}
                    <span className="text-[9px] tabular-nums text-slate-400">
                      {totalMin > 0 ? `${Math.round(totalMin)}m` : "—"}
                    </span>
                  </div>
                ) : (
                  <span className={`mt-1 text-xs font-bold tabular-nums ${style.text}`}>
                    {mode === "growth"
                      ? bucket.avgGrowthScore !== null ? bucket.avgGrowthScore.toFixed(1) : "—"
                      : bucket.avgPlayScore !== null ? bucket.avgPlayScore.toFixed(1) : "—"}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {activeBucket && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line/70 bg-canvas/45 px-3 py-2 text-xs tabular-nums">
            <span className="font-semibold text-slate-200">
              {String(activeBucket.hour).padStart(2, "0")}:00 – {String((activeBucket.hour + 1) % 24).padStart(2, "0")}:00 时段详情
            </span>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-400">
              <span>
                成长 <strong className="text-aqua">{activeBucket.growthMinutes}m</strong>
                {activeBucket.avgGrowthScore !== null && `（均 ${activeBucket.avgGrowthScore}/10）`}
              </span>
              <span>
                娱乐 <strong className="text-coral">{activeBucket.playMinutes}m</strong>
                {activeBucket.avgPlayScore !== null && `（均 ${activeBucket.avgPlayScore}/10）`}
              </span>
              {activeBucket.lowPlayMinutes > 0 && (
                <span className="text-coral">低分刷屏 {activeBucket.lowPlayMinutes}m</span>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
