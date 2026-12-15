export const DEFAULT_IDLE_AUTO_PLAY_SECONDS = 60;
export const MIN_IDLE_AUTO_PLAY_SECONDS = 30;
export const MAX_IDLE_AUTO_PLAY_SECONDS = 3600;
export const MAX_IDLE_BACKDATE_MS = 6 * 60 * 60 * 1000;

export type IdleSupervisionStatus = "disabled" | "running" | "counting" | "due";

export type IdleSupervisionSnapshot = {
  status: IdleSupervisionStatus;
  elapsedSeconds: number;
  remainingSeconds: number;
  progressRatio: number;
  autoStartAtMs: number | null;
};

/**
 * Clamp user-configured idle supervision threshold to [30, 3600] integer seconds.
 */
export function normalizeIdleThresholdSeconds(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_IDLE_AUTO_PLAY_SECONDS;
  const rounded = Math.round(numeric);
  if (rounded < MIN_IDLE_AUTO_PLAY_SECONDS) return MIN_IDLE_AUTO_PLAY_SECONDS;
  if (rounded > MAX_IDLE_AUTO_PLAY_SECONDS) return MAX_IDLE_AUTO_PLAY_SECONDS;
  return rounded;
}

/**
 * Resolve the effective idle start timestamp while protecting against stale cross-device
 * timestamps or multi-day dormant browser tabs.
 */
export function resolveIdleSince(params: {
  hasActiveTimer: boolean;
  storedIdleSince: number | null;
  latestCompletedAtMs: number | null;
  now: number;
  maxBackdateMs?: number;
}): number | null {
  const {
    hasActiveTimer,
    storedIdleSince,
    latestCompletedAtMs,
    now,
    maxBackdateMs = MAX_IDLE_BACKDATE_MS,
  } = params;

  if (hasActiveTimer) return null;

  if (
    typeof storedIdleSince === "number"
    && Number.isFinite(storedIdleSince)
    && storedIdleSince <= now
  ) {
    if (
      typeof latestCompletedAtMs === "number"
      && Number.isFinite(latestCompletedAtMs)
      && latestCompletedAtMs > storedIdleSince
    ) {
      return now;
    }

    if (now - storedIdleSince > maxBackdateMs) {
      return now;
    }

    return storedIdleSince;
  }

  return now;
}

/**
 * Evaluate the current idle supervision countdown state and auto-start timestamp.
 */
export function evaluateIdleSupervision(params: {
  enabled: boolean;
  hasActiveTimer: boolean;
  idleSince: number | null;
  thresholdSeconds: number;
  now: number;
}): IdleSupervisionSnapshot {
  const { enabled, hasActiveTimer, idleSince, thresholdSeconds, now } = params;
  const safeThreshold = normalizeIdleThresholdSeconds(thresholdSeconds);

  if (hasActiveTimer) {
    return {
      status: "running",
      elapsedSeconds: 0,
      remainingSeconds: 0,
      progressRatio: 0,
      autoStartAtMs: null,
    };
  }

  if (!enabled) {
    return {
      status: "disabled",
      elapsedSeconds: 0,
      remainingSeconds: 0,
      progressRatio: 0,
      autoStartAtMs: null,
    };
  }

  if (idleSince === null || !Number.isFinite(idleSince)) {
    return {
      status: "counting",
      elapsedSeconds: 0,
      remainingSeconds: safeThreshold,
      progressRatio: 0,
      autoStartAtMs: null,
    };
  }

  const elapsedMs = Math.max(0, now - idleSince);
  const thresholdMs = safeThreshold * 1000;

  if (elapsedMs >= thresholdMs) {
    return {
      status: "due",
      elapsedSeconds: Math.floor(elapsedMs / 1000),
      remainingSeconds: 0,
      progressRatio: 1,
      autoStartAtMs: Math.min(now, idleSince + thresholdMs),
    };
  }

  return {
    status: "counting",
    elapsedSeconds: Math.floor(elapsedMs / 1000),
    remainingSeconds: Math.ceil((thresholdMs - elapsedMs) / 1000),
    progressRatio: Math.min(1, elapsedMs / thresholdMs),
    autoStartAtMs: null,
  };
}

/**
 * Format remaining countdown seconds as MM:SS.
 */
export function formatCountdownSeconds(seconds: number): string {
  const safe = Math.max(0, Math.ceil(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Format idle supervision threshold seconds into a human-readable Chinese duration label.
 */
export function formatIdleThresholdLabel(seconds: number): string {
  const safe = normalizeIdleThresholdSeconds(seconds);
  if (safe < 60) return `${safe} 秒`;
  const mins = Number((safe / 60).toFixed(1));
  return `${mins} 分钟`;
}
