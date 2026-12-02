/**
 * Run lifecycle for `/api/generate`.
 *
 * The defect these tests pin down: `startRun` writes the row before the external call, so
 * a failure is visible rather than absent — but that only holds if *every* exit path
 * closes it. Anything that escaped the explicitly-named error branches used to leave
 * `status='running'` with `finished_at=NULL` forever.
 *
 * A route handler needs a server to exercise end to end, so these tests drive the route's
 * own close helpers (`createRunCloser`, `withRunClosure`) against a throwaway SQLite file
 * and assert on real rows in the real schema.
 */
import { afterAll, describe, expect, it } from "vitest";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

// Set before anything imports `@/lib/db`, which resolves the path on first connection.
const dbPath = path.join(process.cwd(), "data", `test-generate-run-${randomUUID()}.db`);
process.env.MARKETPULSE_DB_PATH = dbPath;

const { getDb } = await import("@/lib/db");
const { getRun, startRun } = await import("@/lib/repo");
const { createRunCloser, withRunClosure } = await import("@/app/api/generate/route");

function newRun(requestId: string): string {
  return startRun({
    workflow: "MP-01",
    trigger: "manual",
    requestId,
    requestPayload: { objective: "education", format: "carousel", tone: "conversational" },
  });
}

afterAll(() => {
  // Windows keeps the file locked while the connection is open, so close it first.
  try {
    getDb().close();
  } catch {
    // Already closed; the temp files still need removing.
  }
  const globalForDb = globalThis as unknown as { __marketpulseDb?: unknown };
  globalForDb.__marketpulseDb = undefined;

  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(`${dbPath}${suffix}`, { force: true });
  }
});

describe("createRunCloser", () => {
  it("closes the row once and treats the second call as a no-op", () => {
    const runId = newRun("req-once");
    const startedAt = Date.now() - 1200;
    const closeRun = createRunCloser(runId, startedAt);

    // Proves the assertions below read the throwaway database, not data/marketpulse.db.
    expect(existsSync(dbPath)).toBe(true);

    expect(
      closeRun({ status: "error", errorCode: "INTERNAL_ERROR", errorMessage: "first close" }),
    ).toBe(true);
    expect(closeRun({ status: "success", newsItemCount: 9 })).toBe(false);

    const run = getRun(runId);
    expect(run).not.toBeNull();
    expect(run?.status).toBe("error");
    expect(run?.errorCode).toBe("INTERNAL_ERROR");
    expect(run?.errorMessage).toBe("first close");
    expect(run?.newsItemCount).toBe(0);
    expect(run?.finishedAt).not.toBeNull();
    expect(run?.durationMs).toBeGreaterThanOrEqual(1200);
  });
});

describe("withRunClosure", () => {
  it("closes a run that throws before any finish, then rethrows", async () => {
    const runId = newRun("req-throw");
    const closeRun = createRunCloser(runId, Date.now());
    const failure = new Error("UNIQUE constraint failed: news_items.dedupe_hash");

    await expect(
      withRunClosure(closeRun, async () => {
        throw failure;
      }),
    ).rejects.toThrow("UNIQUE constraint failed: news_items.dedupe_hash");

    const run = getRun(runId);
    expect(run?.status).toBe("error");
    expect(run?.errorCode).toBe("INTERNAL_ERROR");
    expect(run?.errorMessage).toBe(failure.message);
    expect(run?.finishedAt).not.toBeNull();
  });

  it("keeps the precise code a branch inside the body already wrote", async () => {
    const runId = newRun("req-timeout");
    const closeRun = createRunCloser(runId, Date.now());

    const body = await withRunClosure(closeRun, async () => {
      closeRun({ status: "timeout", errorCode: "N8N_TIMEOUT", errorMessage: "n8n was slow" });
      return "response-body";
    });

    expect(body).toBe("response-body");
    const run = getRun(runId);
    expect(run?.status).toBe("timeout");
    expect(run?.errorCode).toBe("N8N_TIMEOUT");
    expect(run?.errorMessage).toBe("n8n was slow");
  });

  it("keeps a success close as success", async () => {
    const runId = newRun("req-success");
    const closeRun = createRunCloser(runId, Date.now());

    await withRunClosure(closeRun, async () => {
      closeRun({ status: "success", newsItemCount: 3 });
      return undefined;
    });

    const run = getRun(runId);
    expect(run?.status).toBe("success");
    expect(run?.errorCode).toBeNull();
    expect(run?.newsItemCount).toBe(3);
  });

  it("closes a run whose body returns without closing it", async () => {
    const runId = newRun("req-forgot");
    const closeRun = createRunCloser(runId, Date.now());

    await withRunClosure(closeRun, async () => "ok");

    const run = getRun(runId);
    expect(run?.status).not.toBe("running");
    expect(run?.errorCode).toBe("INTERNAL_ERROR");
    expect(run?.finishedAt).not.toBeNull();
  });
});
