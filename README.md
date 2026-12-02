# MarketPulse

An AI-powered property-news intelligence and Instagram content workbench for the
Indonesian property market.

MarketPulse collects recent Indonesian property news, judges what actually matters to
first-time home buyers, turns one story into a structured Instagram content package, and
then tries to prove that package is factually safe before a human publishes it. Every
claim the system makes is traceable to a source, or explicitly labelled as interpretation.

> **Portfolio project.** MarketPulse is not an official Rumah123 product and is not
> connected to Rumah123 internal systems. It is an independent assessment build.

---

## The problem

A property marketing team needs to keep up with the market, decide which developments are
worth talking about, understand what they mean for buyers, and turn that into credible
social content. In practice that is six disconnected activities done by hand: monitoring
news, screening for relevance, interpreting it, picking an angle, writing the post, and
fact-checking it.

The audience is specific: Indonesian first-time buyers aged roughly 23 to 30, young
professionals who have just started earning and are learning what KPR means, what a down
payment really costs, and whether buying beats renting.

The risk in automating this is not that the UI looks wrong. It is that the post states a
mortgage rate no source ever published. Most of the engineering here exists to make that
failure hard.

---

## What it does

| Surface | What it actually does |
|---|---|
| **Dashboard** `/` | Real totals (collected, relevant, generated, awaiting review), category distribution, recent workflow runs, latest content, per-source health. One collection button that runs the real fetch. |
| **News intelligence** `/news` | Every collected article with publisher, date, category, relevance score, source link and verification status. Search and category filter hit the API. |
| **Content studio** `/studio` | Pick an article (or let the pipeline choose), set objective, format and tone, generate. Shows which engine served the run: n8n or the local pipeline. |
| **Content review** `/review` | Hook, caption, carousel, CTA, hashtags, source citation, the eight editorial scores, unsupported claims, warnings, suggested corrections. Copy is editable; approval is a real server-checked decision. |
| **Content library** `/library` | Persisted packages with search, status filter, counts, detail, and delete behind a confirmation dialog. |
| **Settings** `/settings` | Feed registry (each feed is verified before it saves), freshness window, relevance threshold, content defaults, model settings, and read-only integration status. |

Nothing publishes to Instagram. Publication is deliberately out of scope.

---

## Architecture

```
Browser (React 19, App Router) - no secrets, same-origin /api/* only
        |
Next.js server
  app/api/*            validate -> call -> persist
  lib/repo.ts          all SQL
  lib/news/*           collect -> parse -> categorise -> dedupe -> rank
  lib/ai/*             analyse . generate . validate  (prompt-driven)
  lib/pipeline/run.ts  local implementation of MP-01
  lib/n8n/client.ts    signed webhook, three distinct failure modes
        |                              |
   SQLite (file)                n8n Cloud (MP-01/02/03)
```

### The pipeline exists twice, on purpose

`lib/pipeline/run.ts` performs the same stages as n8n workflow MP-01. This is deliberate:

- **Fallback.** Without an n8n webhook configured, the product still works end to end.
- **Reference.** The n8n workflow is checked against a known-good implementation.
- **One shape.** Both return `Mp02Success`, so downstream code has a single path.

The API reports which path served the request (`usedLocalPipeline`), so the UI never
implies n8n did work it did not.

Full detail: [`docs/architecture.md`](docs/architecture.md),
[`docs/data-flow.md`](docs/data-flow.md), [`docs/api-contract.md`](docs/api-contract.md).

---

## Stack

- **Next.js 16** App Router, **React 19**, **TypeScript** (strict)
- **Tailwind CSS v4** with a token-based design system in `app/globals.css`
- **Zod** at every boundary that accepts untrusted input
- **`node:sqlite`**: Node's built-in SQLite, no native dependency, no build step
- **Vitest** for unit and live integration tests
- **n8n Cloud** for the automation layer

---

## Run it locally

```bash
npm install
cp .env.example .env.local     # then fill in the values you need
npm run dev                    # http://localhost:3000
```

The app runs without any credentials in a degraded but honest state: you can collect news
and browse the interface, and generation will tell you exactly which variable is missing.

For a production build:

```bash
npm run build
npm start
```

---

## Environment variables

Copy `.env.example` to `.env.local`. Never commit `.env.local`.

| Variable | Required | Purpose |
|---|---|---|
| `N8N_MARKETPULSE_WEBHOOK_URL` | No | Production webhook URL of MP-02. When empty, the local pipeline runs instead. |
| `N8N_WEBHOOK_SECRET` | No | Shared secret, sent as an HMAC-SHA256 signature header. Must match the n8n workflow. |
| `N8N_TIMEOUT_MS` | No | Webhook timeout. Default `120000`. |
| `LLM_BASE_URL` | For generation | Any [OI]-compatible chat-completions base URL. |
| `LLM_MODEL` | For generation | Model name. Configuration, never hardcoded in logic. |
| `LLM_API_KEY` | For generation | Provider key. **Server-only.** |
| `LLM_TEMPERATURE` | No | Default `0.7`. |
| `LLM_MAX_TOKENS` | No | Default `4000`. |
| `MARKETPULSE_DB_PATH` | No | SQLite location. Defaults to `./data/marketpulse.db`. |
| `NEWS_FRESHNESS_DAYS` | No | Seed value for the freshness window. Default `30`. |

