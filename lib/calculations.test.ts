import assert from "node:assert/strict";
import test from "node:test";
import { calculateActivityRewardRange, calculateActivityRewards, calculateEntertainmentCharge, calculateGoalBonus, calculateGoalBonusRange, calculateLuckIndex, calculateRollingEntertainmentAverageHours, calculateStoredMinutes, drawRewardRate, GOAL_DEFINITIONS, normalizeRewardRange, sumGoalRoundPoints, sumRollingPoints } from "./calculations";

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

test("random reward rates include both configured boundaries in tenth-point steps", () => {
  assert.equal(drawRewardRate(2, 6, 0), 2);
  assert.equal(drawRewardRate(2, 6, 0.5), 4);
  assert.equal(drawRewardRate(2, 6, 1), 6);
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

test("daily stored time subtracts the rated balance deduction", () => {
  const charge = calculateEntertainmentCharge(60, 10, 30);
  assert.equal(charge.chargedMinutes, 42);
  assert.equal(calculateStoredMinutes(100, 20, charge.chargedMinutes), 78);
});

test("rolling seven days includes today and the previous six calendar days", () => {
  const now = new Date(2026, 7, 19, 12, 0, 0);
  const records = [
    { created_at: new Date(2026, 7, 19, 8).toISOString(), points: 60 },
    { created_at: new Date(2026, 7, 18, 8).toISOString(), points: 100 },
    { created_at: new Date(2026, 7, 13, 0).toISOString(), points: 400 },
    { created_at: new Date(2026, 7, 12, 23, 59, 59).toISOString(), points: 999 },
    { created_at: new Date(2026, 7, 20, 8).toISOString(), points: 999 },
  ];
  assert.equal(sumRollingPoints(records, 7, now), 560);
});

test("rolling thirty days includes today and the previous twenty-nine calendar days", () => {
  const now = new Date(2026, 7, 19, 12, 0, 0);
  const records = [
    { created_at: new Date(2026, 7, 19, 8).toISOString(), points: 80 },
    { created_at: new Date(2026, 6, 21, 0).toISOString(), points: 2320 },
    { created_at: new Date(2026, 6, 20, 23, 59, 59).toISOString(), points: 999 },
  ];
  assert.equal(sumRollingPoints(records, 30, now), 2400);
});

test("a completed rolling goal starts a fresh points round", () => {
  const now = new Date(2026, 7, 20, 18, 0, 0);
  const rewardedAt = new Date(2026, 7, 19, 12, 0, 0).toISOString();
  const records = [
    { created_at: new Date(2026, 7, 18, 8).toISOString(), points: 500 },
    { created_at: new Date(2026, 7, 19, 11, 59, 59).toISOString(), points: 60 },
    { created_at: rewardedAt, points: 999 },
    { created_at: new Date(2026, 7, 19, 13).toISOString(), points: 40 },
    { created_at: new Date(2026, 7, 20, 8).toISOString(), points: 20 },
  ];

  assert.equal(sumGoalRoundPoints(records, 7, rewardedAt, now), 60);
});

test("goal rounds still discard points outside their rolling window", () => {
  const now = new Date(2026, 7, 20, 18, 0, 0);
  const records = [
    { created_at: new Date(2026, 7, 13, 0).toISOString(), points: 560 },
    { created_at: new Date(2026, 7, 14, 0).toISOString(), points: 80 },
    { created_at: new Date(2026, 7, 21, 0).toISOString(), points: 999 },
  ];

  assert.equal(sumGoalRoundPoints(records, 7, undefined, now), 80);
});

test("goal bonuses use the fixed target percentage and the user's reward rate", () => {
  const expected = [
    { points: 20, minutes: 80 },
    { points: 112, minutes: 448 },
    { points: 360, minutes: 1440 },
    { points: 2920, minutes: 11680 },
  ];

  GOAL_DEFINITIONS.forEach((goal, index) => {
    const bonus = calculateGoalBonus(goal.targetPoints, goal.bonusRate, 4);
    assert.equal(bonus.bonusPoints, expected[index].points);
    assert.equal(bonus.earnedMinutes, expected[index].minutes);
  });
});

test("goal bonus previews use the configured random range", () => {
  const bonus = calculateGoalBonusRange(80, 0.25, 2, 6);
  assert.equal(bonus.bonusPoints, 20);
  assert.equal(bonus.minimumEarnedMinutes, 40);
  assert.equal(bonus.maximumEarnedMinutes, 120);
});

test("entertainment averages include today and exactly the previous calendar days", () => {
  const now = new Date(2026, 7, 19, 12, 0, 0);
  const spends = [
    { created_at: new Date(2026, 7, 19, 8).toISOString(), minutes: 60 },
    { created_at: new Date(2026, 7, 13, 0).toISOString(), minutes: 360 },
    { created_at: new Date(2026, 7, 12, 23, 59, 59).toISOString(), minutes: 999 },
    { created_at: new Date(2026, 7, 20, 8).toISOString(), minutes: 999 },
  ];
  assert.equal(calculateRollingEntertainmentAverageHours(spends, 7, now), 1);
});
