# MarketPulse — Testing

## How to run everything

```bash
npm install
npm run typecheck     # tsc --noEmit
npm run lint          # eslint
npm test              # vitest run (unit + integration, offline)
npm run test:live     # vitest against REAL feeds and the REAL AI provider
npm run build         # next build (production)
```

`npm test` is hermetic: every network call is stubbed, so it runs in CI without keys.
`npm run test:live` is the opposite — it hits real Indonesian publishers and the real
model, and will fail if the network or provider is down. That distinction is deliberate:
a fixture proves the code handles a known shape, not that the feeds still work.

---

## Unit tests (offline)

| File | Covers |
|---|---|
| `tests/parse.test.ts` | RSS 2.0, Atom, CDATA, HTML entities, aggregator `<source>`, HTML error page, empty body, date parsing, implausible-date rejection |
| `tests/categorize.test.ts` | all four desks, irrelevant articles, the "tanah in a roadworks story" false positive, determinism, score bounds |
| `tests/dedupe.test.ts` | tracking-parameter stripping, fragment/trailing-slash removal, www normalisation, hash stability, title similarity, credibility-based merge |
| `tests/collect.test.ts` | end-to-end collection against stubbed feeds: freshness window, relevance filter, per-source failure isolation, HTML-instead-of-feed, undated items, aggregator attribution, cross-feed dedupe, ranking order, `maxItems` |
| `tests/validation.test.ts` | hashtag normalisation, validation gates, `reconcileValidation` overriding an over-generous model, `parseMp02Body` rejecting HTML / extra keys / dangling ids / missing keys |

### The cases that actually matter

These were written because they are the ways this system fails in reality:

- **A feed returns an HTML error page with a 200 status.** `looksLikeFeed` catches it; the
  source is reported as an error and the run continues.
- **One feed is down.** `Promise.allSettled` isolates it. The other sources still produce
  news.
- **The same story from two publishers.** Title similarity merges them and keeps the more
  credible copy, so an aggregator never outranks the original.
- **An article with no date.** It is kept but `publishedAt` stays `null` — the code does
  not launder a missing date into a fake one.
- **A model that approves its own unsupported claims.** `reconcileValidation` overrides it.
- **n8n returns an HTML 502 page.** `parseMp02Body` returns a structured failure with the
  raw body preserved, instead of throwing inside the route.

---

## Live integration test

`tests/live/pipeline.live.test.ts` runs the full pipeline against production sources and
the configured provider:

1. Every configured feed returns a parseable document with at least one item.
2. Collection produces relevant items from multiple publishers.
3. Analysis returns verified facts and at least one limitation.
4. Generation returns 5–7 carousel slides, hashtags, and a source that matches the real
   article URL.
5. Validation returns a score in range, and the gate is internally consistent
   (`blockingIssues` can never pair with `approve`).

It logs the real per-source outcome, the selected article, the hook, the slides and the
scores. Those logs are the evidence quoted in `docs/assessment-notes.md`.

---

## Manual / browser testing

The app is exercised through Playwright MCP on Microsoft Edge against a real local server.
See the browser-test section of `docs/assessment-notes.md` for what was actually walked
through and what was observed.

---

## What is deliberately not tested automatically

- **Instagram publication.** The product does not publish; there is nothing to test.
- **MP-03 scheduled execution.** Activating a weekly cron during testing would be a side
  effect on the user's account. The workflow is created inactive and verified by read-back.
- **Real Instagram engagement.** The validation score is an editorial assessment. It is not
  a predicted engagement rate and nothing here treats it as one.
