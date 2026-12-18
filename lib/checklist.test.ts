import assert from "node:assert/strict";
import test from "node:test";
import { checklistGroups, checklistRestoreRows, checklistRewardEventKey, fetchChecklistItems, moveChecklistItemIds, validateChecklistDraft, type ChecklistItem } from "./checklist";
import { backupRecordCount, createPleasureBackup, parsePleasureBackup } from "./backup";
import type { SupabaseClient } from "@supabase/supabase-js";

const item: ChecklistItem = {
  id: "ef301c04-3b22-4fb1-b342-3c9f2a667192", user_id: "original-user",
  category: "focus", title: "阅读年报", next_step: "阅读业务部分", notes: "",
  completed_at: null, deleted_at: null,
  created_at: "2026-10-02T01:00:00Z", updated_at: "2026-10-02T01:00:00Z",
};

test("checklist completion, recovery and moving category preserve independent lists", () => {
  const done = { ...item, id: "done", completed_at: "2026-10-02T02:00:00Z" };
  const deleted = { ...item, id: "deleted", category: "joy" as const, deleted_at: "2026-10-02T03:00:00Z" };
  const items = [item, done, deleted, { ...item, id: "shopping", category: "shopping" as const }];
  assert.deepEqual(checklistGroups(items, "focus").open.map(row => row.id), [item.id]);
  assert.equal(checklistGroups(items, "focus").completed[0].id, "done");
  assert.equal(checklistGroups(items, "focus").deleted[0].id, "deleted");
  assert.equal(checklistGroups([{ ...done, completed_at: null }], "focus").open.length, 1);
  assert.equal(checklistGroups([{ ...deleted, deleted_at: null }], "joy").open.length, 1);
  assert.equal(checklistGroups([{ ...item, category: "micro" }], "focus").open.length, 0);
});

test("checklist input rejects blanks and overlong text while keeping multiline notes", () => {
  assert.throws(() => validateChecklistDraft({ ...item, title: "   " }));
  assert.throws(() => validateChecklistDraft({ ...item, title: "a".repeat(201) }));
  assert.throws(() => validateChecklistDraft({ ...item, next_step: "a".repeat(501) }));
  assert.equal(validateChecklistDraft({ ...item, title: " 阅读年报 ", notes: "第一步\n第二步" }).title, "阅读年报");
  assert.equal(validateChecklistDraft({ ...item, notes: "第一步\n第二步" }).notes, "第一步\n第二步");
});

test("checklist defaults to oldest first, including PostgreSQL sub-millisecond timestamps", () => {
  const first = { ...item, id: "z", created_at: "2026-10-02T01:00:00.000001+00:00" };
  const second = { ...item, id: "a", created_at: "2026-10-02T01:00:00.000002+00:00" };
  const third = { ...item, id: "new", created_at: "2026-10-02T02:00:00Z", sort_order: null };
  assert.deepEqual(checklistGroups([third, second, first], "focus").open.map(row => row.id), ["z", "a", "new"]);
});

test("manual order wins over creation dates and new entries append without affecting other categories", () => {
  const first = { ...item, id: "older", sort_order: 2 };
  const second = { ...item, id: "newer", created_at: "2026-10-02T02:00:00Z", sort_order: 1 };
  const third = { ...item, id: "latest", created_at: "2026-10-02T03:00:00Z" };
  assert.deepEqual(checklistGroups([first, third, second, { ...item, id: "other", category: "joy", sort_order: 0 }], "focus").open.map(row => row.id), ["newer", "older", "latest"]);
  assert.deepEqual(checklistGroups([first, { ...second, completed_at: "2026-10-02T04:00:00Z" }], "focus").open.map(row => row.id), ["older"]);
  assert.deepEqual(checklistGroups([first, { ...second, completed_at: null, deleted_at: null }], "focus").open.map(row => row.id), ["newer", "older"]);
});

test("moving a checklist row swaps adjacent items and respects list boundaries without mutating input", () => {
  const rows = [item, { ...item, id: "second" }, { ...item, id: "third" }];
  const ids = rows.map(row => row.id);
  assert.deepEqual(moveChecklistItemIds(rows, "second", -1), ["second", item.id, "third"]);
  assert.deepEqual(moveChecklistItemIds(rows, item.id, 1), ["second", item.id, "third"]);
  assert.equal(moveChecklistItemIds(rows, item.id, -1), null);
  assert.equal(moveChecklistItemIds(rows, "third", 1), null);
  assert.equal(moveChecklistItemIds(rows, "missing", 1), null);
  assert.deepEqual(rows.map(row => row.id), ids);
});

