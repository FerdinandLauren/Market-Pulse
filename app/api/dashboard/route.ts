import { NextResponse } from "next/server";
import { getDashboardData } from "@/lib/repo";
import { guard } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  return guard(async () => NextResponse.json(getDashboardData()));
}
