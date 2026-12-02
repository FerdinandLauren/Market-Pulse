# MarketPulse — Assessment Notes

This file is the honest engineering record: what was verified, what was assumed, what is
weak, and what I would do differently. It is written for a reviewer, not a user.

---

## 1. Scope statement

MarketPulse is a **portfolio and assessment project**. It is not an official Rumah123
product, it is not connected to Rumah123 internal systems, and nothing here should be read
as a claim of affiliation. The audience it serves — Indonesian first-time home buyers aged
23–30 — is described in `docs/architecture.md`.

---

## 2. End-to-end run, recorded

A real run against live feeds and the configured model, on 2026-12-02. Every number below
was read back from the running application, not reconstructed.

**Collection.** 7 feeds fetched, 405 to 460 items depending on the run, 47 to 55 relevant
after filtering and deduplication, from these publishers: detikProperti, ANTARA, Katadata,
CNN Indonesia, Republika, plus Google News discovery resolving to InvestorTrust, Bisnis.com,
Aktual.com, InfoPublik, Kementerian PKP, Kompas.com and SuaraGarut.

**Selected article.**

- detikProperti — *Ara Sentil Pengembang: Kuota 100 Ribu Rumah Subsidi Masih Nanggur!*
- https://www.detik.com/properti/berita/d-8771938/ara-sentil-pengembang-kuota-100-ribu-rumah-subsidi-masih-nganggur
- published 2026-11-27, accessibility `metadata-only` (honest: no body is fetched)

**Output.** A 6-slide carousel, hook, caption, CTA, 10 hashtags, source citation, in natural
Indonesian. Generation took 78 to 93 seconds because the pipeline calls the model three
times.

**Validation.** Score 94, verdict `approve`, zero unsupported claims, zero warnings.

| Check | Score |
|---|---|
| Factual grounding | 96 |
| Source consistency | 96 |
| Audience relevance | 94 |
| Readability | 90 |
| Hook strength | 92 |
| Clarity | 94 |
| CTA relevance | 92 |
| Brand suitability | 95 |

### The four defects this run exposed

The first attempt scored **68 and was rejected**, and it was right to be rejected — but for
the wrong reason. Four "unsupported claims" were not claims at all:

1. The citation's publication date (`27`), year (`2026`) and article id (`8771938`) were
   parsed as factual claims.
2. The feed wrote `350.000 unit`, the model wrote `350 ribu`; the thousands separator made
   them look like different quantities.
3. Later, the model wrote `350,000` where the feed wrote `350.000` — the same defect in the
   other separator.
4. A source sentence fragment that inherits its subject from the previous sentence was
   treated as a topic conflict.

Fixing those took the score from 68 to 76 to 88 to **94**. A grounding check that rejects
sound content is as damaging as one that passes a fabrication, because it teaches the
reviewer to ignore the warnings.

### A real integrity bug found while testing

`accessibilityStatus` returned `full` whenever the feed description exceeded 40 characters,
even though no article body is ever fetched. That label was letting the model assert things
about a body it had never seen, and the validator kept catching it — correctly. Everything is
now honestly `metadata-only`, and the model is told so. The score jumped as a result.

This is the most useful thing the project did: the validator caught the application's own
dishonesty, not just the model's.

### What the run still could not do

- **n8n did not serve it.** MP-01 cannot call the model until the `MarketPulse LLM API`
  credential exists. A real execution returned `LLM_FAILED / analyse / "Credentials not
  found"`. Every result above came from the local pipeline (`usedLocalPipeline: true`).
- **No article bodies.** All analysis is scoped to headline plus feed summary, and says so.

---

## 3. Source verification record

Every feed below was verified twice: an HTTP fetch confirming RSS/XML with items, and a
browser navigation through Playwright MCP on Edge confirming the same document renders as
a feed.

### Working feeds (in use)

| Publisher | Feed | Verified | Notes |
|---|---|---|---|
| detikProperti | `https://www.detik.com/properti/rss` | HTTP 200, `text/xml`, 100 items; browser-confirmed | Dedicated property desk — the highest-signal source available without a paywall |
| ANTARA | `https://www.antaranews.com/rss/ekonomi.xml` | HTTP 200, 20 items | National agency, economy desk |
| Katadata | `https://katadata.co.id/rss` | HTTP 200, 25 items | Business/data desk |
| CNN Indonesia | `https://www.cnnindonesia.com/ekonomi/rss` | HTTP 200, 100 items | Economy desk |
| Republika | `https://www.republika.co.id/rss/ekonomi` | HTTP 200, 15 items | Economy desk |
| Google News (properti) | `https://news.google.com/rss/search?q=properti+indonesia&hl=id&gl=ID&ceid=ID:id` | HTTP 200, 100 items | Aggregator — original publisher preserved from `<source>` |
| Google News (KPR) | `https://news.google.com/rss/search?q=KPR+rumah&hl=id&gl=ID&ceid=ID:id` | HTTP 200, 100 items | Aggregator |

