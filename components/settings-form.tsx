"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  CONTENT_FORMATS,
  CONTENT_FORMAT_LABELS,
  CONTENT_OBJECTIVES,
  CONTENT_OBJECTIVE_LABELS,
  CONTENT_TONES,
  CONTENT_TONE_LABELS,
  NEWS_CREDIBILITY_LABELS,
  type ContentFormat,
  type ContentObjective,
  type ContentTone,
  type NewsCredibility,
} from "@/lib/types";
import { Panel, Pill } from "@/components/ui";

interface SettingsShape {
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
}

interface SourceRow {
  id: string;
  publisher: string;
  feedUrl: string;
  credibility: NewsCredibility;
  isActive: boolean;
}

const CREDIBILITY_TONE = {
  official: "ok",
  "major-publisher": "info",
  "aggregator-discovered": "neutral",
} as const;

export function SettingsForm({
  settings,
  sources,
  integrations,
}: {
  settings: SettingsShape;
  sources: SourceRow[];
  integrations: { llmConfigured: boolean; n8nConfigured: boolean; llmModel: string };
}) {
  const router = useRouter();

  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saved" | "error">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);

  const [newPublisher, setNewPublisher] = useState("");
  const [newFeedUrl, setNewFeedUrl] = useState("");
  const [newCredibility, setNewCredibility] =
    useState<NewsCredibility>("major-publisher");
  const [addingSource, setAddingSource] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [sourceNotice, setSourceNotice] = useState<string | null>(null);

  async function saveSettings() {
    setSaving(true);
    setSaveState("idle");
    setSaveError(null);

    try {
      const response = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          freshnessWindowDays: form.freshnessWindowDays,
          minRelevanceScore: form.minRelevanceScore,
          maxItemsPerRun: form.maxItemsPerRun,
          defaultObjective: form.defaultObjective,
          defaultFormat: form.defaultFormat,
          defaultTone: form.defaultTone,
          llmBaseUrl: form.llmBaseUrl,
          llmModel: form.llmModel,
          llmTemperature: form.llmTemperature,
          llmMaxTokens: form.llmMaxTokens,
          brandGuidelines: form.brandGuidelines,
        }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        throw new Error(body?.error?.message ?? `Save failed with HTTP ${response.status}`);
      }

      setSaveState("saved");
      router.refresh();
    } catch (cause) {
      setSaveState("error");
      setSaveError(cause instanceof Error ? cause.message : "Could not save settings");
    } finally {
      setSaving(false);
    }
  }

  async function addSource(event: React.FormEvent) {
    event.preventDefault();
    setAddingSource(true);
    setSourceError(null);
    setSourceNotice(null);

    try {
      const response = await fetch("/api/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          publisher: newPublisher.trim(),
          feedUrl: newFeedUrl.trim(),
          credibility: newCredibility,
        }),
      });

      const payload = (await response.json()) as
        | { ok: true; verifiedItemCount: number }
        | { error: { message: string } };

      if (!response.ok || "error" in payload) {
        setSourceError(
          "error" in payload ? payload.error.message : `Request failed with HTTP ${response.status}`,
        );
        return;
      }

      setSourceNotice(
        `Feed verified — ${payload.verifiedItemCount} item(s) parsed. Source saved.`,
      );
      setNewPublisher("");
      setNewFeedUrl("");
      router.refresh();
    } catch (cause) {
      setSourceError(cause instanceof Error ? cause.message : "Could not add the source");
    } finally {
      setAddingSource(false);
    }
  }

  async function toggleSource(source: SourceRow) {
    setSourceError(null);
    try {
      const response = await fetch(`/api/sources/${source.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !source.isActive }),
      });
      if (!response.ok) throw new Error(`Request failed with HTTP ${response.status}`);
      router.refresh();
    } catch (cause) {
      setSourceError(cause instanceof Error ? cause.message : "Could not update the source");
    }
  }

  async function removeSource(source: SourceRow) {
    setSourceError(null);
    try {
      const response = await fetch(`/api/sources/${source.id}`, { method: "DELETE" });
      if (!response.ok) throw new Error(`Request failed with HTTP ${response.status}`);
      router.refresh();
    } catch (cause) {
      setSourceError(cause instanceof Error ? cause.message : "Could not remove the source");
    }
  }

  return (
    <div className="pb-20">
      <header className="border-b border-line px-6 py-7 md:px-10 md:py-9">
        <h1 className="font-serif text-[28px] leading-tight tracking-tight text-ink md:text-[32px]">
          Settings
        </h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-muted">
          Sources, freshness, and generation defaults. Credentials are never shown here —
          the API key lives in the server environment.
        </p>
      </header>

      <div className="grid gap-8 px-6 py-8 md:px-10 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="space-y-8">
          {/* -------------------------------- Sources -------------------------------- */}
          <section>
            <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-ink uppercase">
              News sources
            </h2>
            <Panel className="overflow-hidden">
              <ul className="divide-y divide-line">
                {sources.map((source) => (
                  <li key={source.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-ink">{source.publisher}</span>
                        <Pill tone={CREDIBILITY_TONE[source.credibility]}>
                          {NEWS_CREDIBILITY_LABELS[source.credibility]}
                        </Pill>
                        {!source.isActive && <Pill tone="neutral">paused</Pill>}
                      </div>
                      <p className="mt-1 truncate text-xs text-ink-muted">{source.feedUrl}</p>
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <button
                        type="button"
                        onClick={() => void toggleSource(source)}
                        className="rounded-control border border-line px-2.5 py-1 text-xs text-ink-soft transition-colors hover:bg-surface-sunken"
                      >
                        {source.isActive ? "Pause" : "Resume"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeSource(source)}
                        className="rounded-control border border-line px-2.5 py-1 text-xs text-ink-muted transition-colors hover:border-danger hover:text-danger"
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </Panel>

            <form onSubmit={addSource} className="mt-4 space-y-3">
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
                <div>
                  <label
                    htmlFor="source-publisher"
                    className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
                  >
                    Publisher
                  </label>
                  <input
                    id="source-publisher"
                    required
                    value={newPublisher}
                    onChange={(event) => setNewPublisher(event.target.value)}
                    placeholder="e.g. detikProperti"
                    className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint"
                  />
                </div>
                <div>
                  <label
                    htmlFor="source-url"
                    className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
                  >
                    Feed URL
                  </label>
                  <input
                    id="source-url"
                    required
                    type="url"
                    value={newFeedUrl}
                    onChange={(event) => setNewFeedUrl(event.target.value)}
                    placeholder="https://…/rss"
                    className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint"
                  />
                </div>
                <div>
                  <label
                    htmlFor="source-credibility"
                    className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
                  >
                    Type
                  </label>
                  <select
                    id="source-credibility"
                    value={newCredibility}
                    onChange={(event) =>
                      setNewCredibility(event.target.value as NewsCredibility)
                    }
                    className="rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink"
                  >
                    <option value="official">Official</option>
                    <option value="major-publisher">Major publisher</option>
                    <option value="aggregator-discovered">Aggregator</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={addingSource}
                  className="rounded-control bg-accent px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
                >
                  {addingSource ? "Verifying feed…" : "Add and verify feed"}
                </button>
                <span className="text-xs text-ink-muted">
                  The feed is fetched and parsed before it is saved.
                </span>
              </div>

              <div aria-live="polite">
                {sourceError && (
                  <p role="alert" className="text-xs leading-relaxed text-danger">
                    {sourceError}
                  </p>
                )}
                {sourceNotice && <p className="text-xs leading-relaxed text-ok">{sourceNotice}</p>}
              </div>
            </form>
          </section>

          {/* -------------------------------- Pipeline -------------------------------- */}
          <section>
            <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-ink uppercase">
              Collection and filtering
            </h2>
            <Panel className="space-y-4 p-5">
              <NumberField
                id="freshness"
                label="Freshness window (days)"
                hint="Articles older than this are dropped before analysis."
                value={form.freshnessWindowDays}
                min={1}
                max={365}
                onChange={(value) => setForm({ ...form, freshnessWindowDays: value })}
              />
              <NumberField
                id="min-relevance"
                label="Minimum relevance score"
                hint="0–100. Lower keeps more articles; higher keeps only strong property matches."
                value={form.minRelevanceScore}
                min={0}
                max={100}
                onChange={(value) => setForm({ ...form, minRelevanceScore: value })}
              />
              <NumberField
                id="max-items"
                label="Max items per run"
                hint="Caps how many articles a single generation considers."
                value={form.maxItemsPerRun}
                min={1}
                max={50}
                onChange={(value) => setForm({ ...form, maxItemsPerRun: value })}
              />
            </Panel>
          </section>

          {/* -------------------------------- Defaults -------------------------------- */}
          <section>
            <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-ink uppercase">
              Content defaults
            </h2>
            <Panel className="grid gap-4 p-5 sm:grid-cols-3">
              <SelectField
                id="default-objective"
                label="Objective"
                value={form.defaultObjective}
                options={CONTENT_OBJECTIVES.map((value) => ({
                  value,
                  label: CONTENT_OBJECTIVE_LABELS[value],
                }))}
                onChange={(value) =>
                  setForm({ ...form, defaultObjective: value as ContentObjective })
                }
              />
              <SelectField
                id="default-format"
                label="Format"
                value={form.defaultFormat}
                options={CONTENT_FORMATS.map((value) => ({
                  value,
                  label: CONTENT_FORMAT_LABELS[value],
                }))}
                onChange={(value) => setForm({ ...form, defaultFormat: value as ContentFormat })}
              />
              <SelectField
                id="default-tone"
                label="Tone"
                value={form.defaultTone}
                options={CONTENT_TONES.map((value) => ({
                  value,
                  label: CONTENT_TONE_LABELS[value],
                }))}
                onChange={(value) => setForm({ ...form, defaultTone: value as ContentTone })}
              />
            </Panel>
          </section>

          {/* -------------------------------- Model -------------------------------- */}
          <section>
            <h2 className="mb-3 text-[13px] font-semibold tracking-wide text-ink uppercase">
              Model settings
            </h2>
            <Panel className="space-y-4 p-5">
              <TextField
                id="llm-base-url"
                label="Provider base URL"
                hint="Any OpenAI-compatible chat-completions endpoint."
                value={form.llmBaseUrl}
                placeholder="https://…/v1"
                onChange={(value) => setForm({ ...form, llmBaseUrl: value })}
              />
              <TextField
                id="llm-model"
                label="Model name"
                hint="Configuration, never hardcoded in business logic."
                value={form.llmModel}
                placeholder="provider/model-name"
                onChange={(value) => setForm({ ...form, llmModel: value })}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <NumberField
                  id="llm-temperature"
                  label="Temperature"
                  hint="0–2. Lower is more literal."
                  value={form.llmTemperature}
                  min={0}
                  max={2}
                  step={0.1}
                  onChange={(value) => setForm({ ...form, llmTemperature: value })}
                />
                <NumberField
                  id="llm-max-tokens"
                  label="Max output tokens"
                  value={form.llmMaxTokens}
                  min={256}
                  max={32000}
                  onChange={(value) => setForm({ ...form, llmMaxTokens: value })}
                />
              </div>
              <div>
                <label
                  htmlFor="brand-guidelines"
                  className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
                >
                  Brand guidelines
                </label>
                <textarea
                  id="brand-guidelines"
                  rows={3}
                  value={form.brandGuidelines}
                  onChange={(event) => setForm({ ...form, brandGuidelines: event.target.value })}
                  placeholder="Tone notes passed to the validator's brand check"
                  className="w-full resize-y rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint"
                />
              </div>
            </Panel>
          </section>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={saveSettings}
              disabled={saving}
              className="rounded-control bg-accent px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save settings"}
            </button>
            <div aria-live="polite">
              {saveState === "saved" && <span className="text-sm text-ok">Settings saved</span>}
              {saveState === "error" && (
                <span role="alert" className="text-sm text-danger">
                  {saveError}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* -------------------------------- Integrations -------------------------------- */}
        <aside className="space-y-6 xl:sticky xl:top-6 xl:self-start">
          <Panel className="p-5">
            <h2 className="text-[13px] font-semibold tracking-wide text-ink uppercase">
              Integrations
            </h2>
            <ul className="mt-3 space-y-3">
              <li className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm text-ink">AI provider</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {integrations.llmConfigured
                      ? "Credentials present in the server environment."
                      : "Set LLM_BASE_URL, LLM_MODEL and LLM_API_KEY in .env.local."}
                  </p>
                </div>
                <Pill tone={integrations.llmConfigured ? "ok" : "danger"}>
                  {integrations.llmConfigured ? "connected" : "missing"}
                </Pill>
              </li>
              <li className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm text-ink">n8n webhook</p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {integrations.n8nConfigured
                      ? "Generation is served by the MP-02 workflow."
                      : "Not configured — the local pipeline runs instead."}
                  </p>
                </div>
                <Pill tone={integrations.n8nConfigured ? "ok" : "warn"}>
                  {integrations.n8nConfigured ? "connected" : "local mode"}
                </Pill>
              </li>
            </ul>
            <p className="mt-4 border-t border-line pt-3 text-[11px] leading-relaxed text-ink-faint">
              The API key is never read by or written to this page. Changing the model here
              affects the local pipeline; the n8n workflow uses its own credential.
            </p>
          </Panel>

          <Panel className="p-5">
            <h2 className="text-[13px] font-semibold tracking-wide text-ink uppercase">
              Scheduler
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              MP-03 runs weekly on Monday at 08:00 Asia/Jakarta. It is created inactive and
              must be enabled in n8n after a reviewed test run.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-ink-faint">
              Scheduled runs start inside n8n, so they do not create a row here. Their
              execution history lives in n8n.
            </p>
          </Panel>
        </aside>
      </div>
    </div>
  );
}

function NumberField({
  id,
  label,
  hint,
  value,
  min,
  max,
  step,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
      >
        {label}
      </label>
      <input
        id={id}
        type="number"
        value={value}
        min={min}
        max={max}
        step={step ?? 1}
        onChange={(event) => {
          const parsed = Number(event.target.value);
          onChange(Number.isFinite(parsed) ? parsed : min);
        }}
        className="tnum w-full max-w-[10rem] rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink"
      />
      {hint && <p className="mt-1 text-xs leading-relaxed text-ink-faint">{hint}</p>}
    </div>
  );
}

function TextField({
  id,
  label,
  hint,
  value,
  placeholder,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
      >
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint"
      />
      {hint && <p className="mt-1 text-xs leading-relaxed text-ink-faint">{hint}</p>}
    </div>
  );
}

function SelectField({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label
        htmlFor={id}
        className="mb-1.5 block text-[11px] font-medium tracking-wide text-ink-muted uppercase"
      >
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
