import { listContent } from "@/lib/repo";
import { LibraryExplorer } from "@/components/library-explorer";

export const dynamic = "force-dynamic";

export default function LibraryPage() {
  const initial = listContent({ limit: 50 });

  return (
    <LibraryExplorer
      initialItems={initial.items}
      initialTotal={initial.total}
      initialCounts={initial.counts}
    />
  );
}
