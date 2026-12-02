# The n8n workflows

Three workflows implement the automation layer. Each was read back from the instance after
creation; the ids, node counts and active states below are what the instance reports, not
what was intended.

| Workflow | ID | Nodes | Active |
|---|---|---|---|
| MP-01 Core News-to-Content Pipeline | `0iAl2S24GjZnFBFF` | 23 | no |
| MP-02 MarketPulse Generation API | `NLe5w7cUBw03avB7` | 11 | no |
| MP-03 Weekly Property Content Scheduler | `xnKzJs7Egw1CcLlK` | 8 | no |

All three honour the contracts in `lib/types.ts`. The relevant ones are
`Mp02RequestSchema` (what MP-02 accepts) and `Mp02SuccessSchema` / `Mp02ErrorSchema` (what
it returns). They are `.strict()`: every key is always present and no extras are allowed.

---

## MP-01 — Core News-to-Content Pipeline

**Trigger:** Execute Workflow Trigger (`Pipeline Request`). Called by MP-02 and MP-03.

**Stages**, in execution order:

| Node | Type | What it does |
|---|---|---|
| `Pipeline Request` | executeWorkflowTrigger | Receives the request object |
| `Resolve Request Defaults` | code | Fills freshness window, max items, relevance threshold and LLM config from the request or defaults |
| `Emit Configured Sources` | code | Turns the request's `sources[]` into one item per feed |
| `Collect All Articles` | code | Builds the fetch plan |
| `Fetch RSS Feed` | httpRequest | Fetches each feed (per-item) |
| `Parse RSS XML` | xml | Parses RSS/Atom into items |
| `Normalise And Score Articles` | code | Normalises fields, categorises, scores relevance 0–100 |
| `Filter And Deduplicate` | code | Drops stale, irrelevant and duplicate items |
| `Select Strongest Opportunity` | code | Ranks by relevance then recency and picks one |
| `Has Selected News?` | if | Guards the empty case |
| `Build Insight LLM Request` | code | Renders the analysis prompt from `prompts/news-analysis.md` |
| `Analyze Market Insight` | httpRequest | Calls `{{llmBaseUrl}}/chat/completions` |
| `Parse Insight JSON` | code | Validates the seven-section insight |
| `Insight Parsed OK?` | if | Guards a malformed insight |
| `Build Content LLM Request` | code | Renders the generation prompt |
| `Generate Instagram Content` | httpRequest | Calls the model again |
| `Parse Content JSON` | code | Validates the content package |
| `Content Parsed OK?` | if | Guards malformed content |
| `Validate Generated Content` | code | Applies the editorial checks |
| `Assemble Success Payload` | code | Emits a strict `Mp02Success` |
| `Assemble Error Payload` | code | Emits a strict `Mp02Error` |
| `Return Pipeline Result` | noOp | Terminal node |
| `Sticky Note` | stickyNote | Documents the credential requirement |

**Contract.** Emits `Mp02Success` on success and `Mp02Error` on failure. Both were read
from the node code, so MP-02 can pass the result through unchanged.

**Known state.** The two HTTP nodes reference `genericCredentialType` /
`httpTemplatedCustomAuth` with no credential attached. A real execution returned
`LLM_FAILED / analyse / "Credentials not found"`. See `docs/setup-n8n.md` for the one
manual step.

---

## MP-02 — MarketPulse Generation API

**Trigger:** Webhook, POST `marketpulse/generate`, `responseMode: responseNode`.

This is the only workflow the application calls. Everything else is internal.

