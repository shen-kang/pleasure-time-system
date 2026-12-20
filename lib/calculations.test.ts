import assert from "node:assert/strict";
import test from "node:test";
import { calculateActivityRewardRange, calculateActivityRewards, calculateEntertainmentCharge, calculateGoalBonus, calculateGoalBonusRange, calculateGoalRequiredDailyPoints, calculateLuckIndex, calculateNetMinutes, calculateQuotaBalances, calculateQuotaSupportDays, calculateRollingEntertainmentAverageHours, drawRewardRate, getCurrentTimeInterestAnnualRate, GOAL_DEFINITIONS, normalizeRewardRange, resolveGoalEffectiveBonusRate, sumGoalRoundPoints, sumRollingPoints, summarizeGoalRoundPoints } from "./calculations";

function shanghaiDate(value: string) {
  return new Date(`${value}+08:00`);
}

test("one hour at growth score 10 and rate 4 earns 20 points and 80 minutes", () => {
  const result = calculateActivityRewards(3600, 10, 4);
  assert.equal(result.decimalHours, 1);
  assert.equal(result.points, 20);
  assert.equal(result.earnedMinutes, 80);
});

test("half-point growth scores preserve fractional points and rewards", () => {
  const result = calculateActivityRewards(3600, 6.5, 4);
  assert.equal(result.decimalHours, 1);
  assert.equal(result.points, 13);
  assert.equal(result.earnedMinutes, 52);
});

test("two hours at growth score 5 earns 20 points", () => {
  const result = calculateActivityRewards(7200, 5, 4);
  assert.equal(result.points, 20);
  assert.equal(result.earnedMinutes, 80);
});

test("second-level durations remain precise", () => {
  const result = calculateActivityRewards(90, 6, 5);
  assert.equal(result.decimalHours, 0.025);
  assert.ok(Math.abs(result.points - 0.3) < 1e-12);
  assert.ok(Math.abs(result.earnedMinutes - 1.5) < 1e-12);
});

test("random reward rates use 101 evenly distributed slots including both boundaries", () => {
  assert.equal(drawRewardRate(2, 6, 0), 2);
  assert.equal(drawRewardRate(2, 6, 0.01), 2.04);
  assert.equal(drawRewardRate(2, 6, 0.5), 4);
  assert.equal(drawRewardRate(2, 6, 1), 6);

  const rates = Array.from({ length: 101 }, (_, index) => drawRewardRate(2, 6, (index + 0.25) / 101));
  assert.equal(new Set(rates).size, 101);
  rates.forEach((rate, index) => assert.equal(calculateLuckIndex(rate, 2, 6), 50 + index));
});

test("reversed reward boundaries are normalized", () => {
  assert.deepEqual(normalizeRewardRange(6, 2), { minimum: 2, maximum: 6 });
  assert.equal(drawRewardRate(6, 2, 0), 2);
});

test("activity previews expose the full possible reward range", () => {
  const result = calculateActivityRewardRange(3600, 10, 2, 6);
  assert.equal(result.points, 20);
  assert.equal(result.minimumEarnedMinutes, 40);
  assert.equal(result.maximumEarnedMinutes, 120);
  assert.equal(result.expectedEarnedMinutes, 80);
});

test("luck index uses the configured reward range midpoint as one hundred percent", () => {
  assert.equal(calculateLuckIndex(2, 2, 6), 50);
  assert.equal(calculateLuckIndex(4, 2, 6), 100);
  assert.equal(calculateLuckIndex(6, 2, 6), 150);
  assert.equal(calculateLuckIndex(4.5, 3, 6), 100);
});

test("entertainment score adjusts the charged time around a neutral score of five", () => {
  const low = calculateEntertainmentCharge(60, 0, 30);
  const neutral = calculateEntertainmentCharge(60, 5, 30);
  const high = calculateEntertainmentCharge(60, 10, 30);

  assert.equal(low.adjustmentPercent, 30);
  assert.equal(low.chargedMinutes, 78);
  assert.equal(neutral.adjustmentPercent, 0);
  assert.equal(neutral.chargedMinutes, 60);
  assert.equal(high.adjustmentPercent, -30);
  assert.equal(high.chargedMinutes, 42);
});

