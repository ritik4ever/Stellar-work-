import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function healthResponse(
  payload: { status: "ok"; uptime: number; timestamp: string } | { status: "unavailable" },
  status: 200 | 503,
) {
  return NextResponse.json(payload, {
    status,
    headers: { "Cache-Control": "no-store, no-cache, must-revalidate" },
  });
}

export async function GET() {
  try {
    return healthResponse(
      { status: "ok", uptime: process.uptime(), timestamp: new Date().toISOString() },
      200,
    );
  } catch {
    // Do not disclose process details or cache an unhealthy response.
    return healthResponse({ status: "unavailable" }, 503);
  }
}
