import type { AlertKindPushSetting, PushDelivery, PushPriority } from "core/types/api.js";
import { getDb } from "shared/db.js";
import {
  ALERT_KIND_IDS,
  canBundle,
  isAlertKind,
  kindDefault,
  kindEntry,
  kindMaxPriority,
  type AlertKind,
  type PushSetting,
} from "./alertKinds.js";

/*
 * The owner's per-kind push settings (alert_push_settings, shared/db.ts):
 * overrides of the catalog's defaults (alertKinds.ts). A kind without a row
 * pushes by its default, so a new kind needs no migration; a row for a kind no
 * longer in the catalog is ignored. The server holds two rules against any
 * override: a kind the public can raise never pushes above priority 2, and
 * only priorities 1 and 2 can be bundled.
 */

type OverrideRow = {
  kind: string;
  enabled: boolean;
  priority: number;
  delivery: string | null;
  updated_at: Date;
};

type StoredOverride = Pick<OverrideRow, "enabled" | "priority" | "delivery">;

export function isPushPriority(value: unknown): value is PushPriority {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5;
}

function isPushDelivery(value: unknown): value is PushDelivery {
  return value === "now" || value === "bundled";
}

/**
 * A stored override as a setting, held to the rules: a priority outside 1 to 5
 * falls back to the default's, one above the kind's maximum comes down to it
 * (a row saved before the rule), and a delivery that is missing or can't hold
 * (bundled above 2) becomes the default's, or now.
 */
function overrideSetting(kind: AlertKind, row: StoredOverride): PushSetting {
  const fallback = kindDefault(kind);
  const stored = isPushPriority(row.priority) ? row.priority : fallback.priority;
  const priority = Math.min(stored, kindMaxPriority(kind)) as PushPriority;
  const wanted = isPushDelivery(row.delivery) ? row.delivery : fallback.delivery;
  return {
    enabled: row.enabled,
    priority,
    delivery: wanted === "bundled" && !canBundle(priority) ? "now" : wanted,
  };
}

/**
 * The overrides as this process last read them, for a push the database can't
 * answer for in time (a settings read error, a crash past its deadline). Empty
 * until the first read, so every kind has its default; every read of the
 * overrides replaces it, so a kind the owner switched off stays off during an
 * outage, and a change made here updates it.
 */
let lastRead = new Map<string, StoredOverride>();

function remember(rows: OverrideRow[]): void {
  lastRead = new Map(rows.map(({ kind, enabled, priority, delivery }) => [kind, { enabled, priority, delivery }]));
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
    "SELECT kind, enabled, priority, delivery, updated_at FROM alert_push_settings"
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
  const { label, description, severity, dailyCap, goodNews } = kindEntry(kind);
  return {
    kind,
    label,
    description,
    severity,
    dailyCap: dailyCap ?? null,
    maxPriority: kindMaxPriority(kind),
    earlyPings: goodNews?.earlyPings ?? null,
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

/** Why a setting can't be saved, as a sentence for the owner; null when it can. */
export function refusedSetting(kind: AlertKind, setting: PushSetting): string | null {
  if (setting.priority > kindMaxPriority(kind)) {
    return `The public can raise this kind, so it pushes at priority ${kindMaxPriority(kind)} at most`;
  }
  if (setting.delivery === "bundled" && !canBundle(setting.priority)) {
    return "Only priorities 1 and 2 can be bundled";
  }
  return null;
}

export type UpdateResult =
  | { saved: AlertKindPushSetting }
  | { refused: "unknown kind" }
  | { refused: "rule"; reason: string };

/** Overrides one kind's push, unless the kind is unknown or the setting breaks a rule (refusedSetting). */
export async function updatePushSetting(kind: string, setting: PushSetting): Promise<UpdateResult> {
  if (!isAlertKind(kind)) return { refused: "unknown kind" };
  const reason = refusedSetting(kind, setting);
  if (reason) return { refused: "rule", reason };
  const result = await getDb().query<OverrideRow>(
    `INSERT INTO alert_push_settings (kind, enabled, priority, delivery, updated_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (kind) DO UPDATE SET
       enabled = EXCLUDED.enabled, priority = EXCLUDED.priority, delivery = EXCLUDED.delivery,
       updated_at = EXCLUDED.updated_at
     RETURNING kind, enabled, priority, delivery, updated_at`,
    [kind, setting.enabled, setting.priority, setting.delivery]
  );
  const row = result.rows[0];
  if (!row) return { refused: "unknown kind" };
  lastRead.set(kind, { enabled: row.enabled, priority: row.priority, delivery: row.delivery });
  return { saved: settingRow(kind, row) };
}
