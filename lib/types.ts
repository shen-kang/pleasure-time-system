 // Predefined color palette for user-created categories
 export const colorPalette = [
   "#0EA5A4", "#F9735B", "#16A34A", "#2563EB", "#D9467A",
   "#EAB308", "#8B5CF6", "#EC4899", "#14B8A6", "#F59E0B",
   "#6366F1", "#84CC16", "#06B6D4", "#A855F7", "#EF4444",
   "#0EA5E9", "#EA580C", "#059669", "#4F46E5", "#C026D3",
   "#64748B", "#D97706", "#BE123C", "#10B981",
 ] as const;
 
 export type UserCategory = {
   id: string;
   name: string;
   color: string;
   kind?: CategoryKind;
   created_at: string;
   archived_at?: string | null;
 };

 export type CategoryKind = "growth" | "neutral" | "entertainment";
 
export type ActivityRecord = {
   id: string;
   user_id?: string;
   profile_id: string;
   category: string;
   hours: number;
   minutes: number;
   decimal_hours: number;
   focus_score: number;
   points: number;
   earned_minutes: number;
   entertainment_minutes_per_point?: number | null;
   duration_seconds?: number | null;
   record_kind?: CategoryKind;
   is_crit?: boolean;
   flow_stage?: number;
   buff_applied?: string | null;
   note?: string | null;
   created_at: string;
 };
 
export type EntertainmentSpend = {
   id: string;
   user_id?: string;
   profile_id: string;
   category?: string | null;
   minutes: number;
   actual_minutes?: number | null;
   enjoyment_score?: number | null;
   joy_points?: number | null;
   adjustment_percent?: number | null;
   duration_seconds?: number | null;
   note?: string | null;
   created_at: string;
 };

 export type TimerKind = "activity" | "entertainment" | "neutral";

 export type ActiveTimer = {
   id: string;
   user_id: string;
   kind: TimerKind;
   category: string | null;
   started_at: string;
   is_running: boolean;
   created_at: string;
   session_id?: string;
   score?: number;
 };

 export type TimerSyncResult = {
   timer: ActiveTimer | null;
   record?: ActivityRecord;
   spend?: EntertainmentSpend;
   goal_rewards?: GoalReward[];
 };

 export type ThemeMode = "dark" | "light";

export type UserSettings = {
   user_id: string;
   entertainment_minutes_per_point: number;
   reward_rate_min: number;
   reward_rate_max: number;
   entertainment_adjustment_percent: number;
   estimated_growth_points_per_hour?: number;
   time_interest_annual_rate?: number;
   theme: ThemeMode;
   sound_enabled: boolean;
   updated_at: string;
 };

 export type TimeInterestRatePeriod = {
   id: string;
   user_id?: string;
   annual_rate_percent: number;
   effective_at: string;
   created_at?: string;
 };

 export type GoalRewardType = "daily" | "rolling7" | "rolling30" | "rolling90" | "rolling365";

 export type GoalReward = {
   id: string;
   user_id: string;
   reward_type: GoalRewardType;
   window_days: number;
   target_points: number;
   bonus_rate: number;
   bonus_points: number;
   entertainment_minutes_per_point: number;
   earned_minutes: number;
   period_key: string;
   awarded_at: string;
 };
 
 export type Period = "week" | "month" | "year";

 export type GameLedgerEventType =
   | "quest_reward"
   | "boss_reward"
   | "zero_idle_reward"
   | "synergy_reward"
   | "checklist_reward"
   | "daily_net_bonus"
   | "daily_net_penalty"
   | "shop_purchase"
   | "wish_redeem";

 export type GameLedgerEvent = {
   id: string;
   user_id?: string;
   event_type: GameLedgerEventType;
   event_key?: string | null;
   title: string;
   delta_minutes: number;
   metadata?: Record<string, unknown>;
   created_at: string;
 };

 export type GameItemKey = "streak_shield" | "lucky_dice" | "double_charge";

 export type GameInventory = {
   user_id: string;
   streak_shields: number;
   lucky_dice: number;
   double_charge: number;
   lucky_dice_armed: boolean;
   double_charge_armed: boolean;
   protected_dates: string[];
   updated_at: string;
 };

 export type GameWish = {
   id: string;
   user_id?: string;
   title: string;
   cost_minutes: number;
   checklist_item_id?: string | null;
   redeemed_at?: string | null;
   created_at: string;
 };

 export type IdleAutoTrigger = {
   id: string;
   user_id?: string;
   business_date: string;
   triggered_at: string;
 };

 export type ActiveBossTarget = {
   checklistItemId: string;
   title: string;
   category: string;
   startedAt: string;
 };
