-- MarketPulse — SQLite schema (node:sqlite, STRICT tables)
-- Applied once at boot. Every statement is idempotent.

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;

-- ---------------------------------------------------------------------------
-- 1. sources — the feed registry edited on /settings, sent to MP-02 per request
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sources (
  id          TEXT    PRIMARY KEY,
  publisher   TEXT    NOT NULL,
  feed_url    TEXT    NOT NULL,
  url_host    TEXT    NOT NULL,
  credibility TEXT    NOT NULL CHECK (credibility IN ('official','major-publisher','aggregator-discovered')),
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at  TEXT    NOT NULL,
  updated_at  TEXT    NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_sources_feed_url ON sources (feed_url);

-- ---------------------------------------------------------------------------
-- 2. news_items
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS news_items (
  id                   TEXT    PRIMARY KEY,
  source_id            TEXT    REFERENCES sources(id) ON DELETE SET NULL,
  title                TEXT    NOT NULL,
  publisher            TEXT    NOT NULL,
  url                  TEXT    NOT NULL,
  url_host             TEXT    NOT NULL,
  published_at         TEXT,
  retrieved_at         TEXT    NOT NULL,
  description          TEXT    NOT NULL DEFAULT '',
  category             TEXT    NOT NULL CHECK (category IN (
                         'kpr-financing',
                         'property-prices-affordability',
                         'government-housing-policy',
                         'residential-housing-trends')),
  credibility          TEXT    NOT NULL CHECK (credibility IN ('official','major-publisher','aggregator-discovered')),
  relevance_score      INTEGER NOT NULL CHECK (relevance_score BETWEEN 0 AND 100),
  accessibility_status TEXT    NOT NULL CHECK (accessibility_status IN ('full','metadata-only','inaccessible')),
  facts                TEXT    NOT NULL DEFAULT '[]' CHECK (json_valid(facts)),
  is_relevant          INTEGER NOT NULL DEFAULT 0 CHECK (is_relevant IN (0,1)),
  dedupe_hash          TEXT    NOT NULL,
  created_at           TEXT    NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_news_items_dedupe_hash ON news_items (dedupe_hash);
CREATE INDEX IF NOT EXISTS ix_news_items_relevant_published
  ON news_items (published_at DESC) WHERE is_relevant = 1;
CREATE INDEX IF NOT EXISTS ix_news_items_category_relevant_published
  ON news_items (category, published_at DESC) WHERE is_relevant = 1;
CREATE INDEX IF NOT EXISTS ix_news_items_relevance
  ON news_items (relevance_score DESC) WHERE is_relevant = 1;
CREATE INDEX IF NOT EXISTS ix_news_items_source ON news_items (source_id);

-- ---------------------------------------------------------------------------
-- 3. workflow_runs — one row per generation attempt, written BEFORE the call
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS workflow_runs (
  id               TEXT    PRIMARY KEY,
  request_id       TEXT,
  workflow         TEXT    NOT NULL CHECK (workflow IN ('MP-01','MP-02','MP-03')),
  trigger          TEXT    NOT NULL CHECK (trigger IN ('manual','webhook','schedule')),
  status           TEXT    NOT NULL CHECK (status IN ('running','success','error','timeout')),
  n8n_execution_id TEXT,
  request_payload  TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(request_payload)),
  response_payload TEXT    CHECK (response_payload IS NULL OR json_valid(response_payload)),
  news_item_count  INTEGER NOT NULL DEFAULT 0 CHECK (news_item_count >= 0),
  duration_ms      INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
  error_code       TEXT,
  error_stage      TEXT,
  error_message    TEXT,
  started_at       TEXT    NOT NULL,
  finished_at      TEXT
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_workflow_runs_request_id ON workflow_runs (request_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_workflow_runs_execution_id
  ON workflow_runs (n8n_execution_id) WHERE n8n_execution_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_workflow_runs_started_at ON workflow_runs (started_at DESC);
CREATE INDEX IF NOT EXISTS ix_workflow_runs_status ON workflow_runs (status, started_at DESC);

-- ---------------------------------------------------------------------------
-- 4. generated_content
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS generated_content (
  id               TEXT    PRIMARY KEY,
  news_item_id     TEXT    NOT NULL REFERENCES news_items(id) ON DELETE RESTRICT,
  workflow_run_id  TEXT    REFERENCES workflow_runs(id) ON DELETE SET NULL,
  objective        TEXT    NOT NULL CHECK (objective IN ('education','awareness','engagement','myth-vs-fact','practical-guidance','market-insight')),
  format           TEXT    NOT NULL CHECK (format IN ('single-image','carousel','educational-caption')),
  tone             TEXT    NOT NULL CHECK (tone IN ('educational','conversational','authoritative','reassuring','plain-spoken')),
  content_title    TEXT    NOT NULL,
  angle            TEXT    NOT NULL,
  audience_insight TEXT    NOT NULL,
  hook             TEXT    NOT NULL,
  caption          TEXT    NOT NULL,
  carousel         TEXT    NOT NULL CHECK (json_valid(carousel)),
  cta              TEXT    NOT NULL,
  hashtags         TEXT    NOT NULL CHECK (json_valid(hashtags)),
  sources          TEXT    NOT NULL CHECK (json_valid(sources)),
  insight          TEXT    NOT NULL CHECK (json_valid(insight)),
  status           TEXT    NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','needs-review','approved','rejected')),
  llm_model        TEXT    NOT NULL,
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS ix_generated_content_status_created
  ON generated_content (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_generated_content_news_item
  ON generated_content (news_item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_generated_content_run ON generated_content (workflow_run_id);

-- ---------------------------------------------------------------------------
-- 5. content_reviews — append-only log: AI validations AND human decisions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS content_reviews (
  id                      TEXT    PRIMARY KEY,
  content_id              TEXT    NOT NULL REFERENCES generated_content(id) ON DELETE CASCADE,
  reviewer                TEXT    NOT NULL CHECK (reviewer IN ('ai','human')),
  validation              TEXT    CHECK (validation IS NULL OR json_valid(validation)),
  overall_score           INTEGER CHECK (overall_score IS NULL OR overall_score BETWEEN 0 AND 100),
  factual_grounding_score INTEGER CHECK (factual_grounding_score IS NULL OR factual_grounding_score BETWEEN 0 AND 100),
  approval_recommendation TEXT    CHECK (approval_recommendation IS NULL OR approval_recommendation IN ('approve','needs-revision','reject')),
  blocking_issues         INTEGER CHECK (blocking_issues IS NULL OR blocking_issues IN (0,1)),
  decision                TEXT    CHECK (decision IS NULL OR decision IN ('approved','changes-requested','rejected')),
  reviewer_note           TEXT,
  created_at              TEXT    NOT NULL,
  CHECK (reviewer <> 'ai' OR (
    validation IS NOT NULL
    AND overall_score IS NOT NULL
    AND factual_grounding_score IS NOT NULL
    AND approval_recommendation IS NOT NULL
    AND blocking_issues IS NOT NULL
  )),
  CHECK (reviewer <> 'human' OR decision IS NOT NULL)
) STRICT;

CREATE INDEX IF NOT EXISTS ix_content_reviews_content_created
  ON content_reviews (content_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_content_reviews_blocking
  ON content_reviews (created_at DESC) WHERE blocking_issues = 1;

-- ---------------------------------------------------------------------------
-- 6. settings — exactly one row, typed columns
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settings (
  id                    INTEGER PRIMARY KEY CHECK (id = 1),
  freshness_window_days INTEGER NOT NULL DEFAULT 30  CHECK (freshness_window_days BETWEEN 1 AND 365),
  min_relevance_score   INTEGER NOT NULL DEFAULT 60  CHECK (min_relevance_score BETWEEN 0 AND 100),
  max_items_per_run     INTEGER NOT NULL DEFAULT 12  CHECK (max_items_per_run BETWEEN 1 AND 50),
  default_objective     TEXT    NOT NULL DEFAULT 'education'      CHECK (default_objective IN ('education','awareness','engagement','myth-vs-fact','practical-guidance','market-insight')),
  default_format        TEXT    NOT NULL DEFAULT 'carousel'       CHECK (default_format IN ('single-image','carousel','educational-caption')),
  default_tone          TEXT    NOT NULL DEFAULT 'conversational' CHECK (default_tone IN ('educational','conversational','authoritative','reassuring','plain-spoken')),
  llm_base_url          TEXT    NOT NULL DEFAULT '',
  llm_model             TEXT    NOT NULL DEFAULT '',
  llm_temperature       REAL    NOT NULL DEFAULT 0.4 CHECK (llm_temperature >= 0 AND llm_temperature <= 2),
  llm_max_tokens        INTEGER NOT NULL DEFAULT 2000 CHECK (llm_max_tokens BETWEEN 256 AND 32000),
  brand_guidelines      TEXT    NOT NULL DEFAULT '',
  updated_at            TEXT    NOT NULL
) STRICT;
