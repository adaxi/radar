import { z } from "zod";

// Environment contract of the container (007 R1.2, design "Hosting").
const EnvSchema = z.object({
  RADAR_DB_URL: z.url({ protocol: /^mysql$/ }),
  RADAR_PUBLIC_URL: z.url({ protocol: /^https?$/ }),
  RADAR_ADMIN_SECRET: z.string().min(32, "must be at least 32 characters"),
  RADAR_DATA_DIR: z.string().default("/data"),
  RADAR_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  RADAR_LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  RADAR_FW_PUBKEY: z.string().optional(),
  RADAR_COINGECKO_KEY: z.string().optional(),
  RADAR_ADSBLOL_KEY: z.string().optional(),
  RADAR_AERODATABOX_KEY: z.string().optional(),
  RADAR_OFFLINE_ALERT_MIN: z.coerce.number().int().min(1).default(60),
});

export type Config = {
  dbUrl: string;
  publicUrl: string;
  adminSecret: string;
  dataDir: string;
  port: number;
  logLevel: z.infer<typeof EnvSchema>["RADAR_LOG_LEVEL"];
  firmwarePublicKey: string | undefined;
  coingeckoKey: string | undefined;
  adsblolKey: string | undefined;
  /** Followed-flight times (006 design "Schedule times"); none → times omitted. */
  aerodataboxKey: string | undefined;
  /** A device offline longer than this is flagged on the dashboard (007 R5.4). */
  offlineAlertMin: number;
};

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new ConfigError(`Invalid environment:\n${lines.join("\n")}`);
  }
  const e = parsed.data;
  return {
    dbUrl: e.RADAR_DB_URL,
    publicUrl: e.RADAR_PUBLIC_URL.replace(/\/+$/, ""),
    adminSecret: e.RADAR_ADMIN_SECRET,
    dataDir: e.RADAR_DATA_DIR,
    port: e.RADAR_PORT,
    logLevel: e.RADAR_LOG_LEVEL,
    firmwarePublicKey: e.RADAR_FW_PUBKEY,
    coingeckoKey: e.RADAR_COINGECKO_KEY,
    adsblolKey: e.RADAR_ADSBLOL_KEY,
    aerodataboxKey: e.RADAR_AERODATABOX_KEY || undefined,
    offlineAlertMin: e.RADAR_OFFLINE_ALERT_MIN,
  };
}
