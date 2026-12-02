import { getSettings, listNews } from "@/lib/repo";
import { StudioForm } from "@/components/studio-form";

export const dynamic = "force-dynamic";

export default function StudioPage() {
  const settings = getSettings();
  const articles = listNews({ limit: 60, relevantOnly: true }).items;

  return (
    <StudioForm
      articles={articles}
      defaults={{
        objective: settings.defaultObjective,
        format: settings.defaultFormat,
        tone: settings.defaultTone,
        freshnessWindowDays: settings.freshnessWindowDays,
      }}
    />
  );
}