The LLM API key and the n8n webhook URL are read from `process.env` on the server only.
Neither is stored in the database, returned by `/api/settings`, or reachable from the
browser bundle.

---

## n8n automation

Three workflows, documented in [`docs/setup-n8n.md`](docs/setup-n8n.md):

| Workflow | Purpose | State |
|---|---|---|
| **MP-01** Core News-to-Content Pipeline | The actual collect, analyse, generate, validate pipeline | Created in n8n Cloud |
| **MP-02** MarketPulse Generation API | Webhook the Next.js server calls; wraps MP-01 | See `docs/setup-n8n.md` |
| **MP-03** Weekly Property Content Scheduler | Monday 08:00 Asia/Jakarta, calls MP-01 | **Inactive by design** |

MP-03 is created inactive and must be enabled in n8n after a reviewed test run. The app
never activates it.

The application does not require n8n. With no webhook configured it runs the identical
pipeline in-process and reports that it did so.

---

## AI provider

Three prompts live in `prompts/` as Markdown, because they are the product's behaviour and
should be reviewable:

| File | Stage | Output |
|---|---|---|
| `prompts/news-analysis.md` | Market insight | Seven sections: development, verified facts, audience implications, practical questions, opportunity, angle, limitations |
| `prompts/instagram-generation.md` | Content generation | Title, angle, insight, hook, caption, 5 to 7 slides, CTA, hashtags, sources |
| `prompts/content-validation.md` | Quality validation | Eight checks, warnings, unsupported claims, corrections, verdict |

Output is schema-validated. A malformed response gets exactly one repair round with the
validation errors fed back; a second failure is fatal. Deterministic checks then run
regardless of the model's own verdict: numbers in the post that appear nowhere in the
source, banned marketing phrases, personalised financial advice, staleness, and missing
attribution. The approval gate keeps whichever verdict is **stricter**.

---

## Testing

```bash
npm run typecheck    # tsc --noEmit
npm run lint         # eslint
npm test             # offline unit + integration tests, network fully stubbed
npm run test:live    # hits REAL feeds and the REAL model (slow, costs tokens)
npm run build        # production build
```

`npm test` is hermetic and runs without credentials. `npm run test:live` is the opposite:
it fetches live Indonesian publishers and calls the configured provider, and will fail if
either is unavailable. That distinction is intentional: a fixture proves the code handles
a known shape, not that the feeds still work.

Detail: [`docs/testing.md`](docs/testing.md).

---

## Known limitations

These are real and documented rather than hidden:

1. **Aggregator dependency.** Google News supplies most property-specific volume, and its
   URLs are opaque redirects that cannot be resolved to the publisher's page. Those items
   are marked `metadata-only`, so analysis is necessarily scoped to the headline.
2. **Lexical categorisation.** Weighted term lists will miss an article about affordability
   that never uses the vocabulary. The failure is a missed article, never a wrong fact.
3. **Deduplication is a heuristic.** Title similarity at 0.82 merges syndicated wire
   stories well; it will occasionally merge two distinct articles with formulaic headlines.
4. **`node:sqlite` is experimental.** It prints an `ExperimentalWarning`. All access is
   confined to `lib/db.ts`, so swapping it out is a one-file change.
5. **Single-writer SQLite.** Fine for one marketing team. Heavier concurrency would need
   Postgres, and this stack requires a Node server with a persistent disk, not a
   serverless platform with an ephemeral filesystem.
6. **The score is editorial judgement.** It is not a predicted engagement rate, reach
   estimate, or number of likes, and the product never presents it as one.
7. **MP-03 scheduled runs are invisible to the app.** A weekly run starts inside n8n, so no
   local run row is created. `/settings` says so rather than fabricating a status.

More, including what was verified and what was rejected:
[`docs/assessment-notes.md`](docs/assessment-notes.md).

---

## Project layout

```
app/                  routes and API handlers
  api/                health . news . news/collect . generate . content . review . sources . settings . dashboard
  news/ studio/ review/ library/ settings/
components/           one design system, one file per surface
lib/
  types.ts            single source of truth for every cross-boundary shape
  schema.sql          SQLite schema
  db.ts               connection + binding coercion
  repo.ts             all SQL
  news/               parse . categorize . dedupe . collect
  ai/                 llm . analyze . generate . validate . coerce
  pipeline/run.ts     local MP-01 equivalent
  n8n/client.ts       webhook client
prompts/              the three AI prompts, as Markdown
tests/                offline tests + tests/live/
docs/                 architecture . data-flow . api-contract . testing . assessment-notes . setup-n8n . workflow
n8n/workflows/        workflow exports
```