test("entertainment adjustment percentage is configurable and scores interpolate linearly", () => {
  const result = calculateEntertainmentCharge(100, 7.5, 20);
  assert.equal(result.adjustmentPercent, -10);
  assert.equal(result.chargedMinutes, 90);
});

test("daily net time subtracts the rated balance deduction", () => {
  const charge = calculateEntertainmentCharge(60, 10, 30);
  assert.equal(charge.chargedMinutes, 42);
  assert.equal(calculateNetMinutes(100, 20, charge.chargedMinutes), 78);
});

test("activity and goal rewards share one spendable time balance", () => {
  const balances = calculateQuotaBalances([
    { at: "2026-08-20T08:00:00.000Z", kind: "activity", minutes: 100 },
    { at: "2026-08-20T09:00:00.000Z", kind: "reward", minutes: 60 },
    { at: "2026-08-20T10:00:00.000Z", kind: "spend", minutes: 120 },
  ]);

  assert.deepEqual(balances, { balanceMinutes: 40, totalMinutes: 40, principalMinutes: 40, interestEarnedMinutes: 0 });
});

test("activity earned after spending returns to the same balance", () => {
  const balances = calculateQuotaBalances([
    { at: "2026-08-20T08:00:00.000Z", kind: "reward", minutes: 100 },
    { at: "2026-08-20T09:00:00.000Z", kind: "spend", minutes: 50 },
    { at: "2026-08-20T10:00:00.000Z", kind: "activity", minutes: 50 },
  ]);

  assert.deepEqual(balances, { balanceMinutes: 100, totalMinutes: 100, principalMinutes: 100, interestEarnedMinutes: 0 });
});

test("a historical deficit remains visible in the unified balance", () => {
  const balances = calculateQuotaBalances([
    { at: "2026-08-20T08:00:00.000Z", kind: "activity", minutes: 20 },
    { at: "2026-08-20T09:00:00.000Z", kind: "reward", minutes: 30 },
    { at: "2026-08-20T10:00:00.000Z", kind: "spend", minutes: 70 },
  ]);

  assert.deepEqual(balances, { balanceMinutes: -20, totalMinutes: -20, principalMinutes: -20, interestEarnedMinutes: 0 });
});

test("interest begins at the first configured rate without backdating", () => {
  const startedAt = new Date("2026-01-02T00:00:00.000Z");
  const oneYearLater = new Date(startedAt.getTime() + 365 * 24 * 60 * 60 * 1000);
  const balances = calculateQuotaBalances(
    [{ at: "2026-01-01T00:00:00.000Z", kind: "reward", minutes: 1000 }],
    [{ id: "rate-1", annual_rate_percent: 25, effective_at: startedAt.toISOString() }],
    oneYearLater,
  );

  assert.equal(Number(balances.balanceMinutes.toFixed(6)), 1250);
  assert.equal(Number(balances.interestEarnedMinutes.toFixed(6)), 250);
});

test("a rate change only affects time after its effective date", () => {
  const startedAt = new Date("2026-01-01T00:00:00.000Z");
  const halfYearMs = 365 * 24 * 60 * 60 * 1000 / 2;
  const changedAt = new Date(startedAt.getTime() + halfYearMs);
  const endedAt = new Date(startedAt.getTime() + halfYearMs * 2);
  const balances = calculateQuotaBalances(
    [{ at: startedAt.toISOString(), kind: "activity", minutes: 1000 }],
    [
      { id: "rate-1", annual_rate_percent: 0, effective_at: startedAt.toISOString() },
      { id: "rate-2", annual_rate_percent: 25, effective_at: changedAt.toISOString() },
    ],
    endedAt,
  );

  assert.equal(Number(balances.balanceMinutes.toFixed(6)), Number((1000 * Math.sqrt(1.25)).toFixed(6)));
});

