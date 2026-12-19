import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const serviceWorkerSource = readFileSync(
  new URL("../public/sw.js", import.meta.url),
  "utf-8",
);

type InstallEvent = {
  waitUntil: (promise: Promise<unknown>) => void;
};

describe("service worker install", () => {
  it("continues installation when an individual precache asset fails", async () => {
    const listeners = new Map<string, (event: InstallEvent) => void>();
    const add = vi.fn((asset: string) =>
      asset === "/manifest.json"
        ? Promise.reject(new Error("Asset unavailable"))
        : Promise.resolve(),
    );
    const warn = vi.fn();
    let installPromise: Promise<unknown> | undefined;

    runInNewContext(serviceWorkerSource, {
      self: {
        addEventListener: (type: string, listener: (event: InstallEvent) => void) => {
          listeners.set(type, listener);
        },
        skipWaiting: vi.fn(),
      },
      caches: {
        open: vi.fn().mockResolvedValue({ add }),
      },
      console: { warn },
    });

    listeners.get("install")?.({
      waitUntil: (promise) => {
        installPromise = promise;
      },
    });
    await installPromise;

    expect(add).toHaveBeenCalledWith("/");
    expect(add).toHaveBeenCalledWith("/manifest.json");
    expect(warn).toHaveBeenCalledWith(
      "Failed to precache /manifest.json:",
      expect.any(Error),
    );
  });
});
