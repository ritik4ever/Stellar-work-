"use client";

import { createMetricsClient } from "./metrics-manager";

const ENDPOINT = "/api/metrics";

export type MetricSample =
  | { type: "web_vital"; metric: "lcp" | "inp" | "fcp" | "ttfb"; value: number; path: string }
  | { type: "cls"; value: number; path: string }
  | { type: "page_view"; path: string }
  | {
      type: "contract_tx";
      method: string;
      outcome: "success" | "error";
      network: string;
      durationMs?: number;
      callType?: "read" | "write";
    }
  | { type: "rpc_error"; kind: string; network: string }
  | { type: "client_error"; kind: string; path: string }
  | { type: "job_view"; jobId: string }
  | { type: "session_ping" }
  | {
      /** Font resource timing — how long the woff2 took to fetch, and whether
       *  it was served from cache. Emitted once per font file per page load.  */
      type: "font_timing";
      /** The last segment of the font URL, e.g. "geist-abc123.woff2". */
      name: string;
      /** Total fetch duration in ms (responseEnd − startTime). */
      durationMs: number;
      /** True when transferSize === 0, meaning the browser used a cache hit. */
      cached: boolean;
      path: string;
    };

let queue: MetricSample[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function enabled(): boolean {
  return typeof window !== "undefined" && process.env.NEXT_PUBLIC_METRICS_ENABLED !== "false";
}

export function flushMetrics() {
  if (!enabled()) {
    resetMetricsClient();
    return;
  }

  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (queue.length === 0) return;

  const payload = JSON.stringify({ samples: queue });
  queue = [];

function sendMetrics(samples: MetricSample[]) {
  const payload = JSON.stringify({ samples });
  try {
    // sendBeacon survives page unload; fetch covers browsers without it.
    if (navigator.sendBeacon?.(ENDPOINT, new Blob([payload], { type: "application/json" }))) {
      return;
    }
  } catch {
    // Some browsers reject the beacon synchronously; try keepalive.
  }
  void fetch(ENDPOINT, {
    method: "POST",
    body: payload,
    headers: { "content-type": "application/json" },
    keepalive: true,
  }).catch(() => undefined);
}

export function reportSample(sample: MetricSample) {
  if (!enabled()) {
    resetMetricsClient();
    return;
  }
const metricsClient = createMetricsClient<MetricSample>({
  isEnabled: () => typeof window !== "undefined" && process.env.NEXT_PUBLIC_METRICS_ENABLED !== "false",
  send: sendMetrics,
});

export const flushMetrics = metricsClient.flush;
export const reportSample = metricsClient.report;

export function reportContractTx(
  method: string,
  outcome: "success" | "error",
  network: string,
  durationMs?: number,
  callType: "read" | "write" = "write",
) {
  reportSample({ type: "contract_tx", method, outcome, network, durationMs, callType });
}

export function reportRpcError(kind: string, network: string) {
  reportSample({ type: "rpc_error", kind, network });
}

export function reportJobView(jobId: string) {
  reportSample({ type: "job_view", jobId });
}

export function reportSessionPing() {
  reportSample({ type: "session_ping" });
}

/** Drop queued metrics and cancel a pending flush without sending anything. */
export function resetMetricsClient(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  queue = [];
}

/** Buckets a thrown value into a coarse, low-cardinality error kind. */
export function classifyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();
  if (lower.includes("timed out") || lower.includes("timeout")) return "timeout";
  if (lower.includes("simulation")) return "simulation";
  if (lower.includes("network") || lower.includes("fetch")) return "network";
  if (lower.includes("connect freighter") || lower.includes("user declined")) return "wallet";
  return "other";
}