test("negative time never earns interest", () => {
  const startedAt = new Date("2026-01-01T00:00:00.000Z");
  const endedAt = new Date(startedAt.getTime() + 365 * 24 * 60 * 60 * 1000);
  const balances = calculateQuotaBalances(
    [{ at: startedAt.toISOString(), kind: "spend", minutes: 60 }],
    [{ id: "rate-1", annual_rate_percent: 25, effective_at: startedAt.toISOString() }],
    endedAt,
  );

  assert.equal(balances.balanceMinutes, -60);
  assert.equal(balances.interestEarnedMinutes, 0);
});

test("time interest accepts the configured 10000 percent annual maximum", () => {
  const startedAt = new Date("2026-01-01T00:00:00.000Z");
  const oneYearLater = new Date(startedAt.getTime() + 365 * 24 * 60 * 60 * 1000);
  const balances = calculateQuotaBalances(
    [{ at: startedAt.toISOString(), kind: "activity", minutes: 1000 }],
    [{ id: "rate-1", annual_rate_percent: 10000, effective_at: startedAt.toISOString() }],
    oneYearLater,
  );

  assert.equal(Number(balances.balanceMinutes.toFixed(6)), 101000);
  assert.equal(Number(balances.interestEarnedMinutes.toFixed(6)), 100000);
});

test("the displayed annual rate follows the latest effective rate change", () => {
  const now = new Date("2026-09-01T12:00:00.000Z");
  const rates = [
    { id: "rate-1", annual_rate_percent: 36.5, effective_at: "2026-08-01T00:00:00.000Z" },
    { id: "rate-2", annual_rate_percent: 250, effective_at: "2026-09-01T10:00:00.000Z" },
    { id: "future-rate", annual_rate_percent: 500, effective_at: "2026-09-02T00:00:00.000Z" },
  ];

  assert.equal(getCurrentTimeInterestAnnualRate(rates, 36.5, now), 250);
});

test("rolling seven days includes today and the previous six calendar days", () => {
  const now = shanghaiDate("2026-08-19T12:00:00");
  const records = [
    { created_at: shanghaiDate("2026-08-19T08:00:00").toISOString(), points: 60 },
    { created_at: shanghaiDate("2026-08-18T08:00:00").toISOString(), points: 100 },
    { created_at: shanghaiDate("2026-08-13T00:00:00").toISOString(), points: 400 },
    { created_at: shanghaiDate("2026-08-12T23:59:59").toISOString(), points: 999 },
    { created_at: shanghaiDate("2026-08-20T08:00:00").toISOString(), points: 999 },
  ];
  assert.equal(sumRollingPoints(records, 7, now), 560);
});

test("rolling thirty days includes today and the previous twenty-nine calendar days", () => {
  const now = shanghaiDate("2026-08-19T12:00:00");
  const records = [
    { created_at: shanghaiDate("2026-08-19T08:00:00").toISOString(), points: 80 },
    { created_at: shanghaiDate("2026-07-21T00:00:00").toISOString(), points: 2320 },
    { created_at: shanghaiDate("2026-07-20T23:59:59").toISOString(), points: 999 },
  ];
  assert.equal(sumRollingPoints(records, 30, now), 2400);
});

test("a completed rolling goal starts a fresh points round", () => {
  const now = shanghaiDate("2026-08-20T18:00:00");
  const rewardedAt = shanghaiDate("2026-08-19T12:00:00").toISOString();
  const records = [
    { created_at: shanghaiDate("2026-08-18T08:00:00").toISOString(), points: 500 },
    { created_at: shanghaiDate("2026-08-19T11:59:59").toISOString(), points: 60 },
    { created_at: rewardedAt, points: 999 },
    { created_at: shanghaiDate("2026-08-19T13:00:00").toISOString(), points: 40 },
    { created_at: shanghaiDate("2026-08-20T08:00:00").toISOString(), points: 20 },
  ];

  assert.equal(sumGoalRoundPoints(records, 7, rewardedAt, now), 60);
});

