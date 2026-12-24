import { describe, expect, it } from "vitest";
import { loadEnv } from "../../src/config/env.js";

describe("loadEnv default CORS_ORIGIN", () => {
  it("includes https://localhost for the Android Capacitor client alongside desktop origins", () => {
    const env = loadEnv({
      DATABASE_URL: "postgresql://mediashare:secret@localhost:5432/mediashare",
      SERVER_JOIN_PASSWORD: "join-password-123",
    });

    expect(env.CORS_ORIGIN).toContain("tauri://localhost");
    expect(env.CORS_ORIGIN).toContain("http://tauri.localhost");
    expect(env.CORS_ORIGIN).toContain("http://localhost:1420");
    expect(env.CORS_ORIGIN).toContain("https://localhost");
  });
});
