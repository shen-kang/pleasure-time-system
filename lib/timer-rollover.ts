import { addBusinessDays, startOfBusinessDay } from "@/lib/timezone";

export function nextTimerRollover(startedAt: string | number | Date) {
  const start = new Date(startedAt).getTime();
  const boundary = startOfBusinessDay(start).getTime() + (23 * 60 + 58) * 60_000;
  return new Date(start < boundary ? boundary : addBusinessDays(boundary, 1).getTime() + (23 * 60 + 58) * 60_000);
}

export function isTimerRolloverDue(startedAt: string, now = Date.now()) {
  return nextTimerRollover(startedAt).getTime() <= now;
}
