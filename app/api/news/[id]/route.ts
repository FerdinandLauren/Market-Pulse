import { NextResponse } from "next/server";
import { countContentForNews, getNewsById } from "@/lib/repo";
import { apiError, guard } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  return guard(async () => {
    const { id } = await context.params;
    const item = getNewsById(id);

    if (!item) {
      return apiError("NOT_FOUND", `No news item with id ${id}`);
    }

    return NextResponse.json({ item, contentCount: countContentForNews(id) });
  });
}
