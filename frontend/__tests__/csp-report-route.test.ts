import { describe, expect, it, vi, beforeEach } from "vitest";
import { POST } from "../app/api/csp-report/route";
import * as metrics from "../lib/metrics";

describe("CSP Report Ingestion Route Handler", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("successfully ingests legacy CSP report and records metric", async () => {
    const recordSpy = vi.spyOn(metrics, "recordCspViolation");

    const req = new Request("https://example.com/api/csp-report", {
      method: "POST",
      headers: { "Content-Type": "application/csp-report" },
      body: JSON.stringify({
        "csp-report": {
          "document-uri": "https://example.com/job/1",
          "violated-directive": "script-src 'self'",
          "effective-directive": "script-src",
          "blocked-uri": "https://evil.com/malicious.js",
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(204);
    expect(recordSpy).toHaveBeenCalledWith(
      "script-src",
      "https://evil.com/malicious.js",
      "https://example.com/job/1",
    );
  });

  it("successfully ingests Reporting API v1 format", async () => {
    const recordSpy = vi.spyOn(metrics, "recordCspViolation");

    const req = new Request("https://example.com/api/csp-report", {
      method: "POST",
      headers: { "Content-Type": "application/reports+json" },
      body: JSON.stringify([
        {
          type: "csp-violation",
          body: {
            documentURL: "https://example.com/dashboard",
            effectiveDirective: "connect-src",
            blockedURL: "https://unauthorized-api.com",
          },
        },
      ]),
    });

    const res = await POST(req);
    expect(res.status).toBe(204);
    expect(recordSpy).toHaveBeenCalledWith(
      "connect-src",
      "https://unauthorized-api.com",
      "https://example.com/dashboard",
    );
  });

  it("redacts and truncates URI fields in opt-in debug logs", async () => {
    const originalDebug = process.env.CSP_REPORT_DEBUG;
    process.env.CSP_REPORT_DEBUG = "true";
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const req = new Request("https://example.com/api/csp-report", {
        method: "POST",
        body: JSON.stringify({
          "csp-report": {
            "document-uri": `https://example.com/${"a".repeat(250)}?token=private#section`,
            "violated-directive": "script-src",
            "blocked-uri": "https://blocked.example/resource?secret=private#fragment",
          },
        }),
      });

      const res = await POST(req);

      expect(res.status).toBe(204);
      expect(warnSpy).toHaveBeenCalledOnce();
      const logged = String(warnSpy.mock.calls[0]?.[0]);
      expect(logged).not.toContain("private");
      expect(logged).not.toContain("#section");
      expect(logged).toContain(`${"a".repeat(200)}...`);
    } finally {
      if (originalDebug === undefined) {
        delete process.env.CSP_REPORT_DEBUG;
      } else {
        process.env.CSP_REPORT_DEBUG = originalDebug;
      }
    }
  });

  it("does not log reports unless CSP debug logging is explicitly enabled", async () => {
    const originalDebug = process.env.CSP_REPORT_DEBUG;
    delete process.env.CSP_REPORT_DEBUG;
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const req = new Request("https://example.com/api/csp-report", {
        method: "POST",
        body: JSON.stringify({
          "csp-report": {
            "document-uri": "https://example.com/",
            "violated-directive": "script-src",
          },
        }),
      });

      const res = await POST(req);

      expect(res.status).toBe(204);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      if (originalDebug !== undefined) {
        process.env.CSP_REPORT_DEBUG = originalDebug;
      }
    }
  });

  it("rejects malformed payloads with 400", async () => {
    const req = new Request("https://example.com/api/csp-report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ other: "data" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("rejects non-JSON payload with 400", async () => {
    const req = new Request("https://example.com/api/csp-report", {
      method: "POST",
      body: "not json",
    });

    const res = await POST(req);
    expect(res.status).toBe(400);
  });
});
