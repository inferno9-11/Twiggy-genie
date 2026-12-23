import { describe, expect, it } from "vitest";
import { validateEnv } from "./env.js";

describe("validateEnv", () => {
  it("throws a clear error when required credentials are missing", () => {
    expect(() =>
      validateEnv({
        PORT: "4000",
        DATABASE_URL: "",
        JWT_SECRET: "short"
      })
    ).toThrow(/Invalid environment configuration/);
  });

  it("parses valid environment configuration", () => {
    const env = validateEnv({
      NODE_ENV: "development",
      PORT: "4000",
      DATABASE_URL: "postgresql://user:pass@localhost:5432/twiggy_genie",
      JWT_SECRET: "a-very-secure-secret-key"
    });

    expect(env.PORT).toBe(4000);
    expect(env.NODE_ENV).toBe("development");
  });
});
