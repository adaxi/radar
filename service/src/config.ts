import { z } from "zod";
import { normaliseEmail } from "./accounts/email.js";

// Environment contract of the container (007 R1.2, design "Hosting").
const EnvSchema = z.object({
  RADAR_DB_URL: z.url({ protocol: /^mysql$/ }),
  RADAR_PUBLIC_URL: z.url({ protocol: /^https?$/ }),
  // Addresses that become admins when their account is created (010 R3.2).
  RADAR_ADMIN_EMAILS: z.string().min(1, "at least one email address is required"),
  RADAR_DATA_DIR: z.string().default("/data"),
  RADAR_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  RADAR_LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  RADAR_FW_PUBKEY: z.string().optional(),
  RADAR_COINGECKO_KEY: z.string().optional(),
  RADAR_ADSBLOL_KEY: z.string().optional(),
  RADAR_AERODATABOX_KEY: z.string().optional(),
  RADAR_OFFLINE_ALERT_MIN: z.coerce.number().int().min(1).default(60),
  // Sign-in emails (010 design "Configuration", arch D10, D11).
  RADAR_MAIL: z.enum(["scaleway", "log"]).default("scaleway"),
  RADAR_SCW_SECRET_KEY: z.string().optional(),
  RADAR_SCW_PROJECT_ID: z.string().optional(),
  RADAR_SCW_REGION: z.string().regex(/^[a-z]+-[a-z]+$/).default("fr-par"),
  RADAR_MAIL_FROM: z.string().optional(),
  RADAR_MAIL_MONTHLY_CAP: z.coerce.number().int().min(0).default(200),
  RADAR_CAPTCHA: z.enum(["turnstile", "off"]).default("turnstile"),
  RADAR_TURNSTILE_SITE_KEY: z.string().optional(),
  RADAR_TURNSTILE_SECRET: z.string().optional(),
});

export type MailConfig =
  | { kind: "log" }
  | { kind: "scaleway"; secretKey: string; projectId: string; region: string; from: string };

export type CaptchaConfig = { kind: "off" } | { kind: "turnstile"; siteKey: string; secret: string };

export type Config = {
  dbUrl: string;
  publicUrl: string;
  /** Normalised; an account created for one of these is an admin (010 R3.2). */
  adminEmails: string[];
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
  mail: MailConfig;
  /** Sign-in emails per calendar month (UTC) before sending pauses (010 R10.2). */
  mailMonthlyCap: number;
  captcha: CaptchaConfig;
};

export class ConfigError extends Error {}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new ConfigError(`Invalid environment:\n${lines.join("\n")}`);
  }
  const e = parsed.data;
  const missing = (names: (keyof typeof e)[]) => names.filter((n) => !e[n]);
  const problems: string[] = [];
  const adminEmails: string[] = [];
  for (const raw of e.RADAR_ADMIN_EMAILS.split(",")) {
    if (!raw.trim()) continue;
    const email = normaliseEmail(raw);
    if (email) {
      if (!adminEmails.includes(email)) adminEmails.push(email);
    } else problems.push(`  RADAR_ADMIN_EMAILS: "${raw.trim()}" is not an email address`);
  }
  if (adminEmails.length === 0 && problems.length === 0) problems.push("  RADAR_ADMIN_EMAILS: at least one email address is required");
  if (e.RADAR_MAIL === "scaleway") {
    for (const n of missing(["RADAR_SCW_SECRET_KEY", "RADAR_SCW_PROJECT_ID", "RADAR_MAIL_FROM"])) {
      problems.push(`  ${n}: required unless RADAR_MAIL=log`);
    }
  }
  if (e.RADAR_CAPTCHA === "turnstile") {
    for (const n of missing(["RADAR_TURNSTILE_SITE_KEY", "RADAR_TURNSTILE_SECRET"])) {
      problems.push(`  ${n}: required unless RADAR_CAPTCHA=off`);
    }
  } else if (e.RADAR_MAIL !== "log") {
    // Without the check anyone could make the service send email (arch D11).
    problems.push("  RADAR_CAPTCHA: off is only allowed with RADAR_MAIL=log");
  }
  if (problems.length) throw new ConfigError(`Invalid environment:\n${problems.join("\n")}`);
  return {
    dbUrl: e.RADAR_DB_URL,
    publicUrl: e.RADAR_PUBLIC_URL.replace(/\/+$/, ""),
    adminEmails,
    dataDir: e.RADAR_DATA_DIR,
    port: e.RADAR_PORT,
    logLevel: e.RADAR_LOG_LEVEL,
    firmwarePublicKey: e.RADAR_FW_PUBKEY,
    coingeckoKey: e.RADAR_COINGECKO_KEY,
    adsblolKey: e.RADAR_ADSBLOL_KEY,
    aerodataboxKey: e.RADAR_AERODATABOX_KEY || undefined,
    offlineAlertMin: e.RADAR_OFFLINE_ALERT_MIN,
    mail:
      e.RADAR_MAIL === "log"
        ? { kind: "log" }
        : {
            kind: "scaleway",
            secretKey: e.RADAR_SCW_SECRET_KEY!,
            projectId: e.RADAR_SCW_PROJECT_ID!,
            region: e.RADAR_SCW_REGION,
            from: e.RADAR_MAIL_FROM!,
          },
    mailMonthlyCap: e.RADAR_MAIL_MONTHLY_CAP,
    captcha:
      e.RADAR_CAPTCHA === "off"
        ? { kind: "off" }
        : { kind: "turnstile", siteKey: e.RADAR_TURNSTILE_SITE_KEY!, secret: e.RADAR_TURNSTILE_SECRET! },
  };
}
