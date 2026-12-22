import { createHash, timingSafeEqual } from "node:crypto";
import {
  WEB_VITALS,
  recordActiveSession,
  recordClientError,
  recordContractTx,
  recordFontTiming,
  recordJobView,
  recordLayoutShift,
  recordPageView,
  recordRpcError,
  recordWebVital,
  renderMetrics,
  type WebVitalName,
} from "@/lib/metrics";

/** Counters live in memory, so a scrape must never be served from a cache. */
export const dynamic = "force-dynamic";

/** Requests carrying more samples than this are truncated. */
const MAX_SAMPLES_PER_REQUEST = 50;
/** Anything larger is rejected outright. */
const MAX_BODY_BYTES = 16 * 1024;

const PROMETHEUS_CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";

type Sample = Record<string, unknown>;

function isEnabled(): boolean {
  return process.env.METRICS_ENABLED !== "false";
}

/**
 * When METRICS_AUTH_TOKEN is set, scrapes must present it as a bearer token.
 * Leave it unset for local/in-cluster scraping over a private network.
 */
function isAuthorized(request: Request): boolean {
  const expected = process.env.METRICS_AUTH_TOKEN;
  if (!expected) return true;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(
    digest(request.headers.get("authorization") ?? ""),
    digest("Bearer " + expected),
  );
}

function num(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function ingest(sample: Sample) {
  switch (sample.type) {
    case "web_vital": {
      const metric = str(sample.metric).toLowerCase();
      const value = num(sample.value);
      if (value === null) return;
      if (!(WEB_VITALS as readonly string[]).includes(metric)) return;
      recordWebVital(metric as WebVitalName, value, str(sample.path));
      return;
    }
    case "cls": {
      const value = num(sample.value);
      if (value === null) return;
      recordLayoutShift(value, str(sample.path));
      return;
    }
    case "page_view":
      recordPageView(str(sample.path));
      return;
    case "contract_tx": {
      const outcome = sample.outcome;
      if (outcome !== "success" && outcome !== "error") return;
      const method = str(sample.method).trim();
      const network = str(sample.network).trim();
      if (!method || !network) return;
      recordContractTx(
        method,
        outcome,
        network,
        num(sample.durationMs) ?? undefined,
        sample.callType === "read" ? "read" : "write",
      );
      return;
    }
    case "rpc_error":
      recordRpcError(str(sample.kind), str(sample.network));
      return;
    case "client_error":
      recordClientError(str(sample.kind), str(sample.path));
      return;
    case "job_view":
      recordJobView(str(sample.jobId));
      return;
    case "session_ping": {
      const sessionId =
        typeof sample.sessionId === "string" && sample.sessionId.trim()
          ? sample.sessionId.trim()
          : undefined;
      recordActiveSession(sessionId);
      return;
    }
    case "font_timing": {
      const durationMs = num(sample.durationMs);
      if (durationMs === null) return;
      recordFontTiming(
        str(sample.name),
        durationMs,
        Boolean(sample.cached),
        str(sample.path),
      );
      return;
    }
    default:
      return;
  }
}

/** Prometheus scrape target. */
export async function GET(request: Request) {
  if (!isEnabled()) {
    return new Response(null, { status: 404 });
  }

  if (!isAuthorized(request)) {
    return new Response("unauthorized\n", { status: 401 });
  }

  return new Response(renderMetrics(), {
    status: 200,
    headers: {
      "content-type": PROMETHEUS_CONTENT_TYPE,
      "cache-control": "no-store, no-cache, must-revalidate",
    },
  });
}

/** Browser beacon endpoint — accepts a batch of samples from MetricsReporter. */
export async function POST(request: Request) {
  if (!isEnabled()) {
    return new Response(null, { status: 404 });
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_BODY_BYTES) {
    return new Response(null, { status: 413 });
  }

  if (!request.body) {
    return new Response(null, { status: 400 });
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > MAX_BODY_BYTES) {
          await reader.cancel("Body exceeds maximum allowed size");
          return new Response(null, { status: 413 });
        }
        chunks.push(value);
      }
    }
  } catch {
    return new Response(null, { status: 400 });
  }

  const concatenated = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    concatenated.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let body: unknown;
  try {
    const raw = new TextDecoder().decode(concatenated);
    body = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 400 });
  }

  const samples = (body as { samples?: unknown })?.samples;
  if (!Array.isArray(samples)) {
    return new Response(null, { status: 400 });
  }

  for (const sample of samples.slice(0, MAX_SAMPLES_PER_REQUEST)) {
    if (sample && typeof sample === "object") ingest(sample as Sample);
  }

  return new Response(null, { status: 204 });
}
