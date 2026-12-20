import { describe, it, expect, vi } from "vitest";
import { GET } from "@/app/api/health/route";

describe("Health API Route", () => {
  it("returns status ok and valid json", async () => {
    const res = await GET();
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.timestamp).toBeDefined();
    expect(res.headers.get("Cache-Control")).toContain("no-store");
  });

  it("returns a non-cacheable 503 without underlying diagnostics if health sampling fails", async () => {
    const uptime = vi.spyOn(process, "uptime").mockImplementationOnce(() => {
      throw new Error("internal details");
    });
    try {
      const res = await GET();
      expect(res.status).toBe(503);
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect(await res.json()).toEqual({ status: "unavailable" });
    } finally {
      uptime.mockRestore();
    }
  });
});
