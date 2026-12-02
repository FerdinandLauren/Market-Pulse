import { listNews } from "@/lib/repo";
import { NewsExplorer } from "@/components/news-explorer";

export const dynamic = "force-dynamic";

export default function NewsPage() {
  const initial = listNews({ limit: 50, relevantOnly: true });

  return (
    <NewsExplorer
      initialItems={initial.items}
      initialTotal={initial.total}
    />
  );
}