test("backups preserve manual order, accept old items and reject malformed positions", () => {
  const backup = createPleasureBackup({ activityRecords: [], entertainmentSpends: [], categories: [], goalRewards: [], settings: null, checklistItems: [{ ...item, sort_order: 3 }] });
  const parsed = parsePleasureBackup(JSON.stringify(backup));
  assert.equal(checklistRestoreRows(parsed.data.checklistItems!, "owner")[0].sort_order, 3);
  assert.equal("sort_order" in checklistRestoreRows([item], "owner")[0], false);
  for (const value of [-1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1]) {
    backup.data.checklistItems![0] = { ...item, sort_order: value as number };
    assert.throws(() => parsePleasureBackup(JSON.stringify(backup)), /生活清单/);
  }
});

test("checklist backup retains completed and trashed items and restores only allowed fields", () => {
  const archived = { ...item, completed_at: "2026-10-02T02:00:00Z", deleted_at: "2026-10-02T03:00:00Z" };
  const backup = createPleasureBackup({ activityRecords: [], entertainmentSpends: [], categories: [], goalRewards: [], settings: null, checklistItems: [archived] });
  const parsed = parsePleasureBackup(JSON.stringify(backup));
  assert.equal(backupRecordCount(parsed), 1);
  assert.deepEqual(parsed.data.checklistItems, [archived]);
  const restored = checklistRestoreRows([{ ...archived, unexpected: "ignore" } as ChecklistItem], "current-user")[0];
  assert.equal(restored.user_id, "current-user");
  assert.equal(restored.deleted_at, archived.deleted_at);
  assert.equal("unexpected" in restored, false);
  backup.data.checklistItems![0] = { ...item, category: "unknown" as ChecklistItem["category"] };
  assert.throws(() => parsePleasureBackup(JSON.stringify(backup)), /生活清单/);
});

test("pre-checklist backups remain importable", () => {
  const backup = createPleasureBackup({ activityRecords: [], entertainmentSpends: [], categories: [], goalRewards: [], settings: null });
  assert.equal(parsePleasureBackup(JSON.stringify(backup)).data.checklistItems, undefined);
});

test("checklist fetching paginates all items and scopes each page to its owner", async () => {
  const offsets: number[] = [];
  const query = {
    select() { return query; },
    eq(column: string, user: string) { assert.equal(column, "user_id"); assert.equal(user, "owner"); return query; },
    order() { return query; },
    range(start: number, end: number) { offsets.push(start); assert.equal(end, start + 499); return Promise.resolve({ data: Array.from({ length: start < 1000 ? 500 : 1 }, () => item), error: null }); },
  };
  const client = { from(table: string) { assert.equal(table, "life_checklist_items"); return query; } } as unknown as SupabaseClient;
  assert.equal((await fetchChecklistItems(client, "owner")).length, 1001);
  assert.deepEqual(offsets, [0, 500, 1000]);
});

test("checklist reward_minutes validates bounds, defaults to 0, and round-trips through backup", () => {
  assert.equal(validateChecklistDraft({ ...item }).reward_minutes, 0);
  assert.equal(validateChecklistDraft({ ...item, reward_minutes: 25 }).reward_minutes, 25);
  assert.throws(() => validateChecklistDraft({ ...item, reward_minutes: -5 }));
  assert.throws(() => validateChecklistDraft({ ...item, reward_minutes: 300 }));
  assert.equal(checklistRewardEventKey(item.id), `checklist-${item.id}`);

  const rewarded = { ...item, reward_minutes: 30 };
  const backup = createPleasureBackup({
    activityRecords: [],
    entertainmentSpends: [],
    categories: [],
    goalRewards: [],
    settings: null,
    checklistItems: [rewarded],
  });
  const parsed = parsePleasureBackup(JSON.stringify(backup));
  assert.equal(parsed.data.checklistItems?.[0].reward_minutes, 30);
  assert.equal(checklistRestoreRows(parsed.data.checklistItems!, "owner")[0].reward_minutes, 30);
});