test("goal round averages exclude blank calendar days", () => {
  const now = shanghaiDate("2026-08-20T18:00:00");
  const records = [
    { created_at: shanghaiDate("2026-08-18T08:00:00").toISOString(), points: 80 },
    { created_at: shanghaiDate("2026-08-18T10:00:00").toISOString(), points: 20 },
    { created_at: shanghaiDate("2026-08-20T08:00:00").toISOString(), points: 40 },
  ];

  const summary = summarizeGoalRoundPoints(records, 7, undefined, now);

  assert.equal(summary.points, 140);
  assert.equal(summary.activeDays, 2);
  assert.equal(summary.averagePointsPerActiveDay, 70);
  assert.equal(summary.includesToday, true);
  assert.equal(summary.completedPoints, 100);
  assert.equal(summary.completedActiveDays, 1);
  assert.equal(summary.averagePointsPerCompletedActiveDay, 100);
});

test("goal round averages only count record days after the latest reward", () => {
  const now = shanghaiDate("2026-08-20T18:00:00");
  const rewardedAt = shanghaiDate("2026-08-19T12:00:00").toISOString();
  const records = [
    { created_at: shanghaiDate("2026-08-19T08:00:00").toISOString(), points: 100 },
    { created_at: shanghaiDate("2026-08-19T13:00:00").toISOString(), points: 40 },
    { created_at: shanghaiDate("2026-08-20T08:00:00").toISOString(), points: 20 },
  ];

  const summary = summarizeGoalRoundPoints(records, 7, rewardedAt, now);

  assert.equal(summary.points, 60);
  assert.equal(summary.activeDays, 2);
  assert.equal(summary.averagePointsPerActiveDay, 30);
  assert.equal(summary.completedPoints, 40);
  assert.equal(summary.completedActiveDays, 1);
  assert.equal(summary.averagePointsPerCompletedActiveDay, 40);
});

test("goal round completed-day averages exclude all of today's points", () => {
  const now = shanghaiDate("2026-08-20T18:00:00");
  const records = [
    { created_at: shanghaiDate("2026-08-16T08:00:00").toISOString(), points: 60 },
    { created_at: shanghaiDate("2026-08-17T08:00:00").toISOString(), points: 70 },
    { created_at: shanghaiDate("2026-08-18T08:00:00").toISOString(), points: 80 },
    { created_at: shanghaiDate("2026-08-19T08:00:00").toISOString(), points: 90 },
    { created_at: shanghaiDate("2026-08-20T08:00:00").toISOString(), points: 200 },
  ];

  const summary = summarizeGoalRoundPoints(records, 7, undefined, now);

  assert.equal(summary.points, 500);
  assert.equal(summary.completedPoints, 300);
  assert.equal(summary.completedActiveDays, 4);
  assert.equal(summary.averagePointsPerCompletedActiveDay, 75);
});

test("goal rounds switch days at Shanghai midnight", () => {
  const now = new Date("2026-09-11T16:30:00.000Z");
  const records = [
    { created_at: "2026-09-11T15:59:59.000Z", points: 70 },
    { created_at: "2026-09-11T16:00:01.000Z", points: 30 },
  ];

  const summary = summarizeGoalRoundPoints(records, 7, undefined, now);
  assert.equal(summary.points, 100);
  assert.equal(summary.activeDays, 2);
  assert.equal(summary.completedPoints, 70);
  assert.equal(summary.completedActiveDays, 1);
  assert.equal(summary.includesToday, true);
});

test("goal planning includes today's recorded day when calculating remaining days", () => {
  const plan = calculateGoalRequiredDailyPoints(511, 346.7, 7, 5);

  assert.equal(plan.remainingDays, 2);
  assert.ok(Math.abs(plan.remainingPoints - 164.3) < 1e-10);
  assert.ok(Math.abs(plan.requiredDailyPoints - 164.3 / 2) < 1e-10);
});

test("goal planning never reports negative required points after reaching the target", () => {
  const plan = calculateGoalRequiredDailyPoints(511, 520, 7, 6);

  assert.equal(plan.remainingDays, 1);
  assert.equal(plan.remainingPoints, 0);
  assert.equal(plan.requiredDailyPoints, 0);
});

