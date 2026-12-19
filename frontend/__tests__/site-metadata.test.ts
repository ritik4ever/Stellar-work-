import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockHeaders = vi.hoisted(() => vi.fn());

vi.mock("next/headers", () => ({
  headers: mockHeaders,
}));

import robots from "../app/robots";
import sitemap from "../app/sitemap";

describe("site metadata URLs", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "");
    mockHeaders.mockResolvedValue(new Headers());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("uses the configured base URL for robots and sitemap", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://preview.stellarwork.example/");
    mockHeaders.mockResolvedValue(new Headers({ host: "other.example" }));

    expect((await robots()).sitemap).toBe(
      "https://preview.stellarwork.example/sitemap.xml"
    );
    expect((await sitemap()).map((entry) => entry.url)).toEqual([
      "https://preview.stellarwork.example",
      "https://preview.stellarwork.example/post-job",
      "https://preview.stellarwork.example/dashboard",
    ]);
  });

  it("derives the base URL from the request when configuration is missing", async () => {
    mockHeaders.mockResolvedValue(
      new Headers({
        host: "preview.stellarwork.example",
        "x-forwarded-proto": "https",
      })
    );

    expect((await robots()).sitemap).toBe(
      "https://preview.stellarwork.example/sitemap.xml"
    );
    expect((await sitemap()).map((entry) => entry.url)).toEqual([
      "https://preview.stellarwork.example",
      "https://preview.stellarwork.example/post-job",
      "https://preview.stellarwork.example/dashboard",
    ]);
  });

  it("rejects an invalid configured base URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "javascript:alert(1)");

    await expect(robots()).rejects.toThrow(
      "NEXT_PUBLIC_BASE_URL must be an HTTP(S) URL"
    );
  });
});
