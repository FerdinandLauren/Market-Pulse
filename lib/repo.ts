/**
 * Data access layer.
 *
 * All SQL lives here. API routes and the pipeline call these functions; they never build
 * SQL themselves. Every function returns plain typed objects, and every write is explicit
 * about which columns it touches.
 */
import { randomUUID } from "node:crypto";
import { getDb, toSql, fromSqlBool, transaction } from "@/lib/db";
import type {
  ApprovalRecommendation,
  CarouselSlide,
  ContentObjective,
  ContentSource,
  ContentStatus,
  ContentValidation,
  ContentFormat,
  ContentTone,
  GeneratedContentBody,
  GenerationInputs,
  MarketInsight,
  NewsCategory,
  NewsCredibility,
  NewsItem,
  ReviewDecision,
  Reviewer,
  WorkflowName,
  WorkflowRunStatus,
  WorkflowTrigger,
} from "@/lib/types";

/* ------------------------------------------------------------------------- */
/* Row shapes as they come out of SQLite                                      */
/* ------------------------------------------------------------------------- */

interface NewsRow {
  id: string;
  title: string;
  publisher: string;
  url: string;
  published_at: string | null;
  retrieved_at: string;
  description: string;
  category: string;
  credibility: string;
  relevance_score: number;
  accessibility_status: string;
  facts: string;
  is_relevant: number;
  dedupe_hash: string;
  source_id: string | null;
}

interface ContentRow {
  id: string;
  news_item_id: string;
  workflow_run_id: string | null;
  objective: string;
  format: string;
  tone: string;
  content_title: string;
  angle: string;
  audience_insight: string;
  hook: string;
  caption: string;
  carousel: string;
  cta: string;
  hashtags: string;
  sources: string;
  insight: string;
  status: string;
  llm_model: string;
  created_at: string;
  updated_at: string;
}

interface RunRow {
  id: string;
  workflow: string;
  trigger: string;
  status: string;
  n8n_execution_id: string | null;
  news_item_count: number;
  duration_ms: number | null;
  error_code: string | null;
  error_stage: string | null;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
}

function rowToNewsItem(row: NewsRow): NewsItem {
  return {
    id: row.id,
    title: row.title,
    publisher: row.publisher,
    url: row.url,
    publishedAt: row.published_at,
    retrievedAt: row.retrieved_at,
    description: row.description,
    category: row.category as NewsCategory,
    credibility: row.credibility as NewsCredibility,
    relevanceScore: row.relevance_score,
    accessibilityStatus: row.accessibility_status as NewsItem["accessibilityStatus"],
    facts: JSON.parse(row.facts) as string[],
    isRelevant: fromSqlBool(row.is_relevant),
    dedupeHash: row.dedupe_hash,
  };
}

/* ------------------------------------------------------------------------- */
/* News                                                                       */
/* ------------------------------------------------------------------------- */

export interface UpsertNewsResult {
  inserted: number;
  updated: number;
}

