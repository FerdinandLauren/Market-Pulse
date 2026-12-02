import { getSettings, listSources } from "@/lib/repo";
import { isLlmConfigured } from "@/lib/ai/llm";
import { isN8nConfigured } from "@/lib/n8n/client";
import { SettingsForm } from "@/components/settings-form";

export const dynamic = "force-dynamic";

export default function SettingsPage() {
  const settings = getSettings();
  const sources = listSources();

  return (
    <SettingsForm
      settings={settings}
      sources={sources}
      integrations={{
        llmConfigured: isLlmConfigured(),
        n8nConfigured: isN8nConfigured(),
        llmModel: process.env.LLM_MODEL ?? "",
      }}
    />
  );
}
