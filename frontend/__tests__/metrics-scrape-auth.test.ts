import { afterEach, expect, it, vi } from "vitest";
import { GET } from "../app/api/metrics/route";

afterEach(() => vi.unstubAllEnvs());

it("allows an exact bearer match and uses the same generic error for invalid requests", async () => {
  vi.stubEnv("METRICS_ENABLED", "true");
  vi.stubEnv("METRICS_AUTH_TOKEN", "fixture-token");
  const make = (authorization?: string) =>
    new Request("https://fixture.test/api/metrics", { headers: authorization ? { authorization } : {} });
  expect((await GET(make("Bearer fixture-token"))).status).toBe(200);
  for (const supplied of [undefined, "Basic fixture-token", "Bearer other-token", "Bearer short"]) {
    const response = await GET(make(supplied));
    expect(response.status).toBe(401);
    expect(await response.text()).toBe("unauthorized\n");
  }
});
