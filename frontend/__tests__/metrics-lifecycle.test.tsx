import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import MetricsReporter from "@/components/MetricsReporter";
import { createMetricsClient } from "@/lib/metrics-manager";

vi.mock("next/navigation", () => ({ usePathname: () => "/sample" }));

describe("isolated metrics clients", () => {
  afterEach(() => vi.useRealTimers());

  it("gives each instance an independent queue, enable state, and timer", () => {
    vi.useFakeTimers();
    const sendA = vi.fn();
    const sendB = vi.fn();
    let enabledA = true;
    const a = createMetricsClient<string>({ isEnabled: () => enabledA, send: sendA, flushIntervalMs: 100 });
    const b = createMetricsClient<string>({ isEnabled: () => true, send: sendB, flushIntervalMs: 200 });
    a.report("A only");
    b.report("B only");
    vi.advanceTimersByTime(100);
    expect(sendA).toHaveBeenCalledExactlyOnceWith(["A only"]);
    expect(sendB).not.toHaveBeenCalled();
    enabledA = false;
    a.report("disabled");
    vi.advanceTimersByTime(100);
    expect(sendA).toHaveBeenCalledTimes(1);
    expect(sendB).toHaveBeenCalledExactlyOnceWith(["B only"]);
  });

  it("drains an immediate batch once and cancels the outstanding timer", () => {
    vi.useFakeTimers();
    const send = vi.fn();
    const a = createMetricsClient<string>({ isEnabled: () => true, send, maxQueue: 2 });
    a.report("first");
    a.report("second");
    a.flush();
    vi.advanceTimersByTime(5_000);
    expect(send).toHaveBeenCalledExactlyOnceWith(["first", "second"]);
  });
});

describe("metrics lifecycle", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("flushes through pagehide even without PerformanceObserver, without resending on hidden", () => {
    vi.stubEnv("NEXT_PUBLIC_METRICS_ENABLED", "true");
    vi.stubGlobal("PerformanceObserver", undefined);
    const fetch = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetch);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const { unmount } = render(<MetricsReporter />);
    act(() => window.dispatchEvent(new Event("pagehide")));
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.samples).toContainEqual({ type: "page_view", path: "/sample" });
    expect(body.samples).toContainEqual({ type: "session_ping" });
    visibility.mockReturnValue("hidden");
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    unmount();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
