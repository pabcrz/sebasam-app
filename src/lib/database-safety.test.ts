import { describe, expect, it } from "vitest";
import { assertLocalPrismaUrls, assertNonEmptyFiles, pgConnectionEnv, readBackupDestination, databaseTestUrl } from "./database-safety";

const localUrl = "postgresql://user:password@localhost:5432/sebasam";

describe("assertLocalPrismaUrls", () => {
  it.each(["localhost", "127.0.0.1", "[::1]"])("allows the explicit local host %s", (host) => {
    expect(() =>
      assertLocalPrismaUrls({
        DATABASE_URL: `postgresql://user:password@${host}:5432/sebasam`,
        DIRECT_URL: localUrl,
      }),
    ).not.toThrow();
  });

  it.each([
    "postgresql://user:password@db.project.supabase.co:5432/sebasam",
    "postgresql://user:password@aws-0-us-east-1.pooler.supabase.com:5432/sebasam",
    "postgresql://user:password@database.internal:5432/sebasam",
    "not a url",
  ])("rejects remote or malformed URLs", (databaseUrl) => {
    expect(() => assertLocalPrismaUrls({ DATABASE_URL: databaseUrl, DIRECT_URL: localUrl })).toThrow();
  });

  it("requires both Prisma connection URLs", () => {
    expect(() => assertLocalPrismaUrls({ DATABASE_URL: localUrl })).toThrow("DIRECT_URL is required");
  });
});

describe("backup validation", () => {
  it("requires one absolute destination", () => {
    expect(() => readBackupDestination([])).toThrow();
    expect(() => readBackupDestination(["--destination", "backups"])).toThrow();
    expect(() => readBackupDestination(["--destination", "/Volumes/USB", "--destination", "/tmp/other"])).toThrow();
    expect(readBackupDestination(["--destination=/Volumes/USB/SEBASAM"])).toBe("/Volumes/USB/SEBASAM");
  });

  it("accepts the pnpm \"--\" separator before the options", () => {
    expect(readBackupDestination(["--", "--destination", "/Volumes/USB"])).toBe("/Volumes/USB");
  });

  it("accepts only non-empty required output files", () => {
    const files = ["public-schema.sql", "public-data.sql", "manifest.json", "SHA256SUMS"];
    expect(() => assertNonEmptyFiles(files, () => 1)).not.toThrow();
    expect(() => assertNonEmptyFiles(files, (file) => (file === "public-data.sql" ? 0 : 1))).toThrow(
      "public-data.sql",
    );
    expect(() => assertNonEmptyFiles(files, () => {
      throw new Error("not found");
    })).toThrow("public-schema.sql");
  });
});

describe("pgConnectionEnv", () => {
  it("maps the URL to PG* variables without leaking it", () => {
    expect(pgConnectionEnv("postgresql://postgres.abc:p%40ss@db.project.supabase.co:6543/postgres?sslmode=require")).toEqual({
      PGHOST: "db.project.supabase.co",
      PGPORT: "6543",
      PGUSER: "postgres.abc",
      PGPASSWORD: "p@ss",
      PGDATABASE: "postgres",
      PGSSLMODE: "require",
    });
  });

  it("requires a PostgreSQL URL", () => {
    expect(() => pgConnectionEnv(undefined)).toThrow("DIRECT_URL is required");
    expect(() => pgConnectionEnv("mysql://u:p@host/db")).toThrow("not a valid PostgreSQL URL");
    expect(() => pgConnectionEnv("nope")).toThrow("not a valid PostgreSQL URL");
  });
});

describe("databaseTestUrl", () => {
  const local = "postgresql://user:password@localhost:5432/sebasam";
  const remote = "postgresql://user:password@db.example.com:5432/sebasam";

  it("keeps database tests off unless they are asked for", () => {
    expect(databaseTestUrl({ DATABASE_URL: local, DIRECT_URL: local })).toBeUndefined();
    expect(databaseTestUrl({ DATABASE_URL: remote, DIRECT_URL: remote })).toBeUndefined();
  });

  it("returns the local database when asked for", () => {
    expect(databaseTestUrl({ ALLOW_DB_TESTS: "1", DATABASE_URL: local, DIRECT_URL: local })).toBe(local);
  });

  it("refuses a remote database even when asked for", () => {
    expect(() => databaseTestUrl({ ALLOW_DB_TESTS: "1", DATABASE_URL: remote, DIRECT_URL: local })).toThrow("DATABASE_URL must use localhost");
    expect(() => databaseTestUrl({ ALLOW_DB_TESTS: "1", DATABASE_URL: local, DIRECT_URL: remote })).toThrow("DIRECT_URL must use localhost");
  });
});
