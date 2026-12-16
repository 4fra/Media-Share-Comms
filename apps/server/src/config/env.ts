import {
  MEDIA_MAX_STORAGE_BYTES,
  MEDIA_RETENTION_HOURS,
} from "@media-share/shared";
import { z } from "zod";

export const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required")
    .refine(
      (val) =>
        val.startsWith("postgres://") || val.startsWith("postgresql://"),
      "DATABASE_URL must be a valid PostgreSQL connection URL",
    ),
  SERVER_JOIN_PASSWORD: z
    .string()
    .min(4, "SERVER_JOIN_PASSWORD must be at least 4 characters")
    .max(128),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  MEDIA_STORAGE_DIR: z.string().min(1).default("./storage"),
  MEDIA_MAX_STORAGE_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(MEDIA_MAX_STORAGE_BYTES),
  MEDIA_RETENTION_HOURS: z.coerce
    .number()
    .int()
    .positive()
    .default(MEDIA_RETENTION_HOURS),
  CORS_ORIGIN: z
    .string()
    .default("tauri://localhost,http://localhost:1420")
    .transform((raw) =>
      raw
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  CLIENT_LATEST_VERSION: z.string().min(1).default("0.1.0"),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return parsed.data;
}
