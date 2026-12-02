# MarketPulse — Architecture

## 1. What this system is

MarketPulse is a property-news intelligence workbench for the Indonesian market. It
collects recent property news, judges what matters to first-time home buyers aged 23–30,
turns one story into an Instagram content package, and then tries to prove that package
is factually safe before a human publishes it.

The defining constraint is **epistemic honesty**. The product's risk is not "the UI looks
wrong"; it is "the post claims a mortgage rate that no source states". Every architectural
decision below exists to make that failure hard.

---

## 2. Module map

```
┌──────────────────────────────────────────────────────────────────────────┐
│  Browser (React 19, Next.js App Router)                                  │
│  /  /news  /studio  /review  /library  /settings                         │
│  No secrets. No direct n8n access. Only same-origin /api/* calls.        │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ JSON over /api/*
┌───────────────────────────────▼──────────────────────────────────────────┐
│  Next.js server (Node runtime)                                           │
│                                                                          │
│  app/api/*            thin handlers: validate -> call -> persist         │
│  lib/repo.ts          ALL SQL. Nothing else builds SQL.                  │
│  lib/db.ts            one node:sqlite connection, globalThis-guarded     │
│  lib/news/*           collect -> parse -> categorise -> dedupe -> rank   │
│  lib/ai/*             analyse, generate, validate (prompt-driven)        │
│  lib/pipeline/run.ts  the local implementation of MP-01                  │
│  lib/n8n/client.ts    signed webhook call, three distinct failure modes  │
└──────────────┬────────────────────────────────────┬──────────────────────┘
               │                                    │
      ┌────────▼─────────┐              ┌───────────▼─────────────┐
      │ SQLite (file)    │              │ n8n Cloud (MP-01/02/03) │
      │ news, content,   │              │ real workflows, real    │
      │ runs, reviews    │              │ executions              │
      └──────────────────┘              └─────────────────────────┘
```

### Why the pipeline exists twice

`lib/pipeline/run.ts` implements the same stages as n8n workflow MP-01. This is not
duplication for its own sake:

- **It is the fallback.** Without an n8n webhook URL the product still works end to end.
  A portfolio project that only runs when a cloud instance is reachable is a fragile demo.
- **It is the reference implementation.** The n8n workflow is checked against it, so a
  divergence is a bug with a known-good answer.
- **The shapes are identical.** Both return `Mp02Success`. Downstream code has one path.

The API route reports which path served the request (`usedLocalPipeline`), so the UI never
implies n8n did work it did not do.

---

## 3. Data contracts

`lib/types.ts` is the single source of truth. It holds:

- the runtime Zod schemas (server only), and
- the TypeScript types plus label maps (safe on the client).

Compile-time tripwires (`CONTRACT_NEWS_ITEM`, `CONTRACT_INSIGHT`, …) assert that the
hand-written interface and the Zod-inferred type stay mutually assignable. If someone
edits one and not the other, the build fails.

### Three decisions worth knowing

**1. Epistemic labels are derived, never model-supplied.**
`INSIGHT_EPISTEMICS` maps each of the seven analysis fields to `verified`, `mixed` or
`interpretation`. The model returns only the seven sections; the app stamps the labels.
A model that hallucinates is exactly the model that would label its hallucination
"verified", so it is not trusted with that judgement.

**2. The approval gate is reconciled, not accepted.**
`reconcileValidation` computes `blockingIssues` and `approvalRecommendation` itself, then
keeps whichever verdict is **stricter** between its own and the model's. A model cannot
list three unsupported claims and still recommend `approve`.

**3. The webhook boundary is strict.**
`Mp02SuccessSchema` and `Mp02ErrorSchema` are `.strict()`: an unexpected key fails. Nested
objects are lenient so one benign added field does not break every response. `parseMp02Body`
is the only sanctioned way to read n8n output, and it handles an HTML error page without
throwing.

---

## 4. News intelligence

```
sources (DB) ──► fetch (concurrent, per-source timeout)
                    │
                    ▼
              parseFeed (RSS 2.0 + Atom, CDATA, entities)
                    │
                    ▼
              date filter (freshness window, COALESCE with retrievedAt)
                    │
                    ▼
              categorise (lexical, deterministic)  ──► 4 desks + relevance 0–100
                    │
                    ▼
              dedupe (canonical-URL hash, then title similarity ≥ 0.82)
                    │
                    ▼
              rank (relevance, then recency) ──► persist
```

**Categorisation is lexical, not LLM.** Weighted term lists per desk, with the
most-actionable desks (KPR, policy) tested first. It is deterministic, testable, free,
and cannot hallucinate. The AI stage reads the article afterwards; it does not decide
whether the article is property news.

**Deduplication solves two different problems.** The same URL seen twice (solved by a
canonical-URL hash that strips tracking parameters), and the same story from two
publishers (solved by title similarity). The second is conservative on purpose: wrongly
merging two distinct articles silently loses news, which is worse than showing a duplicate.

**Aggregator items are marked, not laundered.** Google News gives an opaque redirect URL
and names the original publisher in `<source>`. The original publisher is preserved, the
credibility is recorded as `aggregator-discovered`, and the accessibility is
`metadata-only` — because we genuinely cannot read the body. The aggregator is never
presented as the author.

