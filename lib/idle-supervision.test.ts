import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_IDLE_AUTO_PLAY_SECONDS,
  MAX_IDLE_AUTO_PLAY_SECONDS,
  MAX_IDLE_BACKDATE_MS,
  MIN_IDLE_AUTO_PLAY_SECONDS,
  evaluateIdleSupervision,
  formatCountdownSeconds,
  formatIdleThresholdLabel,
  normalizeIdleThresholdSeconds,
  resolveIdleSince,
} from "./idle-supervision";

test("active timer returns null idleSince and running status", () => {
  const now = 1_700_000_000_000;
  assert.equal(
    resolveIdleSince({
      hasActiveTimer: true,
      storedIdleSince: now - 30_000,
      latestCompletedAtMs: null,
      now,
    }),
    null,
  );

  assert.deepEqual(
    evaluateIdleSupervision({
      enabled: true,
      hasActiveTimer: true,
      idleSince: now - 90_000,
      thresholdSeconds: DEFAULT_IDLE_AUTO_PLAY_SECONDS,
      now,
    }),
    {
      status: "running",
      elapsedSeconds: 0,
      remainingSeconds: 0,
      progressRatio: 0,
      autoStartAtMs: null,
    },
  );
});

test("default 60s countdown counts smoothly and triggers due at exact threshold", () => {
  const idleSince = 1_700_000_000_000;

  assert.deepEqual(
    evaluateIdleSupervision({
      enabled: true,
      hasActiveTimer: false,
      idleSince,
      thresholdSeconds: DEFAULT_IDLE_AUTO_PLAY_SECONDS,
      now: idleSince,
    }),
    {
      status: "counting",
      elapsedSeconds: 0,
      remainingSeconds: 60,
      progressRatio: 0,
      autoStartAtMs: null,
    },
  );

  assert.deepEqual(
    evaluateIdleSupervision({
      enabled: true,
      hasActiveTimer: false,
      idleSince,
      thresholdSeconds: DEFAULT_IDLE_AUTO_PLAY_SECONDS,
      now: idleSince + 18_000,
    }),
    {
      status: "counting",
      elapsedSeconds: 18,
      remainingSeconds: 42,
      progressRatio: 0.3,
      autoStartAtMs: null,
    },
  );

  const almostDue = evaluateIdleSupervision({
    enabled: true,
    hasActiveTimer: false,
    idleSince,
    thresholdSeconds: DEFAULT_IDLE_AUTO_PLAY_SECONDS,
    now: idleSince + 59_100,
  });
  assert.equal(almostDue.status, "counting");
  assert.equal(almostDue.elapsedSeconds, 59);
  assert.equal(almostDue.remainingSeconds, 1);
  assert.equal(almostDue.autoStartAtMs, null);

  assert.deepEqual(
    evaluateIdleSupervision({
      enabled: true,
      hasActiveTimer: false,
      idleSince,
      thresholdSeconds: DEFAULT_IDLE_AUTO_PLAY_SECONDS,
      now: idleSince + 60_000,
    }),
    {
      status: "due",
      elapsedSeconds: 60,
      remainingSeconds: 0,
      progressRatio: 1,
      autoStartAtMs: idleSince + 60_000,
    },
  );
});

test("sleeping or backgrounded tab backdates autoStartAtMs seamlessly to threshold crossing", () => {
  const idleSince = 1_700_000_000_000;
  const tenMinutesLater = idleSince + 10 * 60_000;

  const snapshot = evaluateIdleSupervision({
    enabled: true,
    hasActiveTimer: false,
    idleSince,
    thresholdSeconds: DEFAULT_IDLE_AUTO_PLAY_SECONDS,
    now: tenMinutesLater,
  });

  assert.equal(snapshot.status, "due");
  assert.equal(snapshot.elapsedSeconds, 600);
  assert.equal(snapshot.remainingSeconds, 0);
  assert.equal(snapshot.autoStartAtMs, idleSince + 60_000);
});

test("cross-device completed record invalidates older local storedIdleSince", () => {
  const now = 1_700_000_100_000;
  const storedIdleSince = now - 90_000;
  const latestCompletedAtMs = now - 20_000;

  assert.equal(
    resolveIdleSince({
      hasActiveTimer: false,
      storedIdleSince,
      latestCompletedAtMs,
      now,
    }),
    now,
  );

  // Older completion before storedIdleSince keeps storedIdleSince intact
  assert.equal(
    resolveIdleSince({
      hasActiveTimer: false,
      storedIdleSince,
      latestCompletedAtMs: storedIdleSince - 5_000,
      now,
    }),
    storedIdleSince,
  );
});

test("stale storedIdleSince older than MAX_IDLE_BACKDATE_MS resets to now", () => {
  const now = 1_700_000_000_000;
  assert.equal(
    resolveIdleSince({
      hasActiveTimer: false,
      storedIdleSince: now - MAX_IDLE_BACKDATE_MS - 1,
      latestCompletedAtMs: null,
      now,
    }),
    now,
  );

  // Future or invalid values also reset to now
  assert.equal(
    resolveIdleSince({
      hasActiveTimer: false,
      storedIdleSince: now + 10_000,
      latestCompletedAtMs: null,
      now,
    }),
    now,
  );
  assert.equal(
    resolveIdleSince({
      hasActiveTimer: false,
      storedIdleSince: null,
      latestCompletedAtMs: null,
      now,
    }),
    now,
  );
});

test("disabled supervision never becomes due", () => {
  const idleSince = 1_700_000_000_000;
  assert.deepEqual(
    evaluateIdleSupervision({
      enabled: false,
      hasActiveTimer: false,
      idleSince,
      thresholdSeconds: DEFAULT_IDLE_AUTO_PLAY_SECONDS,
      now: idleSince + 600_000,
    }),
    {
      status: "disabled",
      elapsedSeconds: 0,
      remainingSeconds: 0,
      progressRatio: 0,
      autoStartAtMs: null,
    },
  );
});

test("threshold normalization and formatting helpers handle boundaries", () => {
  assert.equal(normalizeIdleThresholdSeconds(undefined), DEFAULT_IDLE_AUTO_PLAY_SECONDS);
  assert.equal(normalizeIdleThresholdSeconds(NaN), DEFAULT_IDLE_AUTO_PLAY_SECONDS);
  assert.equal(normalizeIdleThresholdSeconds(10), MIN_IDLE_AUTO_PLAY_SECONDS);
  assert.equal(normalizeIdleThresholdSeconds(99999), MAX_IDLE_AUTO_PLAY_SECONDS);
  assert.equal(normalizeIdleThresholdSeconds(89.6), 90);

  assert.equal(formatCountdownSeconds(60), "01:00");
  assert.equal(formatCountdownSeconds(42), "00:42");
  assert.equal(formatCountdownSeconds(5), "00:05");
  assert.equal(formatCountdownSeconds(-2), "00:00");

  assert.equal(formatIdleThresholdLabel(30), "30 秒");
  assert.equal(formatIdleThresholdLabel(60), "1 分钟");
  assert.equal(formatIdleThresholdLabel(90), "1.5 分钟");
});
