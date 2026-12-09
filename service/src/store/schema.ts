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
  secret_hash: string | null;
  secret_version: Generated<number>;
  fw_current: string | null;
  fw_target: string | null;
  last_seen: Date | null;
  created_at: ColumnType<Date, never, never>;
}
export type DeviceRow = Selectable<DevicesTable>;

export interface SessionsTable {
  id_hash: string;
  scope: string;
  display_name: string;
  secret_version: number;
  expires_at: Date;
  created_at: ColumnType<Date, never, never>;
}

export interface ConfigVersionsTable {
  device_id: string;
  version: number;
  doc: string;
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

export interface Database {
  cache: CacheTable;
  devices: DevicesTable;
  sessions: SessionsTable;
  config_versions: ConfigVersionsTable;
  firmware_releases: FirmwareReleasesTable;
}
