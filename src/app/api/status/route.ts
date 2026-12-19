import { connection } from "next/server";
import { loadConfig, statusOf } from "@/lib/config";
import { errorResponse } from "@/lib/bff";

/** Which backends are live vs scripted. Read at request time, never prerendered. */
export async function GET() {
  await connection();
  try {
    return Response.json(statusOf(loadConfig()), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return errorResponse(500, "configuration_error", "Server is misconfigured.");
  }
}