export function upsertNewsItems(
  items: readonly NewsItem[],
  sourceIdByUrl?: Map<string, string>,
): UpsertNewsResult {
  if (items.length === 0) return { inserted: 0, updated: 0 };

  return transaction((db) => {
    const exists = db.prepare("SELECT id FROM news_items WHERE dedupe_hash = ?");
    const insert = db.prepare(
      `INSERT INTO news_items (
         id, source_id, title, publisher, url, url_host, published_at, retrieved_at,
         description, category, credibility, relevance_score, accessibility_status,
         facts, is_relevant, dedupe_hash, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const update = db.prepare(
      `UPDATE news_items SET
         title = ?, publisher = ?, description = ?, category = ?, credibility = ?,
         relevance_score = ?, accessibility_status = ?, facts = ?, is_relevant = ?
       WHERE dedupe_hash = ?`,
    );

    const now = new Date().toISOString();
    let inserted = 0;
    let updated = 0;

    for (const item of items) {
      const host = (() => {
        try {
          return new URL(item.url).hostname.replace(/^www\./, "");
        } catch {
          return "unknown";
        }
      })();

      const existing = exists.get(toSql(item.dedupeHash)) as { id: string } | undefined;

      if (existing) {
        update.run(
          toSql(item.title),
          toSql(item.publisher),
          toSql(item.description),
          toSql(item.category),
          toSql(item.credibility),
          toSql(item.relevanceScore),
          toSql(item.accessibilityStatus),
          toSql(JSON.stringify(item.facts)),
          toSql(item.isRelevant),
          toSql(item.dedupeHash),
        );
        updated += 1;
      } else {
        insert.run(
          toSql(item.id),
          toSql(sourceIdByUrl?.get(item.url) ?? null),
          toSql(item.title),
          toSql(item.publisher),
          toSql(item.url),
          toSql(host),
          toSql(item.publishedAt),
          toSql(item.retrievedAt),
          toSql(item.description),
          toSql(item.category),
          toSql(item.credibility),
          toSql(item.relevanceScore),
          toSql(item.accessibilityStatus),
          toSql(JSON.stringify(item.facts)),
          toSql(item.isRelevant),
          toSql(item.dedupeHash),
          toSql(now),
        );
        inserted += 1;
      }
    }

    return { inserted, updated };
  });
}

export interface ListNewsOptions {
  category?: NewsCategory | null;
  q?: string | null;
  relevantOnly?: boolean;
  limit?: number;
  offset?: number;
}

export function listNews(options: ListNewsOptions = {}): { items: NewsItem[]; total: number } {
  const db = getDb();
  const { category = null, q = null, relevantOnly = true, limit = 50, offset = 0 } = options;

  const where: string[] = [];
  const params: Array<null | number | string> = [];

  if (relevantOnly) where.push("is_relevant = 1");
  if (category) {
    where.push("category = ?");
    params.push(category);
  }
  if (q) {
    where.push("(title LIKE ? OR publisher LIKE ? OR description LIKE ?)");
    const like = `%${q}%`;
    params.push(like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS n FROM news_items ${whereSql}`)
    .get(...params.map(toSql)) as { n: number };

  const rows = db
    .prepare(
      `SELECT * FROM news_items ${whereSql}
       ORDER BY relevance_score DESC, COALESCE(published_at, retrieved_at) DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params.map(toSql), toSql(limit), toSql(offset)) as unknown as NewsRow[];

  return { items: rows.map(rowToNewsItem), total: totalRow.n };
}

export function getNewsById(id: string): NewsItem | null {
  const row = getDb().prepare("SELECT * FROM news_items WHERE id = ?").get(toSql(id)) as
    | NewsRow
    | undefined;
  return row ? rowToNewsItem(row) : null;
}

export function countContentForNews(newsItemId: string): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS n FROM generated_content WHERE news_item_id = ?")
    .get(toSql(newsItemId)) as { n: number };
  return row.n;
}

/* ------------------------------------------------------------------------- */
/* Workflow runs                                                              */
/* ------------------------------------------------------------------------- */

export function startRun(input: {
  workflow: WorkflowName;
  trigger: WorkflowTrigger;
  requestId: string | null;
  requestPayload: unknown;
}): string {
  const id = randomUUID();
  getDb()
    .prepare(
      `INSERT INTO workflow_runs (
         id, request_id, workflow, trigger, status, request_payload, started_at
       ) VALUES (?, ?, ?, ?, 'running', ?, ?)`,
    )
    .run(
      toSql(id),
      toSql(input.requestId),
      toSql(input.workflow),
      toSql(input.trigger),
      toSql(JSON.stringify(input.requestPayload)),
      toSql(new Date().toISOString()),
    );
  return id;
}

export function finishRun(
  id: string,
  result: {
    status: WorkflowRunStatus;
    n8nExecutionId?: string | null;
    responsePayload?: unknown;
    newsItemCount?: number;
    durationMs?: number;
    errorCode?: string | null;
    errorStage?: string | null;
    errorMessage?: string | null;
  },
): void {
  getDb()
    .prepare(
      `UPDATE workflow_runs SET
         status = ?, n8n_execution_id = ?, response_payload = ?, news_item_count = ?,
         duration_ms = ?, error_code = ?, error_stage = ?, error_message = ?, finished_at = ?
       WHERE id = ?`,
    )
    .run(
      toSql(result.status),
      toSql(result.n8nExecutionId ?? null),
      result.responsePayload === undefined ? null : toSql(JSON.stringify(result.responsePayload)),
      toSql(result.newsItemCount ?? 0),
      toSql(result.durationMs ?? null),
      toSql(result.errorCode ?? null),
      toSql(result.errorStage ?? null),
      toSql(result.errorMessage ?? null),
      toSql(new Date().toISOString()),
      toSql(id),
    );
}

export interface WorkflowRunView {
  id: string;
  workflow: WorkflowName;
  trigger: WorkflowTrigger;
  status: WorkflowRunStatus;
  n8nExecutionId: string | null;
  newsItemCount: number;
  durationMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

function rowToRun(row: RunRow): WorkflowRunView {
  return {
    id: row.id,
    workflow: row.workflow as WorkflowName,
    trigger: row.trigger as WorkflowTrigger,
    status: row.status as WorkflowRunStatus,
    n8nExecutionId: row.n8n_execution_id,
    newsItemCount: row.news_item_count,
    durationMs: row.duration_ms,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

export function listRuns(limit = 20): { items: WorkflowRunView[]; total: number } {
  const db = getDb();
  const total = db.prepare("SELECT COUNT(*) AS n FROM workflow_runs").get() as { n: number };
  const rows = db
    .prepare("SELECT * FROM workflow_runs ORDER BY started_at DESC LIMIT ?")
    .all(toSql(limit)) as unknown as RunRow[];
  return { items: rows.map(rowToRun), total: total.n };
}

export function getRun(id: string): WorkflowRunView | null {
  const row = getDb().prepare("SELECT * FROM workflow_runs WHERE id = ?").get(toSql(id)) as
    | RunRow
    | undefined;
  return row ? rowToRun(row) : null;
}

/* ------------------------------------------------------------------------- */
/* Generated content                                                          */
/* ------------------------------------------------------------------------- */

export function saveGeneratedContent(input: {
  newsItemId: string;
  runId: string | null;
  inputs: GenerationInputs;
  body: GeneratedContentBody;
  insight: MarketInsight;
  validation: ContentValidation | null;
  llmModel: string;
}): string {
  return transaction((db) => {
    const id = randomUUID();
    const now = new Date().toISOString();

    // Content that failed factual grounding starts as needs-review, never as a draft a
    // reviewer might mistake for clean.
    const status: ContentStatus = input.validation?.blockingIssues ? "needs-review" : "draft";

    db.prepare(
      `INSERT INTO generated_content (
         id, news_item_id, workflow_run_id, objective, format, tone,
         content_title, angle, audience_insight, hook, caption, carousel, cta,
         hashtags, sources, insight, status, llm_model, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      toSql(id),
      toSql(input.newsItemId),
      toSql(input.runId),
      toSql(input.inputs.objective),
      toSql(input.inputs.format),
      toSql(input.inputs.tone),
      toSql(input.body.contentTitle),
      toSql(input.body.angle),
      toSql(input.body.audienceInsight),
      toSql(input.body.hook),
      toSql(input.body.caption),
      toSql(JSON.stringify(input.body.carousel)),
      toSql(input.body.cta),
      toSql(JSON.stringify(input.body.hashtags)),
      toSql(JSON.stringify(input.body.sources)),
      toSql(JSON.stringify(input.insight)),
      toSql(status),
      toSql(input.llmModel),
      toSql(now),
      toSql(now),
    );

    if (input.validation) {
      db.prepare(
        `INSERT INTO content_reviews (
           id, content_id, reviewer, validation, overall_score, factual_grounding_score,
           approval_recommendation, blocking_issues, decision, reviewer_note, created_at
         ) VALUES (?, ?, 'ai', ?, ?, ?, ?, ?, NULL, NULL, ?)`,
      ).run(
        toSql(randomUUID()),
        toSql(id),
        toSql(JSON.stringify(input.validation)),
        toSql(input.validation.overallScore),
        toSql(input.validation.checks.factualGrounding.score),
        toSql(input.validation.approvalRecommendation),
        toSql(input.validation.blockingIssues),
        toSql(now),
      );
    }

    return id;
  });
}

export interface ContentListItem {
  id: string;
  contentTitle: string;
  hook: string;
  status: ContentStatus;
  objective: ContentObjective;
  format: ContentFormat;
  tone: ContentTone;
  newsTitle: string;
  newsPublisher: string;
  newsUrl: string;
  overallScore: number | null;
  factualGroundingScore: number | null;
  approvalRecommendation: ApprovalRecommendation | null;
  blockingIssues: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ContentDetail {
  id: string;
  newsItemId: string;
  newsItem: NewsItem;
  runId: string | null;
  inputs: GenerationInputs;
  body: GeneratedContentBody;
  insight: MarketInsight;
  status: ContentStatus;
  llmModel: string;
  createdAt: string;
  updatedAt: string;
}

function rowToListItem(row: ContentRow, latest: LatestReviewRow | undefined): ContentListItem {
  const news = getNewsById(row.news_item_id);
  return {
    id: row.id,
    contentTitle: row.content_title,
    hook: row.hook,
    status: row.status as ContentStatus,
    objective: row.objective as ContentObjective,
    format: row.format as ContentFormat,
    tone: row.tone as ContentTone,
    newsTitle: news?.title ?? "Article removed",
    newsPublisher: news?.publisher ?? "unknown",
    newsUrl: news?.url ?? "",
    overallScore: latest?.overall_score ?? null,
    factualGroundingScore: latest?.factual_grounding_score ?? null,
    approvalRecommendation: (latest?.approval_recommendation as ApprovalRecommendation) ?? null,
    blockingIssues: latest ? fromSqlBool(latest.blocking_issues) : false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface LatestReviewRow {
  overall_score: number | null;
  factual_grounding_score: number | null;
  approval_recommendation: string | null;
  blocking_issues: number | null;
}

export function listContent(options: {
  status?: ContentStatus | null;
  q?: string | null;
  limit?: number;
  offset?: number;
} = {}): { items: ContentListItem[]; total: number; counts: Record<ContentStatus, number> } {
  const db = getDb();
  const { status = null, q = null, limit = 50, offset = 0 } = options;

  const where: string[] = [];
  const params: Array<null | number | string> = [];

  if (status) {
    where.push("status = ?");
    params.push(status);
  }
  if (q) {
    where.push("(content_title LIKE ? OR hook LIKE ? OR caption LIKE ?)");
    const like = `%${q}%`;
    params.push(like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS n FROM generated_content ${whereSql}`)
    .get(...params.map(toSql)) as { n: number };

  const rows = db
    .prepare(
      `SELECT * FROM generated_content ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    )
    .all(...params.map(toSql), toSql(limit), toSql(offset)) as unknown as ContentRow[];

  const latestStmt = db.prepare(
    `SELECT overall_score, factual_grounding_score, approval_recommendation, blocking_issues
       FROM content_reviews WHERE content_id = ? AND reviewer = 'ai'
       ORDER BY created_at DESC LIMIT 1`,
  );

  const counts: Record<ContentStatus, number> = {
    draft: 0,
    "needs-review": 0,
    approved: 0,
    rejected: 0,
  };
  const countRows = db
    .prepare("SELECT status, COUNT(*) AS n FROM generated_content GROUP BY status")
    .all() as Array<{ status: string; n: number }>;
  for (const row of countRows) counts[row.status as ContentStatus] = row.n;

  return {
    items: rows.map((row) => rowToListItem(row, latestStmt.get(toSql(row.id)) as LatestReviewRow | undefined)),
    total: totalRow.n,
    counts,
  };
}

export function getContentDetail(id: string): ContentDetail | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM generated_content WHERE id = ?").get(toSql(id)) as
    | ContentRow
    | undefined;
  if (!row) return null;

  const news = getNewsById(row.news_item_id);
  if (!news) return null;

  return {
    id: row.id,
    newsItemId: row.news_item_id,
    newsItem: news,
    runId: row.workflow_run_id,
    inputs: {
      objective: row.objective as ContentObjective,
      format: row.format as ContentFormat,
      tone: row.tone as ContentTone,
    },
    body: {
      contentTitle: row.content_title,
      angle: row.angle,
      audienceInsight: row.audience_insight,
      hook: row.hook,
      caption: row.caption,
      carousel: JSON.parse(row.carousel) as CarouselSlide[],
      cta: row.cta,
      hashtags: JSON.parse(row.hashtags) as string[],
      sources: JSON.parse(row.sources) as ContentSource[],
    },
    insight: JSON.parse(row.insight) as MarketInsight,
    status: row.status as ContentStatus,
    llmModel: row.llm_model,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const EDITABLE_CONTENT_COLUMNS = {
  contentTitle: "content_title",
  angle: "angle",
  audienceInsight: "audience_insight",
  hook: "hook",
  caption: "caption",
  cta: "cta",
  hashtags: "hashtags",
  carousel: "carousel",
} as const;

export type EditableContentField = keyof typeof EDITABLE_CONTENT_COLUMNS;

/**
 * Fields that carry factual claims shown to readers. Changing any of them invalidates a
 * previous human approval, because that approval was granted to a specific wording, not to
 * the record as a container.
 *
 * `hashtags` is deliberately NOT in this set: a hashtag is a discovery label, not a factual
 * claim, so re-tagging already-approved content must not send it back to review.
 */
const FACTUAL_CONTENT_FIELDS: ReadonlySet<EditableContentField> = new Set<EditableContentField>([
  "contentTitle",
  "hook",
  "caption",
  "cta",
  "carousel",
  "angle",
  "audienceInsight",
]);

export function updateContentFields(
  id: string,
  fields: Partial<Record<EditableContentField, unknown>>,
): boolean {
  const entries = Object.entries(fields).filter(
    ([key]) => key in EDITABLE_CONTENT_COLUMNS,
  ) as Array<[EditableContentField, unknown]>;

  if (entries.length === 0) return false;

  const sets: string[] = [];
  const params: Array<null | number | string> = [];

  for (const [key, value] of entries) {
    sets.push(`${EDITABLE_CONTENT_COLUMNS[key]} = ?`);
    params.push(toSql(Array.isArray(value) ? JSON.stringify(value) : value));
  }

  // Same statement as the edit, so an approved row can never be observed holding new
  // factual text while still claiming approval.
  if (entries.some(([key]) => FACTUAL_CONTENT_FIELDS.has(key))) {
    sets.push("status = ?");
    params.push(toSql("needs-review"));
  }

  sets.push("updated_at = ?");
  params.push(toSql(new Date().toISOString()));

  const result = getDb()
    .prepare(`UPDATE generated_content SET ${sets.join(", ")} WHERE id = ?`)
    .run(...params, toSql(id));

  return Number(result.changes) > 0;
}

export function deleteContent(id: string): boolean {
  const result = getDb().prepare("DELETE FROM generated_content WHERE id = ?").run(toSql(id));
  return Number(result.changes) > 0;
}

/* ------------------------------------------------------------------------- */
/* Reviews                                                                    */
/* ------------------------------------------------------------------------- */

export interface ReviewView {
  id: string;
  reviewer: Reviewer;
  decision: ReviewDecision | null;
  reviewerNote: string | null;
  overallScore: number | null;
  createdAt: string;
}

export function listReviews(contentId: string): ReviewView[] {
  const rows = getDb()
    .prepare(
      `SELECT id, reviewer, decision, reviewer_note, overall_score, created_at
       FROM content_reviews WHERE content_id = ? ORDER BY created_at DESC`,
    )
    .all(toSql(contentId)) as Array<{
    id: string;
    reviewer: string;
    decision: string | null;
    reviewer_note: string | null;
    overall_score: number | null;
    created_at: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    reviewer: row.reviewer as Reviewer,
    decision: row.decision as ReviewDecision | null,
    reviewerNote: row.reviewer_note,
    overallScore: row.overall_score,
    createdAt: row.created_at,
  }));
}

/**
 * The latest AI validation for a piece of content, or null when it is stale.
 *
 * A validation only describes the exact text it was run against. Once a human has acted on
 * the content (approving, requesting changes, rejecting), that validation no longer speaks
 * for what a reviewer is looking at, so it must not be used to gate anything. Staleness is
 * derived from rows that already exist — `content_reviews.reviewer` and `.created_at` — so
 * no schema change is needed. `rowid` only breaks ties between rows written in the same
 * millisecond, preserving true insertion order.
 */
export function latestAiValidation(contentId: string): ContentValidation | null {
  const row = getDb()
    .prepare(
      `SELECT ai.validation AS validation
       FROM content_reviews AS ai
       WHERE ai.content_id = ? AND ai.reviewer = 'ai' AND ai.validation IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM content_reviews AS human
           WHERE human.content_id = ai.content_id
             AND human.reviewer = 'human'
             AND (
               human.created_at > ai.created_at
               OR (human.created_at = ai.created_at AND human.rowid > ai.rowid)
             )
         )
       ORDER BY ai.created_at DESC, ai.rowid DESC
       LIMIT 1`,
    )
    .get(toSql(contentId)) as { validation: string } | undefined;
  return row ? (JSON.parse(row.validation) as ContentValidation) : null;
}

const DECISION_TO_STATUS: Record<ReviewDecision, ContentStatus> = {
  approved: "approved",
  "changes-requested": "needs-review",
  rejected: "rejected",
};

export function recordHumanReview(input: {
  contentId: string;
  decision: ReviewDecision;
  note: string | null;
}): { reviewId: string; status: ContentStatus } | null {
  return transaction((db) => {
    const exists = db
      .prepare("SELECT id FROM generated_content WHERE id = ?")
      .get(toSql(input.contentId)) as { id: string } | undefined;
    if (!exists) return null;

    const reviewId = randomUUID();
    const now = new Date().toISOString();
    const status = DECISION_TO_STATUS[input.decision];

    db.prepare(
      `INSERT INTO content_reviews (
         id, content_id, reviewer, validation, overall_score, factual_grounding_score,
         approval_recommendation, blocking_issues, decision, reviewer_note, created_at
       ) VALUES (?, ?, 'human', NULL, NULL, NULL, NULL, NULL, ?, ?, ?)`,
    ).run(toSql(reviewId), toSql(input.contentId), toSql(input.decision), toSql(input.note), toSql(now));

    db.prepare("UPDATE generated_content SET status = ?, updated_at = ? WHERE id = ?").run(
      toSql(status),
      toSql(now),
      toSql(input.contentId),
    );

    return { reviewId, status };
  });
}

/* ------------------------------------------------------------------------- */
/* Sources                                                                    */
/* ------------------------------------------------------------------------- */

export interface SourceView {
  id: string;
  publisher: string;
  feedUrl: string;
  credibility: NewsCredibility;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export function listSources(activeOnly = false): SourceView[] {
  const rows = getDb()
    .prepare(
      `SELECT id, publisher, feed_url, credibility, is_active, created_at, updated_at
       FROM sources ${activeOnly ? "WHERE is_active = 1" : ""} ORDER BY publisher ASC`,
    )
    .all() as Array<{
    id: string;
    publisher: string;
    feed_url: string;
    credibility: string;
    is_active: number;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((row) => ({
    id: row.id,
    publisher: row.publisher,
    feedUrl: row.feed_url,
    credibility: row.credibility as NewsCredibility,
    isActive: fromSqlBool(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export function createSource(input: {
  publisher: string;
  feedUrl: string;
  credibility: NewsCredibility;
}): SourceView {
  const db = getDb();
  const id = randomUUID();
  const now = new Date().toISOString();
  const host = (() => {
    try {
      return new URL(input.feedUrl).hostname;
    } catch {
      return "unknown";
    }
  })();

  db.prepare(
    `INSERT INTO sources (id, publisher, feed_url, url_host, credibility, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(
    toSql(id),
    toSql(input.publisher),
    toSql(input.feedUrl),
    toSql(host),
    toSql(input.credibility),
    toSql(now),
    toSql(now),
  );

  return {
    id,
    publisher: input.publisher,
    feedUrl: input.feedUrl,
    credibility: input.credibility,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateSource(
  id: string,
  patch: { isActive?: boolean; publisher?: string; credibility?: NewsCredibility },
): boolean {
  const sets: string[] = [];
  const params: Array<null | number | string> = [];

  if (patch.isActive !== undefined) {
    sets.push("is_active = ?");
    params.push(toSql(patch.isActive));
  }
  if (patch.publisher !== undefined) {
    sets.push("publisher = ?");
    params.push(toSql(patch.publisher));
  }
  if (patch.credibility !== undefined) {
    sets.push("credibility = ?");
    params.push(toSql(patch.credibility));
  }

  if (sets.length === 0) return false;

  sets.push("updated_at = ?");
  params.push(toSql(new Date().toISOString()));

  const result = getDb()
    .prepare(`UPDATE sources SET ${sets.join(", ")} WHERE id = ?`)
    .run(...params, toSql(id));
  return Number(result.changes) > 0;
}

export function deleteSource(id: string): boolean {
  const result = getDb().prepare("DELETE FROM sources WHERE id = ?").run(toSql(id));
  return Number(result.changes) > 0;
}

/* ------------------------------------------------------------------------- */
/* Settings                                                                   */
/* ------------------------------------------------------------------------- */

export interface SettingsView {
  freshnessWindowDays: number;
  minRelevanceScore: number;
  maxItemsPerRun: number;
  defaultObjective: ContentObjective;
  defaultFormat: ContentFormat;
  defaultTone: ContentTone;
  llmBaseUrl: string;
  llmModel: string;
  llmTemperature: number;
  llmMaxTokens: number;
  brandGuidelines: string;
  updatedAt: string;
}

export function getSettings(): SettingsView {
  const row = getDb().prepare("SELECT * FROM settings WHERE id = 1").get() as {
    freshness_window_days: number;
    min_relevance_score: number;
    max_items_per_run: number;
    default_objective: string;
    default_format: string;
    default_tone: string;
    llm_base_url: string;
    llm_model: string;
    llm_temperature: number;
    llm_max_tokens: number;
    brand_guidelines: string;
    updated_at: string;
  };

  return {
    freshnessWindowDays: row.freshness_window_days,
    minRelevanceScore: row.min_relevance_score,
    maxItemsPerRun: row.max_items_per_run,
    defaultObjective: row.default_objective as ContentObjective,
    defaultFormat: row.default_format as ContentFormat,
    defaultTone: row.default_tone as ContentTone,
    llmBaseUrl: row.llm_base_url,
    llmModel: row.llm_model,
    llmTemperature: row.llm_temperature,
    llmMaxTokens: row.llm_max_tokens,
    brandGuidelines: row.brand_guidelines,
    updatedAt: row.updated_at,
  };
}

const SETTINGS_COLUMNS: Record<keyof Omit<SettingsView, "updatedAt">, string> = {
  freshnessWindowDays: "freshness_window_days",
  minRelevanceScore: "min_relevance_score",
  maxItemsPerRun: "max_items_per_run",
  defaultObjective: "default_objective",
  defaultFormat: "default_format",
  defaultTone: "default_tone",
  llmBaseUrl: "llm_base_url",
  llmModel: "llm_model",
  llmTemperature: "llm_temperature",
  llmMaxTokens: "llm_max_tokens",
  brandGuidelines: "brand_guidelines",
};

export function updateSettings(patch: Partial<Omit<SettingsView, "updatedAt">>): SettingsView {
  const sets: string[] = [];
  const params: Array<null | number | string> = [];

  for (const [key, column] of Object.entries(SETTINGS_COLUMNS) as Array<
    [keyof typeof SETTINGS_COLUMNS, string]
  >) {
    const value = patch[key];
    if (value === undefined) continue;
    sets.push(`${column} = ?`);
    params.push(toSql(value));
  }

  if (sets.length) {
    sets.push("updated_at = ?");
    params.push(toSql(new Date().toISOString()));
    getDb().prepare(`UPDATE settings SET ${sets.join(", ")} WHERE id = 1`).run(...params);
  }

  return getSettings();
}

/* ------------------------------------------------------------------------- */
/* Dashboard aggregates                                                       */
/* ------------------------------------------------------------------------- */

export interface DashboardData {
  totals: {
    articlesCollected: number;
    articlesRelevant: number;
    contentGenerated: number;
    awaitingReview: number;
    approved: number;
  };
  categoryDistribution: Array<{ category: NewsCategory; count: number }>;
  recentRuns: WorkflowRunView[];
  latestContent: ContentListItem[];
  sourceHealth: Array<{
    publisher: string;
    feedUrl: string;
    isActive: boolean;
    lastItemAt: string | null;
    itemCount: number;
  }>;
  freshnessWindowDays: number;
}

export function getDashboardData(): DashboardData {
  const db = getDb();

  const one = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;

  const totals = {
    articlesCollected: one("SELECT COUNT(*) AS n FROM news_items"),
    articlesRelevant: one("SELECT COUNT(*) AS n FROM news_items WHERE is_relevant = 1"),
    contentGenerated: one("SELECT COUNT(*) AS n FROM generated_content"),
    awaitingReview: one(
      "SELECT COUNT(*) AS n FROM generated_content WHERE status IN ('draft','needs-review')",
    ),
    approved: one("SELECT COUNT(*) AS n FROM generated_content WHERE status = 'approved'"),
  };

  const categoryDistribution = (
    db
      .prepare(
        `SELECT category, COUNT(*) AS n FROM news_items WHERE is_relevant = 1 GROUP BY category`,
      )
      .all() as Array<{ category: string; n: number }>
  ).map((row) => ({ category: row.category as NewsCategory, count: row.n }));

  const sourceHealth = (
    db
      .prepare(
        `SELECT s.publisher, s.feed_url, s.is_active,
                MAX(n.published_at) AS last_item_at,
                COUNT(n.id) AS item_count
         FROM sources s
         LEFT JOIN news_items n ON n.url_host = s.url_host
         GROUP BY s.id
         ORDER BY s.publisher ASC`,
      )
      .all() as Array<{
      publisher: string;
      feed_url: string;
      is_active: number;
      last_item_at: string | null;
      item_count: number;
    }>
  ).map((row) => ({
    publisher: row.publisher,
    feedUrl: row.feed_url,
    isActive: fromSqlBool(row.is_active),
    lastItemAt: row.last_item_at,
    itemCount: row.item_count,
  }));

  return {
    totals,
    categoryDistribution,
    recentRuns: listRuns(8).items,
    latestContent: listContent({ limit: 5 }).items,
    sourceHealth,
    freshnessWindowDays: getSettings().freshnessWindowDays,
  };
}

/** Map feed URL -> source id, used when inserting news items. */
export function sourceIdByFeedUrl(): Map<string, string> {
  const rows = getDb().prepare("SELECT id, feed_url FROM sources").all() as Array<{
    id: string;
    feed_url: string;
  }>;
  return new Map(rows.map((row) => [row.feed_url, row.id]));
}
