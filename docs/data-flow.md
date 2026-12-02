# MarketPulse — Data Flow

Every arrow below is a real boundary with a validated shape. Where a boundary is
untrusted, the validator is named.

---

## 1. Collection flow

```
/settings ──► POST /api/sources
                 │  Zod: { publisher, feedUrl, credibility }
                 │  Server fetches the feed ONCE and parses it.
                 │  A feed that does not parse is rejected: 400 INVALID_REQUEST.
                 ▼
              sources table
```

```
POST /api/news/collect
   │
   │  reads active sources + freshness window from settings
   ▼
collectNews()                                    lib/news/collect.ts
   │  Promise.allSettled over every feed — one failure cannot sink the run
   │  per-feed 20s AbortController timeout
   ▼
parseFeed(body)                                  lib/news/parse.ts
   │  throws FeedParseError on HTML/empty
   │  → RawFeedItem[] (title, link, description, pubDate, sourceName)
   ▼
parseFeedDate(pubDate)
   │  RFC 822 and ISO 8601
   │  null when unparseable — never invents a date
   ▼
date filter
   │  drop if effective time < now − freshnessWindowDays
   │  undated items fall back to retrieval time
   ▼
categorise({title, description})                 lib/news/categorize.ts
   │  deterministic, lexical, no LLM
   │  → { category, relevanceScore 0–100, isRelevant }
   │  drop when !isRelevant or score < minRelevanceScore
   ▼
dedupeBatch()                                    lib/news/dedupe.ts
   │  pass 1: canonical-URL hash (strips utm_*, fbclid, fragments, www)
   │  pass 2: title similarity ≥ 0.82 across different URLs
   │  keeps the more credible copy when merging
   ▼
rank: relevance DESC, then recency DESC
   │
   ▼
upsertNewsItems()                                lib/repo.ts
   │  unique on dedupe_hash → INSERT or UPDATE
   ▼
news_items table
```

Response: real counts (`fetched`, `afterDedupe`, `duplicatesRemoved`, `inserted`,
`updated`) plus a per-source report including the error message for each failed feed.

---

## 2. Generation flow

```
/studio ──► POST /api/generate
              │  Zod (strict): { newsItemId?, objective, format, tone, freshnessWindowDays? }
              ▼
           startRun()  ──► workflow_runs (status='running')      ← BEFORE the external call
              │
              ├── N8N_MARKETPULSE_WEBHOOK_URL set?
              │
              ├── YES ──► callN8nWorkflow()                    lib/n8n/client.ts
              │              │  body = Mp02Request (Zod-validated)
              │              │  header = HMAC-SHA256 if a secret is configured
              │              │  3 failure modes handled separately:
              │              │    transport → N8nTransportError → 502
              │              │    timeout   → N8nTimeoutError   → 504
              │              │    bad body  → N8nResponseError  → 502 (+ raw stored)
              │              ▼
              │           parseMp02Body()      ← the ONLY way to read n8n output
              │              │  strict envelope, lenient nested objects
              │              │  HTML error page → structured failure, not a throw
              │              ▼
              │           Mp02Success
              │
              └── NO ──► runLocalPipeline()                    lib/pipeline/run.ts
                             │  same stages as MP-01:
                             │  collect → analyse → generate → validate
                             │  returns the same Mp02Success shape
                             ▼
                          Mp02Success  (executionId: null — never faked)
              │
              ▼
           persistAndRespond()
              │  upsert news items the pipeline returned
              │  saveGeneratedContent() in ONE transaction:
              │     INSERT generated_content
              │     INSERT content_reviews (reviewer='ai', full validation)
              │     status = 'needs-review' if blockingIssues, else 'draft'
              │  finishRun(status, duration, executionId)
              ▼
           { runId, contentId, validation, usedLocalPipeline }
```

`usedLocalPipeline` is returned so the UI states which path actually ran.

---

## 3. Review flow

```
/review?id=... ──► GET /api/content/:id
                     │  content + latest AI validation + full review timeline
                     ▼
                  inline edit ──► PATCH /api/content/:id
                     │  Zod (strict) on the 8 editable fields
                     │  hashtags stored without '#'
                     ▼
                  decision ──► POST /api/content/:id/review
                     │  Zod: { decision, note? }
                     │
                     │  SERVER-SIDE GATE:
                     │  if decision === 'approved'
                     │    and latest AI validation has blockingIssues
                     │    → 409 BLOCKED_BY_VALIDATION, nothing written
                     │
                     ▼
                  transaction:
                     INSERT content_reviews (reviewer='human', decision)
                     UPDATE generated_content.status
```

The gate is enforced on the server because a client can send any request it likes.

---

## 4. Validation flow (inside the pipeline)

```
article + verified facts + generated post
        │
        ▼
validateContent()                                lib/ai/validate.ts
        │
        ├── model: 8 checks + warnings + unsupportedClaims + verdict
        │
        ├── deterministic checks (run regardless of the model):
        │     numbers in the post absent from the source → unsupportedClaims
        │     banned marketing phrases                  → warnings
        │     personalised-advice patterns              → warnings
        │     article older than the window             → warnings
        │     missing attribution                       → warning + factualGrounding ≤ 55
        │
        ├── reconcileValidation():
        │     blockingIssues = unsupportedClaims.length > 0
        │                    OR factualGrounding < 60
        │                    OR model said blocking
        │     approvalRecommendation = the STRICTER of derived vs model
        │
        ▼
ContentValidation  → stored in content_reviews
```

---

## 5. Trust boundaries

| Boundary | Direction | Validated by | Trust |
|---|---|---|---|
| Browser → API | in | Zod per route, `.strict()` | untrusted |
| API → SQLite | in | typed repo functions, `toSql()` | trusted |
| API → n8n | out | `Mp02RequestSchema` | trusted |
| n8n → API | in | `parseMp02Body` + `.strict()` envelope | **untrusted** |
| API → LLM | out | config validation | trusted |
| LLM → API | in | schema + shape coercion + repair + deterministic checks | **untrusted** |
| API → feeds | out | URL scheme check | trusted |
| feeds → API | in | `parseFeed` + `looksLikeFeed` | **untrusted** |

The three untrusted inbound boundaries are the whole security story: a hostile or broken
feed, a broken workflow, and a model that invents facts.
