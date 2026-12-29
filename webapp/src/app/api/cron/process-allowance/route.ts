import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/db/server";
import { processAllowance, type PocketMoneyClient } from "@/lib/pocket-money/runs";
import { requireCronAuth } from "@/lib/cron-auth";
import { recordJobRun } from "@/lib/job-runs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const denied = await requireCronAuth(request);
  if (denied) return denied;
  return recordJobRun("pocket-money-process-allowance", () => run());
}

async function run(): Promise<Response> {
  const result = await processAllowance(createAdminClient() as unknown as PocketMoneyClient, new Date());
  if ("error" in result) return NextResponse.json({ error: result.error }, { status: 500 });
  return NextResponse.json({ ok: true, deposited: result.deposited, succeeded: result.deposited, failed: result.failed });
}
