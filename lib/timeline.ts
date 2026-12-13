export type TimelineSpanKind = "activity" | "spend" | "neutral";

export type TimelineSpan = {
  id: string;
  kind: TimelineSpanKind;
  label: string;
  color: string;
  rating?: number | null;
  startMs: number;
  endMs: number;
  isLive?: boolean;
};

export type TimelineCellSlice = {
  id: string;
  label: string;
  color: string;
  startPercent: number;
  endPercent: number;
};

export type TimelineDisplayMetadata = {
  isGroupStart: boolean;
  previousEndMs: number | null;
  groupStartMs: number;
  groupEndMs: number;
};

export type TimelineGap = {
  id: string;
  startMs: number;
  endMs: number;
};

export function createTimelineSpan(
  input: Omit<TimelineSpan, "startMs" | "endMs"> & { endedAt: string | number | Date; durationSeconds: number },
) {
  const endMs = new Date(input.endedAt).getTime();
  const durationSeconds = Number(input.durationSeconds);
  if (!Number.isFinite(endMs) || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;

  return {
    id: input.id,
    kind: input.kind,
    label: input.label,
    color: input.color,
    rating: input.rating,
    startMs: endMs - durationSeconds * 1000,
    endMs,
    isLive: input.isLive,
  } satisfies TimelineSpan;
}

export function clipTimelineSpans(spans: TimelineSpan[], rangeStartMs: number, rangeEndMs: number) {
  return spans
    .filter(span => span.endMs > rangeStartMs && span.startMs < rangeEndMs)
    .map(span => ({
      ...span,
      startMs: Math.max(span.startMs, rangeStartMs),
      endMs: Math.min(span.endMs, rangeEndMs),
    }))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

export function buildTimelineGaps(spans: TimelineSpan[], rangeStartMs: number, rangeEndMs: number) {
  if (rangeEndMs <= rangeStartMs) return [] as TimelineGap[];
  const occupied = clipTimelineSpans(spans, rangeStartMs, rangeEndMs);
  const merged: Array<{ startMs: number; endMs: number }> = [];

  occupied.forEach(span => {
    const previous = merged.at(-1);
    if (previous && span.startMs <= previous.endMs) previous.endMs = Math.max(previous.endMs, span.endMs);
    else merged.push({ startMs: span.startMs, endMs: span.endMs });
  });

  const gaps: TimelineGap[] = [];
  let cursor = rangeStartMs;
  merged.forEach(span => {
    if (span.startMs > cursor) gaps.push({ id: `gap-${cursor}-${span.startMs}`, startMs: cursor, endMs: span.startMs });
    cursor = Math.max(cursor, span.endMs);
  });
  if (cursor < rangeEndMs) gaps.push({ id: `gap-${cursor}-${rangeEndMs}`, startMs: cursor, endMs: rangeEndMs });
  return gaps;
}

export function buildTimelineDisplayMetadata(spans: TimelineSpan[], maximumGapMs = 5 * 60 * 1000) {
  const ordered = [...spans].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const groups: TimelineSpan[][] = [];

  ordered.forEach(span => {
    const group = groups.at(-1);
    const previous = group?.at(-1);
    const gapMs = previous ? span.startMs - previous.endMs : Number.POSITIVE_INFINITY;
    const continuesPrevious = Boolean(
      previous
      && previous.kind === span.kind
      && previous.label === span.label
      && gapMs >= 0
      && gapMs <= maximumGapMs,
    );

    if (continuesPrevious && group) group.push(span);
    else groups.push([span]);
  });

  const metadata = new Map<string, TimelineDisplayMetadata>();
  groups.forEach(group => {
    const groupStartMs = group[0].startMs;
    const groupEndMs = group.at(-1)?.endMs ?? groupStartMs;
    group.forEach((span, index) => {
      metadata.set(span.id, {
        isGroupStart: index === 0,
        previousEndMs: index === 0 ? null : group[index - 1].endMs,
        groupStartMs,
        groupEndMs,
      });
    });
  });

  return metadata;
}

export function timelineLabelHourStart(
  groupStartMs: number,
  groupEndMs: number,
  dayStartMs: number,
  minimumFirstRowMs = 6 * 60 * 1000,
) {
  const hourMs = 60 * 60 * 1000;
  const startHourMs = dayStartMs + Math.floor((groupStartMs - dayStartMs) / hourMs) * hourMs;
  const firstRowEndMs = Math.min(groupEndMs, startHourMs + hourMs);
  const crossesIntoNextHour = groupEndMs > startHourMs + hourMs;
  return crossesIntoNextHour && firstRowEndMs - groupStartMs < minimumFirstRowMs
    ? startHourMs + hourMs
    : startHourMs;
}

export function timelineLabelMinimumDurationMs(label: string) {
  const labelLength = Array.from(label.trim()).length;
  return Math.min(18, Math.max(6, labelLength * 3)) * 60 * 1000;
}

export function buildTimelineCellSlices(spans: TimelineSpan[], cellStartMs: number, cellEndMs: number) {
  const duration = cellEndMs - cellStartMs;
  if (duration <= 0) return [] as TimelineCellSlice[];

  const overlapping = spans.filter(span => span.endMs > cellStartMs && span.startMs < cellEndMs);
  if (overlapping.length === 0) return [] as TimelineCellSlice[];

  const points = new Set<number>([cellStartMs, cellEndMs]);
  overlapping.forEach(span => {
    points.add(Math.max(cellStartMs, span.startMs));
    points.add(Math.min(cellEndMs, span.endMs));
  });
  const boundaries = Array.from(points).sort((a, b) => a - b);
  const slices: TimelineCellSlice[] = [];

  for (let index = 0; index < boundaries.length - 1; index += 1) {
    const segmentStart = boundaries[index];
    const segmentEnd = boundaries[index + 1];
    if (segmentEnd <= segmentStart) continue;
    const midpoint = segmentStart + (segmentEnd - segmentStart) / 2;
    const span = overlapping
      .filter(candidate => candidate.startMs <= midpoint && candidate.endMs > midpoint)
      .sort((a, b) => Number(a.isLive) - Number(b.isLive) || a.startMs - b.startMs)
      .at(-1);
    if (!span) continue;

    const startPercent = ((segmentStart - cellStartMs) / duration) * 100;
    const endPercent = ((segmentEnd - cellStartMs) / duration) * 100;
    const previous = slices.at(-1);
    if (previous?.id === span.id && Math.abs(previous.endPercent - startPercent) < 0.01) {
      previous.endPercent = endPercent;
    } else {
      slices.push({ id: span.id, label: span.label, color: span.color, startPercent, endPercent });
    }
  }

  return slices;
}