### Rejected candidates (verified as NOT working)

Recorded because "we tried it and it failed" is more useful than silence.

| Candidate | Result |
|---|---|
| `antaranews.com/rss/properti.xml` | 404 |
| `kompas.com/rss/properti`, `/rss/ekonomi`, `/rss/indeks` | 404 — Kompas does not expose public category RSS |
| `kontan.co.id/rss`, `/rss/properti` | HTTP 200 but returns **HTML**, not a feed |
| `bisnis.com/rss` | 403 — blocks automated access |
| `cnbcindonesia.com/property/rss` | 404 |
| `bi.go.id/id/publikasi/rss` | HTTP 200 but HTML |
| `bps.go.id/rss` | 404 |
| `rumah123.com/rss/` | 410 Gone |
| `lamudi.co.id/rss/` | 401 |
| `99.co/indonesia/blog/feed/` | 404 |

**Consequence for the three-publisher requirement.** General business feeds carry very
little property news on any given day — an early probe of 40 recent items per feed found
almost none. The system therefore relies on one dedicated property desk plus aggregator
discovery to reach three or more independent publishers. In the live run, the kept set
spanned **six** publishers (InvestorTrust, detikProperti, Bisnis.com, Aktual.com,
Kementerian PKP, InfoPublik). The dependency on aggregator discovery is a real limitation,
documented rather than hidden.

### Paywall and access policy

No paywall is bypassed. Where a body cannot be read, the item is marked
`metadata-only` and the analysis prompt is explicitly instructed not to assert anything
beyond the headline.

---

## 4. The honest weak points

**1. Aggregator dependency.** Google News supplies most property-specific volume, and its
URLs are opaque redirects we cannot resolve to the publisher's page. Those items are
`metadata-only`, so the AI analysis is necessarily shallow. A production version would
resolve the redirect once and cache the real URL.

**2. Lexical categorisation.** Weighted term lists will miss an article about
affordability that never uses the word. The failure mode is a missed article, never a
wrong fact, which is the right way round — but it is a recall problem.

**3. Deduplication is a heuristic.** Title similarity at 0.82 merges syndicated wire
stories well. It will occasionally merge two genuinely different articles that share a
formulaic headline. When it does, the more credible publisher survives.

**4. `node:sqlite` is experimental.** It prints an `ExperimentalWarning` and its API could
change in a Node minor. All access is confined to `lib/db.ts`, so replacing it is a
one-file change. The alternative — `better-sqlite3` — needs a native build, which is worse
for a reviewer who just wants to `npm install` and run.

**5. Single-writer SQLite.** Two concurrent generations rely on WAL plus
`busy_timeout=5000`. Under heavier load this would need Postgres. For one marketing team,
it is the correct amount of infrastructure.

**6. The validation score is editorial judgement.** It is not a predicted engagement rate
and the product never presents it as one. The prompt says so, the schema says so, and the
UI labels it "editorial quality".

---

## 5. Decisions I would defend

**Deriving epistemic labels instead of asking the model.** A model that hallucinates is
the last entity that should certify what is verified. One line of mapping table removes
the entire class of "the model labelled its own invention as a fact".

**Reconciling the approval verdict.** The model's verdict is kept only when it is stricter
than the derived one. Cost: the UI must show both the model's score and the effective
verdict. Benefit: a model cannot approve content that lists three unsupported claims.

**Deterministic numeric grounding.** Extracting numbers from the post and checking them
against the source catches the single most damaging hallucination type (a fabricated
interest rate or price) without depending on the model noticing it.

**Writing `workflow_runs` before the external call.** A crashed request leaves a visible
`running` row instead of no trace. Debugging "the button did nothing" becomes possible.

**Keeping prompts in Markdown.** They are the product's behaviour. In a string literal
they are unreviewable; in a file they are diffable and shareable with the n8n workflow.

---

## 6. What a reviewer should check first

1. `lib/types.ts` — especially `reconcileValidation` and `parseMp02Body`.
2. `lib/ai/validate.ts` — the deterministic checks that override the model.
3. `tests/collect.test.ts` — the failure cases, not the happy path.
4. `app/api/content/[id]/review/route.ts` — the server-side approval gate.
5. The n8n workflows read back from the instance, not the export files.

---

## 7. If I had another week

- Resolve aggregator redirects to real publisher URLs and cache them, so aggregator items
  become `full` accessibility instead of `metadata-only`.
- Add an embedding-based relevance score alongside the lexical one, and compare them.
- Store prompt version per generation, so a content item records exactly which prompt
  produced it.
- Add a per-source quality score from observed relevance, so a noisy feed demotes itself.
- Replace the single settings row with a migration path, rather than editing the schema.
