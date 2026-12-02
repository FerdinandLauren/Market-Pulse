/**
 * SQLite access layer.
 *
 * One connection per process, guarded on globalThis so Next.js hot reload does not
 * leak handles. All writes go through short transactions.
 *
 * node:sqlite bindings accept only null | number | bigint | string | Uint8Array.
 * Booleans and `undefined` throw, so `toSql()` is mandatory at every call site.
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

const DEFAULT_DB_PATH = path.join(process.cwd(), "data", "marketpulse.db");

export type SqlValue = null | number | string;

/** Coerce a JS value into something node:sqlite will bind. */
export function toSql(value: unknown): SqlValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) return Buffer.from(value).toString("base64");
  return JSON.stringify(value);
}

/** Coerce an SQLite 0/1 column back to a boolean. */
export function fromSqlBool(value: unknown): boolean {
  return value === 1 || value === "1" || value === true;
}

function resolveDbPath(): string {
  const configured = process.env.MARKETPULSE_DB_PATH?.trim();
  if (configured) {
    // Absolute overrides are honoured as-is; a bare filename is scoped under data/ so the
    // bundler can trace a static directory rather than the whole project.
    return path.isAbsolute(configured)
      ? configured
      : path.join(process.cwd(), "data", configured);
  }
  return DEFAULT_DB_PATH;
}

function initialise(): DatabaseSync {
  const dbPath = resolveDbPath();
  mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  const schema = readFileSync(path.join(process.cwd(), "lib", "schema.sql"), "utf8");
  db.exec(schema);
  ensureSettingsRow(db);
  seedSources(db);
  return db;
}

function ensureSettingsRow(db: DatabaseSync) {
  const row = db.prepare("SELECT COUNT(*) AS n FROM settings").get() as { n: number };
  if (row.n > 0) return;

  db.prepare(
    `INSERT INTO settings (
       id, freshness_window_days, min_relevance_score, max_items_per_run,
       default_objective, default_format, default_tone,
       llm_base_url, llm_model, llm_temperature, llm_max_tokens,
       brand_guidelines, updated_at
     ) VALUES (1, ?, ?, ?, 'education', 'carousel', 'conversational', ?, ?, ?, ?, '', ?)`,
  ).run(
    toSql(Number(process.env.NEWS_FRESHNESS_DAYS ?? 30)),
    toSql(60),
    toSql(12),
    toSql(process.env.LLM_BASE_URL ?? ""),
    toSql(process.env.LLM_MODEL ?? ""),
    toSql(Number(process.env.LLM_TEMPERATURE ?? 0.4)),
    toSql(Number(process.env.LLM_MAX_TOKENS ?? 2000)),
    toSql(new Date().toISOString()),
  );
}

/**
 * Seed the verified feed registry.
 *
 * Every URL here was confirmed live with an HTTP fetch returning RSS/XML with items,
 * and re-checked in the browser (see docs/testing.md). Nothing is guessed.
 */
const SEED_SOURCES: ReadonlyArray<{
  publisher: string;
  feedUrl: string;
  credibility: "official" | "major-publisher" | "aggregator-discovered";
}> = [
  // Dedicated property desk — the highest-signal feed available without a paywall.
  { publisher: "detikProperti", feedUrl: "https://www.detik.com/properti/rss", credibility: "major-publisher" },
  // National news agency, economy desk.
  { publisher: "ANTARA", feedUrl: "https://www.antaranews.com/rss/ekonomi.xml", credibility: "major-publisher" },
  // Business/data publisher with property and macro coverage.
  { publisher: "Katadata", feedUrl: "https://katadata.co.id/rss", credibility: "major-publisher" },
  // Macro desk; property items appear periodically.
  { publisher: "CNN Indonesia", feedUrl: "https://www.cnnindonesia.com/ekonomi/rss", credibility: "major-publisher" },
  { publisher: "Republika", feedUrl: "https://www.republika.co.id/rss/ekonomi", credibility: "major-publisher" },
  // Discovery layer. Items are attributed to the original publisher named in the feed;
  // the Google News URL is opaque, so these are stored as metadata-only.
  {
    publisher: "Google News (properti Indonesia)",
    feedUrl: "https://news.google.com/rss/search?q=properti+indonesia&hl=id&gl=ID&ceid=ID:id",
    credibility: "aggregator-discovered",
  },
  {
    publisher: "Google News (KPR)",
    feedUrl: "https://news.google.com/rss/search?q=KPR+rumah&hl=id&gl=ID&ceid=ID:id",
    credibility: "aggregator-discovered",
  },
];

function seedSources(db: DatabaseSync) {
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO sources
       (id, publisher, feed_url, url_host, credibility, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
  );
  for (const source of SEED_SOURCES) {
    let host = "";
    try {
      host = new URL(source.feedUrl).hostname;
    } catch {
      host = "invalid";
    }
    insert.run(
      toSql(source.feedUrl),
      toSql(source.publisher),
      toSql(source.feedUrl),
      toSql(host),
      toSql(source.credibility),
      toSql(now),
      toSql(now),
    );
  }
}

const globalForDb = globalThis as unknown as { __marketpulseDb?: DatabaseSync };

export function getDb(): DatabaseSync {
  if (!globalForDb.__marketpulseDb) {
    globalForDb.__marketpulseDb = initialise();
  }
  return globalForDb.__marketpulseDb;
}

/** Run `fn` inside a transaction. Rolls back on throw. */
export function transaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // Rollback can fail if the transaction never started; the original error matters more.
    }
    throw error;
  }
}
