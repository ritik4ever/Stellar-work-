import { describe, expect, it } from "vitest";
import sitemap from "../app/sitemap";

describe("sitemap", () => {
  it("includes every public static route with stable source dates", () => {
    const entries = sitemap();

    expect(entries.map((entry) => new URL(entry.url).pathname)).toEqual([
      "/",
      "/post-job",
      "/compare",
      "/fee-calculator",
      "/earnings-estimator",
      "/help",
      "/templates",
      "/legal/privacy",
      "/legal/terms",
    ]);
    expect(entries.every((entry) => typeof entry.lastModified === "string")).toBe(
      true,
    );
  });

  it("does not include private routes", () => {
    const paths = sitemap().map((entry) => new URL(entry.url).pathname);

    expect(paths).not.toContain("/dashboard");
    expect(paths).not.toContain("/admin");
    expect(paths).not.toContain("/settings");
    expect(paths).not.toContain("/messages");
  });
});
