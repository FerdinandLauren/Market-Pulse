# MarketPulse — API Contract

Every endpoint is implemented in `app/api/**/route.ts`. All responses are JSON.
All request bodies are validated with Zod before use. Errors always return
`{ error: { code, message, details? } }` with a non-2xx status.

Types referenced here live in `lib/types.ts`.

---

## Error envelope

```ts
interface ApiError {
  error: {
    code:
      | "INVALID_REQUEST"      // 400 — Zod validation failed
      | "NOT_FOUND"            // 404
      | "LLM_NOT_CONFIGURED"   // 503 — missing AI credentials
      | "N8N_UNAVAILABLE"      // 502 — webhook unreachable / bad response
      | "N8N_TIMEOUT"          // 504
      | "UPSTREAM_ERROR"       // 502 — feed or provider failure
      | "INTERNAL_ERROR";      // 500
    message: string;
    details?: Array<{ path: string; message: string }>;
  };
}
```

---

## GET /api/health

Reports real dependency status. Never claims a dependency is up without checking.

```ts
interface HealthResponse {
  ok: boolean;
  checkedAt: string;              // ISO
  checks: {
    database: { ok: boolean; detail: string };
    llm: { ok: boolean; configured: boolean; model: string | null; detail: string };
    n8n: { ok: boolean; configured: boolean; detail: string };
  };
}
```

`ok` is true when the database is reachable. A missing LLM or n8n config is reported
as `configured: false`, not as a crash.

---

## GET /api/news

```ts
interface NewsListQuery {
  category?: NewsCategory;
  q?: string;            // matches title, publisher, description
  relevant?: "1" | "0";  // default "1"
  limit?: number;        // 1..200, default 50
  offset?: number;       // default 0
}

interface NewsListResponse {
  items: NewsItem[];
  total: number;
  filters: { category: NewsCategory | null; q: string | null };
}
```

## POST /api/news/collect

Runs collection now (feeds → parse → filter → dedupe → rank) and persists.

```ts
interface CollectResponse {
  ok: true;
  stats: {
    fetched: number;
    afterDateFilter: number;
    afterRelevanceFilter: number;
    afterDedupe: number;
    duplicatesRemoved: number;
    inserted: number;
    updated: number;
  };
  reports: Array<{
    publisher: string;
    feedUrl: string;
    status: "ok" | "error" | "empty";
    itemCount: number;
    error: string | null;
  }>;
  durationMs: number;
}
```

## GET /api/news/:id

```ts
interface NewsDetailResponse {
  item: NewsItem;
  contentCount: number;      // how many generated posts reference this article
}
```

---

## POST /api/generate

The core action. Validates input, writes a `workflow_runs` row, calls n8n (or the local
pipeline when n8n is not configured), validates the response, persists results.

```ts
interface GenerateRequest {
  newsItemId?: string;       // omit to let the pipeline rank and choose
  objective: ContentObjective;
  format: ContentFormat;
  tone: ContentTone;
  freshnessWindowDays?: number;
}

interface GenerateResponse {
  ok: true;
  runId: string;
  contentId: string | null;      // null when the pipeline returned no content
  newsItemId: string | null;
  validation: ContentValidation | null;
  /** true when served by the local pipeline instead of n8n */
  usedLocalPipeline: boolean;
  durationMs: number;
  diagnostics?: Mp02StageReport[];
}
```

Errors: `LLM_NOT_CONFIGURED` (503) when neither n8n nor LLM is configured;
`N8N_TIMEOUT` (504); `N8N_UNAVAILABLE` (502); `UPSTREAM_ERROR` when the pipeline
returns `ok:false`.

---

## GET /api/content

```ts
interface ContentListItem {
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

interface ContentListQuery {
  status?: ContentStatus;
  q?: string;
  limit?: number;   // default 50
  offset?: number;  // default 0
}

interface ContentListResponse {
  items: ContentListItem[];
  total: number;
  counts: Record<ContentStatus, number>;
}
```

## GET /api/content/:id

```ts
interface ContentDetailResponse {
  content: {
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
  };
  validation: ContentValidation | null;
  reviews: Array<{
    id: string;
    reviewer: Reviewer;
    decision: ReviewDecision | null;
    reviewerNote: string | null;
    overallScore: number | null;
    createdAt: string;
  }>;
}
```

## PATCH /api/content/:id

Edits content fields. Only these keys are editable:

```ts
interface ContentPatchRequest {
  contentTitle?: string;
  hook?: string;
  caption?: string;
  cta?: string;
  hashtags?: string[];
  carousel?: CarouselSlide[];
  angle?: string;
  audienceInsight?: string;
}
```

Returns `{ ok: true; content: ContentDetailResponse["content"] }`.

## DELETE /api/content/:id

Hard delete, cascades reviews. Returns `{ ok: true; deleted: string }`.

## POST /api/content/:id/review

Records a human decision and updates status in the same transaction.

```ts
interface ReviewRequest {
  decision: ReviewDecision;   // "approved" | "changes-requested" | "rejected"
  note?: string;
}

interface ReviewResponse {
  ok: true;
  contentId: string;
  status: ContentStatus;
  review: { id: string; decision: ReviewDecision; createdAt: string };
}
```

Blocked by the server when `decision === "approved"` and the AI validation has
`blockingIssues === true` or `approvalRecommendation === "reject"`.
Returns `409 CONFLICT` with `{ error: { code: "BLOCKED_BY_VALIDATION", ... } }`.

---

## GET /api/workflow-runs

```ts
interface WorkflowRunsResponse {
  items: Array<{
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
  }>;
  total: number;
}
```

## GET /api/dashboard

One call for the dashboard so the page renders from a single round trip.

```ts
interface DashboardResponse {
  totals: {
    articlesCollected: number;
    articlesRelevant: number;
    contentGenerated: number;
    awaitingReview: number;
    approved: number;
  };
  categoryDistribution: Array<{ category: NewsCategory; count: number }>;
  recentRuns: WorkflowRunsResponse["items"];      // latest 8
  latestContent: ContentListItem[];                // latest 5
  sourceHealth: Array<{
    publisher: string;
    feedUrl: string;
    isActive: boolean;
    lastItemAt: string | null;
    itemCount: number;
  }>;
  freshnessWindowDays: number;
}
```

---

## GET /api/settings · PATCH /api/settings

```ts
interface Settings {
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
  /** read-only, never the key itself */
  integrations: {
    llmConfigured: boolean;
    n8nConfigured: boolean;
  };
}
```

`PATCH` accepts any subset of the writable fields. The API key is never read or written
through this endpoint.

## GET /api/sources · POST /api/sources · PATCH /api/sources/:id · DELETE /api/sources/:id

```ts
interface Source {
  id: string;
  publisher: string;
  feedUrl: string;
  credibility: NewsCredibility;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
```

`POST` body: `{ publisher, feedUrl, credibility }`. The server fetches the feed once to
verify it parses before saving; a feed that fails validation returns
`400 INVALID_REQUEST` with the parse error. This is why the UI can trust that a saved
source works.

---

## Local pipeline fallback

When `N8N_MARKETPULSE_WEBHOOK_URL` is empty, `/api/generate` runs the same pipeline
in-process (`lib/pipeline/run.ts`) and returns the same `GenerateResponse` with
`usedLocalPipeline: true`. This is a real implementation of the same stages, not a stub.
The UI must show which path served the request.
