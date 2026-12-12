import type { ColumnType, Generated, Selectable } from "kysely";

// Table types for Kysely. One entry per table, added by the task that introduces it (arch §7).

export interface CacheTable {
  provider: string;
  cache_key: string;
  value: string;
  expires_at: Date;
  created_at: Generated<Date>;
}

export interface DevicesTable {
  id: string;
  name: string;
  hw_id: string;
  token_hash: string | null;
  fw_current: string | null;
  fw_target: string | null;
  fw_state: "pending" | "downloading" | "restarting" | "installed" | "failed" | "rolled_back" | null;
  fw_progress: number | null;
  fw_message: string | null;
  fw_urgent: Generated<boolean>;
  owner_id: string | null;
  last_seen: Date | null;
  created_at: ColumnType<Date, never, never>;
}
export type DeviceRow = Selectable<DevicesTable>;

/** A signed-in browser (010 design "Sign-in links"); role and name come from the account. */
export interface SessionsTable {
  id_hash: string;
  account_id: string;
  expires_at: Date;
  created_at: ColumnType<Date, never, never>;
}

export interface ConfigVersionsTable {
  device_id: string;
  version: number;
  doc: string;
  author_id: string | null;
  author_name: string;
  created_at: ColumnType<Date, never, never>;
}

export interface FirmwareReleasesTable {
  version: string;
  notes: string;
  file: string;
  size: number;
  sha256: string;
  signature: string;
  uploaded_by: string;
  created_at: ColumnType<Date, never, never>;
}
export type FirmwareRow = Selectable<FirmwareReleasesTable>;

export interface DeviceStatusTable {
  device_id: string;
  status: string;
  updated_at: Date;
}

export interface DeviceLogsTable {
  id: Generated<number>;
  device_id: string;
  t: Date;
  level: string;
  msg: string;
}
export type LogRow = Selectable<DeviceLogsTable>;

export type CommandState = "queued" | "sent" | "done" | "failed";
export interface CommandsTable {
  id: string;
  device_id: string;
  name: string;
  args: string;
  author_id: string | null;
  created_by: string;
  state: CommandState;
  result: string | null;
  created_at: ColumnType<Date, never, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}
export type CommandRow = Selectable<CommandsTable>;

export type AssetKind = "airline_logo" | "coin_logo" | "icon";
export interface AssetsTable {
  kind: AssetKind;
  asset_key: string;
  source: "fetched" | "uploaded" | "missing";
  url: string | null;
  file: string | null;
  updated_at: Date;
  uploaded_by: string | null;
}
export type AssetRow = Selectable<AssetsTable>;

export interface FollowedStateTable {
  device_id: string;
  flight_key: string;
  callsign: string | null;
  state: string;
  updated_at: Date;
}

export type Role = "admin" | "user";
export interface AccountsTable {
  id: string;
  email: string;
  display_name: string | null;
  role: Role;
  created_at: ColumnType<Date, never, never>;
  last_sign_in_at: Date | null;
}
export type AccountRow = Selectable<AccountsTable>;

/**
 * Who made a change (010 R4.5): the account, and the display name it had then, which
 * pages show. A plain string is a change made by the service itself (no account).
 */
export type Author = string | { id: string; name: string };
export const authorName = (a: Author): string => (typeof a === "string" ? a : a.name);
export const authorId = (a: Author): string | null => (typeof a === "string" ? null : a.id);

export interface SignInLinksTable {
  token_hash: string;
  email: string;
  next: string;
  expires_at: Date;
  used_at: Date | null;
  created_at: ColumnType<Date, never, never>;
}

export interface DeviceSharesTable {
  device_id: string;
  email: string;
  created_by: string;
  created_at: ColumnType<Date, never, never>;
}

export type DeviceEventKind = "shared" | "unshared" | "left" | "moved";
export interface DeviceEventsTable {
  id: Generated<number>;
  device_id: string;
  t: ColumnType<Date, Date | undefined, never>;
  actor_id: string | null;
  actor_name: string;
  kind: DeviceEventKind;
  detail: string;
}

export interface MailCountsTable {
  month: string;
  sent: number;
}

export interface Database {
  cache: CacheTable;
  devices: DevicesTable;
  sessions: SessionsTable;
  config_versions: ConfigVersionsTable;
  firmware_releases: FirmwareReleasesTable;
  device_status: DeviceStatusTable;
  device_logs: DeviceLogsTable;
  commands: CommandsTable;
  assets: AssetsTable;
  followed_state: FollowedStateTable;
  accounts: AccountsTable;
  sign_in_links: SignInLinksTable;
  device_shares: DeviceSharesTable;
  device_events: DeviceEventsTable;
  mail_counts: MailCountsTable;
}
