import type { AlertKindPushSetting, PushPriority } from "core/types/api.js";
import { getDb } from "shared/db.js";
import {
  ALERT_KIND_IDS,
  isAlertKind,
  kindDefault,
  kindEntry,
  type AlertKind,
  type PushSetting,
} from "./alertKinds.js";

/*
 * The owner's per-kind push settings (alert_push_settings, shared/db.ts):
 * overrides of the catalog's defaults (alertKinds.ts). A kind without a row
 * pushes by its default, so a new kind needs no migration; a row for a kind no
 * longer in the catalog is ignored.
 */

type OverrideRow = { kind: string; enabled: boolean; priority: number; updated_at: Date };

export function isPushPriority(value: unknown): value is PushPriority {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5;
}

/** A stored override as a setting; a priority outside 1 to 5 (the CHECK forbids it) falls back to the default's. */
function overrideSetting(kind: AlertKind, row: Pick<OverrideRow, "enabled" | "priority">): PushSetting {
  return {
    enabled: row.enabled,
    priority: isPushPriority(row.priority) ? row.priority : kindDefault(kind).priority,
  };
}

/**
 * The overrides as this process last read them, for a push the database can't
 * answer for in time (a settings read error, a crash past its deadline). Empty
 * until the first read, so every kind has its default; every read of the
 * overrides replaces it, so a kind the owner switched off stays off during an
 * outage, and a change made here updates it.
 */
let lastRead = new Map<string, Pick<OverrideRow, "enabled" | "priority">>();

function remember(rows: OverrideRow[]): void {
  lastRead = new Map(rows.map(({ kind, enabled, priority }) => [kind, { enabled, priority }]));
}

/** Test-only: forget the overrides last read. */
export function resetPushSettingsCache(): void {
  lastRead = new Map();
}

/** How a kind pushes by the overrides this process last read, without asking the database. */
export function cachedPushSettingFor(kind: AlertKind): PushSetting {
  const row = lastRead.get(kind);
  return row ? overrideSetting(kind, row) : kindDefault(kind);
}

async function readOverrides(): Promise<OverrideRow[]> {
  const result = await getDb().query<OverrideRow>(
    "SELECT kind, enabled, priority, updated_at FROM alert_push_settings"
  );
  remember(result.rows);
  return result.rows;
}

/**
 * How a kind pushes now. Reads every override (one row per kind at most) so
 * the copy kept for cachedPushSettingFor is whole. A database error is thrown,
 * for the caller to fall back on that copy.
 */
export async function pushSettingFor(kind: AlertKind): Promise<PushSetting> {
  await readOverrides();
  return cachedPushSettingFor(kind);
}

function settingRow(kind: AlertKind, row: OverrideRow | undefined): AlertKindPushSetting {
  const { label, description, severity, dailyCap } = kindEntry(kind);
  return {
    kind,
    label,
    description,
    severity,
    dailyCap: dailyCap ?? null,
    ...(row ? overrideSetting(kind, row) : kindDefault(kind)),
    isDefault: !row,
    updatedAt: row ? new Date(row.updated_at).toISOString() : null,
  };
}

/** Every catalogued kind, in catalog order, with its override or default. */
export async function listPushSettings(): Promise<AlertKindPushSetting[]> {
  const byKind = new Map((await readOverrides()).map((row) => [row.kind, row]));
  return ALERT_KIND_IDS.map((kind) => settingRow(kind, byKind.get(kind)));
}

/** Overrides one kind's push; null for a kind outside the catalog. */
export async function updatePushSetting(
  kind: string,
  setting: PushSetting
): Promise<AlertKindPushSetting | null> {
  if (!isAlertKind(kind)) return null;
  const result = await getDb().query<OverrideRow>(
    `INSERT INTO alert_push_settings (kind, enabled, priority, updated_at)
     VALUES ($1, $2, $3, now())
     ON CONFLICT (kind) DO UPDATE SET
       enabled = EXCLUDED.enabled, priority = EXCLUDED.priority, updated_at = EXCLUDED.updated_at
     RETURNING kind, enabled, priority, updated_at`,
    [kind, setting.enabled, setting.priority]
  );
  const row = result.rows[0];
  if (!row) return null;
  lastRead.set(kind, { enabled: row.enabled, priority: row.priority });
  return settingRow(kind, row);
}