**A missing date is never invented.** `publishedAt` is nullable. The freshness filter
falls back to retrieval time, and the UI shows the ambiguity rather than a fabricated
timestamp.

---

## 5. AI layer

Three stages, three Markdown prompts in `prompts/`:

| Stage | Prompt | Output |
|---|---|---|
| Analysis | `news-analysis.md` | `MarketInsight` — 7 sections A–G |
| Generation | `instagram-generation.md` | `GeneratedContentBody` |
| Validation | `content-validation.md` | `ContentValidation` — 8 checks |

Prompts live in files, not string literals, because they are the product. They are
versioned, reviewable, and shared with the n8n workflow.

### Defending against model output

Models return *almost* valid JSON. The strategy is layered:

1. **`extractJson`** — handles bare JSON, fenced JSON, and prose-then-JSON.
2. **Shape coercion** (`lib/ai/coerce.ts`) — a string where `string[]` belongs becomes a
   one-element array; bullets split into entries; slide indices renumbered 1-based. This
   normalises *shape only* and never invents content.
3. **One repair round** (`chatJsonValidated`) — on validation failure, the exact errors
   are fed back once. A second failure is fatal, because after that we are guessing.
4. **Deterministic checks that override the model** (`lib/ai/validate.ts`):
   - numbers in the post that appear nowhere in the source are listed as unsupported,
   - banned marketing phrases are flagged,
   - personalised-advice patterns are flagged,
   - a stale article is flagged,
   - missing attribution is flagged **and** caps factual grounding at 55.

Step 4 matters because a model grading its own homework is not a control. These checks
run regardless of what the model concluded.

---

## 6. Persistence

SQLite via Node's built-in `node:sqlite` — no native dependency, no build step, no server
to run. Six tables:

| Table | Purpose |
|---|---|
| `sources` | feed registry, edited on `/settings`, sent to MP-02 per request |
| `news_items` | deduplicated articles, unique on `dedupe_hash` |
| `workflow_runs` | one row per attempt, written **before** the call |
| `generated_content` | the editable content package |
| `content_reviews` | append-only: AI validations and human decisions |
| `settings` | one typed row with CHECK constraints |

**`workflow_runs` is written before the external call.** If the process dies mid-request,
the row stays `running` and the failure is visible rather than absent.

**Booleans are coerced.** `node:sqlite` rejects a JS boolean binding; `toSql()` converts.
This is the single most likely runtime bug in a SQLite layer and it is handled in one place.

**Why not an ORM or Postgres?** One writer, one tenant, ~200 lines of SQL. An ORM would add
a dependency and hide the queries; Postgres would add infrastructure the task explicitly
says to avoid. The trade-off is documented in `docs/assessment-notes.md`.

---

## 7. Failure handling

Every external boundary has a typed failure and a user-visible consequence.

| Failure | Detected by | Response |
|---|---|---|
| Feed down | per-source `Promise.allSettled` | source reported `error`, run continues |
| Feed returns HTML | `looksLikeFeed` | `FeedParseError`, reported per source |
| LLM not configured | `readLlmConfig` | `503 LLM_NOT_CONFIGURED` with exact missing vars |
| LLM bad JSON | `extractJson` + schema | one repair attempt, then typed error |
| n8n unreachable | `fetch` rejection | `502 N8N_UNAVAILABLE` |
| n8n timeout | `AbortController` | `504 N8N_TIMEOUT` |
| n8n returns `ok:false` | `parseMp02Body` | upstream error code surfaced verbatim |
| n8n returns HTML | `parseMp02Body` | `502` + raw body stored for diagnosis |
| Approving blocked content | server check in the review route | `409 BLOCKED_BY_VALIDATION` |

The last one is enforced **server-side**, not in the UI. The UI is not a security boundary.

---

## 8. Security posture

- The LLM API key and the n8n webhook URL are read from `process.env` on the server only.
  Neither is stored in the database, returned by `/api/settings`, or reachable from the
  browser bundle.
- The n8n webhook is HMAC-signed with `N8N_WEBHOOK_SECRET` when configured.
- `.env.local` is git-ignored; `.env.example` contains placeholders only.
- The client imports `lib/types.ts` with `import type` plus the plain label maps. Zod
  schemas are server-only, so the validation library does not ship to the browser.
- `HTTP_URL_SCHEMA` rejects `javascript:`, `data:` and `mailto:` before any URL reaches an
  `href`.

---

## 9. Known limits

1. **SQLite needs a persistent disk.** Deploying to a serverless platform with an
   ephemeral filesystem will lose data. This is a Node-server application.
2. **`node:sqlite` is experimental.** Pinned Node version; all access is confined to
   `lib/db.ts`, so swapping to `better-sqlite3` touches one file.
3. **Aggregator articles are metadata-only.** The body is genuinely unavailable through
   the Google News redirect. Analysis on those items is explicitly scoped to the headline.
4. **MP-03 scheduled runs are invisible to the app.** A weekly run has no incoming HTTP
   request, so no `workflow_runs` row is created. `/settings` says so rather than
   fabricating a status.
5. **Categorisation is lexical.** It will miss an article that discusses affordability
   without using any of the vocabulary. The failure is a missed article, never a wrong
   fact.
