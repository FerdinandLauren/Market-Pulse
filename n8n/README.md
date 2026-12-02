# n8n workflows

Exports of the three workflows that live in n8n Cloud, plus the setup instructions.

| File | Workflow | Instance id | Nodes | Active |
|---|---|---|---|---|
| `workflows/MP-01-core-news-content-pipeline.json` | MP-01 Core News-to-Content Pipeline | `0iAl2S24GjZnFBFF` | 23 | no |
| `workflows/MP-02-generation-api.json` | MP-02 MarketPulse Generation API | `NLe5w7cUBw03avB7` | 11 | no |
| `workflows/MP-03-weekly-scheduler.json` | MP-03 Weekly Property Content Scheduler | `xnKzJs7Egw1CcLlK` | 8 | no |

## Read these

- **[`../docs/setup-n8n.md`](../docs/setup-n8n.md)** — the one manual step (creating the
  `MarketPulse LLM API` credential), pointing the app at MP-02, what to activate, and the
  manual import procedure.
- **[`../docs/workflow.md`](../docs/workflow.md)** — what each workflow does, node by node,
  with the real execution ids that proved each branch.

## Two things to know before importing

1. **These are reads from the live instance, normalised for import** — read-only API fields
   (`scopes`, `canExecute`, `publicationStatus`, `versionId`, `activeVersion`,
   `triggerCount`, timestamps, `parentFolderId`) were stripped and `active` was forced to
   `false`. Node counts match the instance.
2. **Importing creates new workflow ids.** MP-02 and MP-03 call MP-01 by id, so if MP-01's
   id changes, re-point their `Execute Workflow` nodes.

## No secrets

Nothing here contains a credential. The `MarketPulse LLM API` credential is created in n8n
and never appears in a file. The only `Authorization` and `Bearer` strings in the exports
are the header-template text inside a sticky note.