| Node | Type | What it does |
|---|---|---|
| `MarketPulse Generation Webhook` | webhook | Receives the POST |
| `Validate Generation Request` | code | Checks the body against `Mp02Request`, including rejecting unknown keys |
| `Request Valid?` | if | Branches on the validation result |
| `Prepare Pipeline Request` | code | Normalises the request before passing it on |
| `Run MP-01 Pipeline` | executeWorkflow | Calls `0iAl2S24GjZnFBFF`, `onError: continueErrorOutput` |
| `Pipeline Returned Success?` | if | Distinguishes `ok:true` from `ok:false` |
| `Respond Generation Result` | respondToWebhook | 200 with the `Mp02Success` body |
| `Respond Pipeline Failure` | respondToWebhook | 422 with the `Mp02Error` body |
| `Respond Invalid Request` | respondToWebhook | 400 with an `Mp02Error` body |
| `Build Internal Error` | code | Builds the error shape for an unexpected throw |
| `Respond Internal Failure` | respondToWebhook | 500 with an `Mp02Error` body |

Every exit returns JSON with `Content-Type: application/json`. There is no path that
returns an HTML error page.

**Proven by real executions:**

- Execution **7** — an invalid body (no `objective`, empty `sources`) reached
  `Respond Invalid Request` and returned `objective must be one of: …`. The 400 branch works.
- Execution **9** — a valid body reached `Run MP-01 Pipeline`, MP-01 ran as execution 10,
  returned `{"ok":false,"requestId":"test-valid-002","executionId":"10","error":{"code":"LLM_FAILED","stage":"analyse","message":"… Credentials not found"}}`,
  and MP-02 returned that same JSON on the 422 exit. The failure path returns JSON.

**A bug found and fixed during testing.** The first validator used `new URL()`, which does
not exist in the n8n Code sandbox, so every valid `feedUrl` was rejected (execution 8).
Replaced with manual absolute-http(s) checking and re-tested in execution 9.

---

## MP-03 — Weekly Property Content Scheduler

**Trigger:** Schedule, cron `0 8 * * 1`, timezone `Asia/Jakarta`. Monday 08:00.

**Settings read back from the instance:** `timezone: "Asia/Jakarta"`,
`executionTimeout: 600`, `saveDataSuccessExecution: "all"`,
`saveDataErrorExecution: "all"` — so execution history is preserved for both outcomes.

| Node | Type | What it does |
|---|---|---|
| Schedule trigger | scheduleTrigger | Fires Monday 08:00 Asia/Jakarta |
| `Configured Sources` | set | The single editable place for feeds, settings and the LLM endpoint |
| `Build Weekly Request` | code | Builds an `Mp02Request`, throwing a clear error if no sources are configured |
| `Run MP-01 Weekly Pipeline` | executeWorkflow | Calls MP-01, `onError: continueErrorOutput` |
| `Pipeline Succeeded?` | if | Branches on the result |
| `Log Weekly Success` | code | Records the outcome |
| `Report Weekly Failure` | code | Records the failure with its stage |
| `Weekly Run Finished` | noOp | Terminal node |

**Active: no.** It is created inactive and must stay that way until you have reviewed
`Configured Sources` and confirmed the schedule. The application never activates it.

It does not publish to Instagram. Nothing in this project does.

**A limitation worth knowing.** A scheduled run starts inside n8n, so no HTTP request
reaches the application and no `workflow_runs` row is created. `/settings` says so rather
than showing a fabricated status. The history lives in n8n's execution log.

---

## How the three fit together

```
Next.js  POST /api/generate
             │
             ├─ N8N_MARKETPULSE_WEBHOOK_URL set ──► MP-02 (webhook)
             │                                          │
             │                                          └─► MP-01 ──► JSON
             │
             └─ not set ──► lib/pipeline/run.ts (same stages, in-process)

n8n cron (Monday 08:00 Asia/Jakarta) ──► MP-03 ──► MP-01
```

The local pipeline and MP-01 implement the same stages and return the same shape. The API
reports which path ran, so the interface never implies n8n did work it did not do.

## Exports

`n8n/workflows/` holds one JSON per workflow. They are reads from the live instance,
normalised for import: read-only API fields were stripped and `active` was forced to
`false`. Node counts match the instance. No secret appears in any of them — the only
`Authorization` and `Bearer` strings are the header-template text inside a sticky note.