test("goal planning reports no future days when every record day is already used", () => {
  const plan = calculateGoalRequiredDailyPoints(511, 480, 7, 7);

  assert.equal(plan.remainingDays, 0);
  assert.equal(plan.remainingPoints, 31);
  assert.equal(plan.requiredDailyPoints, 31);
});

test("goal rounds still discard points outside their rolling window", () => {
  const now = shanghaiDate("2026-08-20T18:00:00");
  const records = [
    { created_at: shanghaiDate("2026-08-13T00:00:00").toISOString(), points: 560 },
    { created_at: shanghaiDate("2026-08-14T00:00:00").toISOString(), points: 80 },
    { created_at: shanghaiDate("2026-08-21T00:00:00").toISOString(), points: 999 },
  ];

  assert.equal(sumGoalRoundPoints(records, 7, undefined, now), 80);
});

test("goal bonuses use the calibrated base target percentages and scale with growth density", () => {
  const expectedBase = [
    { points: 7.5, minutes: 37.5 },
    { points: 40.32, minutes: 201.6 },
    { points: 124.2, minutes: 621 },
    { points: 237.6, minutes: 1188 },
    { points: 459.9, minutes: 2299.5 },
  ];

  GOAL_DEFINITIONS.forEach((goal, index) => {
    const bonus = calculateGoalBonus(goal.targetPoints, goal.bonusRate, 5);
    assert.ok(Math.abs(bonus.bonusPoints - expectedBase[index].points) < 1e-9);
    assert.ok(Math.abs(bonus.earnedMinutes - expectedBase[index].minutes) < 1e-9);
  });

  const daily = GOAL_DEFINITIONS[0];
  assert.deepEqual(resolveGoalEffectiveBonusRate(daily, 5.5), { baseRate: 0.1, densityBonusRate: 0, effectiveRate: 0.1, tier: 0 });
  assert.deepEqual(resolveGoalEffectiveBonusRate(daily, 6.0), { baseRate: 0.1, densityBonusRate: 0.08, effectiveRate: 0.18, tier: 1 });
  assert.deepEqual(resolveGoalEffectiveBonusRate(daily, 7.0), { baseRate: 0.1, densityBonusRate: 0.15, effectiveRate: 0.25, tier: 2 });
});

test("goal definitions use the configured daily average targets", () => {
  assert.deepEqual(
    GOAL_DEFINITIONS.map(goal => ({ type: goal.type, average: goal.targetPoints / goal.days })),
    [
      { type: "daily", average: 75 },
      { type: "rolling7", average: 72 },
      { type: "rolling30", average: 69 },
      { type: "rolling90", average: 66 },
      { type: "rolling365", average: 63 },
    ],
  );
});

test("goal bonus previews use the configured random range", () => {
  const bonus = calculateGoalBonusRange(80, 0.25, 2, 6);
  assert.equal(bonus.bonusPoints, 20);
  assert.equal(bonus.minimumEarnedMinutes, 40);
  assert.equal(bonus.maximumEarnedMinutes, 120);
});

test("entertainment averages use completed days and exclude today", () => {
  const now = shanghaiDate("2026-08-19T12:00:00");
  const spends = [
    { created_at: shanghaiDate("2026-08-19T08:00:00").toISOString(), minutes: 999 },
    { created_at: shanghaiDate("2026-08-18T08:00:00").toISOString(), minutes: 60 },
    { created_at: shanghaiDate("2026-08-12T00:00:00").toISOString(), minutes: 360 },
    { created_at: shanghaiDate("2026-08-11T23:59:59").toISOString(), minutes: 999 },
  ];
  assert.equal(calculateRollingEntertainmentAverageHours(spends, 7, now), 1);
});

test("support days use the unified positive time balance", () => {
  assert.equal(calculateQuotaSupportDays(1200, 2100, 7), 4);
  assert.equal(calculateQuotaSupportDays(-30, 2100, 7), 0);
  assert.equal(calculateQuotaSupportDays(1200, 0, 7), null);
});
