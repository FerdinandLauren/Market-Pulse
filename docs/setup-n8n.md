# Setting up the n8n automation

MarketPulse runs the pipeline in two places: inside n8n Cloud (workflows MP-01 to MP-03)
and in-process in `lib/pipeline/run.ts`. The application works without n8n, so this setup
is optional. When it is configured, the server calls MP-02 instead of running the pipeline
itself and reports `usedLocalPipeline: false` in the response.

## What exists in the instance

Verified by reading each workflow back from the n8n instance on 2026-12-02.

| Workflow | ID | Node count | Active |
|---|---|---|---|
| MP-01 Core News-to-Content Pipeline | `0iAl2S24GjZnFBFF` | 23 | **no** |
| MP-02 MarketPulse Generation API | `NLe5w7cUBw03avB7` | 11 | **no** |
| MP-03 Weekly Property Content Scheduler | `xnKzJs7Egw1CcLlK` | 8 | **no** |

All three are inactive. Nothing fires until you activate MP-02 yourself.

## The one thing that must be done manually

**MP-01 cannot call the language model yet.** The instance has zero credentials, so its two
HTTP nodes have no credential attached. This was confirmed by a real execution:

```
execution 9/10 → {"ok":false,"code":"LLM_FAILED","stage":"analyse",
                  "message":"LLM request failed at the analyse stage: Credentials not found"}
```

To fix it:

1. In n8n, go to **Credentials → Add credential → Custom Auth** (n8n calls this
   `httpTemplatedCustomAuth`; it appears as *Custom Auth* in the picker).
2. Name it exactly **`MarketPulse LLM API`**.
3. Set the header template to:
   ```json
   {"Authorization": "Bearer {{api_key}}"}
   ```
4. Add a variable named `api_key` and paste your provider key as its value.
5. Save, then open MP-01 and attach that credential to both of these nodes:
   - `Analyze Market Insight`
   - `Generate Instagram Content`

The key lives in the credential. It is never written into workflow JSON, node parameters,
or the repository.

## Pointing the application at n8n

Add the **production** webhook URL to `.env.local`:

```
N8N_MARKETPULSE_WEBHOOK_URL=https://your-instance.app.n8n.cloud/webhook/marketpulse/generate
```

Then activate MP-02 in n8n. A webhook only serves on the `/webhook/` path once the workflow
is active; before that it is on `/webhook-test/` and only responds to a manual test.

Optionally set `N8N_WEBHOOK_SECRET` as well. See the signing note below first.

Restart the dev server after changing `.env.local`. `/api/health` will then report
`n8n.configured: true`.

## Activating the workflows

**MP-02** — activate it. It is the application's entry point, and its validation and
response branches are proven by real executions (see `docs/workflow.md`).

**MP-03** — **leave it inactive.** It runs a weekly cron (Monday 08:00 `Asia/Jakarta`).
Activate it only after you have reviewed its output on the canvas and confirmed the
`Configured Sources` node holds the feeds you want. The application never activates it.

MP-03 does not publish to Instagram. Nothing in this project publishes to Instagram.

## Known gap: the webhook signature is not enforced

`lib/n8n/client.ts` sends `x-marketpulse-signature`, an HMAC-SHA256 hex digest of the raw
request body keyed with `N8N_WEBHOOK_SECRET`. MP-02's webhook currently has
`authentication: none`.

n8n's static *Header Auth* credential cannot validate a per-request HMAC, and a secret must
not be placed in a node parameter. So the signature is **sent but not verified**. Options:

- **Leave it.** The webhook URL itself is effectively a bearer secret, and MP-02 only
  triggers a content generation. Acceptable for a portfolio deployment.
- **Enforce it properly.** Add a Code node immediately after the webhook that recomputes
  the HMAC over `$json.rawBody` using a credential-injected secret and compares. This
  requires MP-02 to be configured with `rawBody: true` on the webhook node.

If you set `N8N_WEBHOOK_SECRET` today, the header is sent and ignored. That is harmless but
worth knowing.

## Manual import (fallback)

If you would rather not use the MCP, import the exports by hand. They are real reads from
the live instance, normalised for import: read-only API fields (`scopes`, `canExecute`,
`publicationStatus`, `versionId`, `activeVersion`, `triggerCount`, timestamps,
`parentFolderId`) were stripped and `active` was forced to `false`.

1. n8n → **Workflows → Import from File**.
2. Import in this order:
   - `n8n/workflows/MP-01-core-news-content-pipeline.json`
   - `n8n/workflows/MP-03-weekly-scheduler.json`
   - `n8n/workflows/MP-02-generation-api.json` (references MP-01 by id)
3. Importing creates new ids. If MP-01's id changes, open MP-02 and MP-03 and re-point
   their `Execute Workflow` nodes at the new MP-01.
4. Create the `MarketPulse LLM API` credential as above and attach it.
5. Activate MP-02 only.

## Verifying the setup

Run a real generation from the application and check which path served it:

```bash
curl -X POST http://localhost:3000/api/generate \
  -H "Content-Type: application/json" \
  -d '{"objective":"education","format":"carousel","tone":"conversational"}'
```

`usedLocalPipeline: false` means n8n served it. `/api/workflow-runs` shows the run with its
n8n execution id. If the call fails, the stored `error_code` and `error_message` name the
stage; `LLM_FAILED` at `analyse` still means the credential is missing.

No secret appears in any file under `n8n/`. The only `Authorization` and `Bearer` strings
in the exports are the header-template text inside a sticky note.
