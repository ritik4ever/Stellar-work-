import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushMetrics, reportSample, resetMetricsClient } from "../lib/metrics-client";

describe("metrics client teardown", () => {
  let sendBeacon: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    resetMetricsClient();
    vi.stubEnv("NEXT_PUBLIC_METRICS_ENABLED", "true");
    sendBeacon = vi.fn(() => true);
    vi.stubGlobal("navigator", { sendBeacon });
  });

  afterEach(() => {
    resetMetricsClient();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("drops pending samples and clears the previous timer before starting a new batch", () => {
    reportSample({ type: "page_view", path: "/discard" });
    expect(vi.getTimerCount()).toBe(1);
    resetMetricsClient();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5_000);
    expect(sendBeacon).not.toHaveBeenCalled();

    reportSample({ type: "page_view", path: "/new" });
    vi.advanceTimersByTime(5_000);
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    expect(sendBeacon).toHaveBeenCalledWith("/api/metrics", expect.any(Blob));
  });

  it("does not send a buffered batch once metrics are disabled", () => {
    reportSample({ type: "session_ping" });
    vi.stubEnv("NEXT_PUBLIC_METRICS_ENABLED", "false");
    flushMetrics();
    expect(vi.getTimerCount()).toBe(0);
    vi.stubEnv("NEXT_PUBLIC_METRICS_ENABLED", "true");
    flushMetrics();
    expect(sendBeacon).not.toHaveBeenCalled();
  });
});
