import type { MetadataRoute } from "next";
import {
  PRIVATE_ROUTE_PREFIXES,
  PUBLIC_ROUTE_MANIFEST,
} from "@/lib/public-route-manifest";
import { headers } from "next/headers";
import { getSiteBaseUrl } from "@/lib/site-url";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = getSiteBaseUrl(await headers());

function isPrivateRoute(path: string): boolean {
  return PRIVATE_ROUTE_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export default function sitemap(): MetadataRoute.Sitemap {
  return PUBLIC_ROUTE_MANIFEST.filter(({ path }) => !isPrivateRoute(path)).map(
    ({ path, lastModified, changeFrequency, priority }) => ({
      url: path === "/" ? BASE_URL : `${BASE_URL}${path}`,
      lastModified,
      changeFrequency,
      priority,
    }),
  );
  return [
    {
      url: baseUrl,
      lastModified: new Date(),
      changeFrequency: "always",
      priority: 1,
    },
    {
      url: `${baseUrl}/post-job`,
      lastModified: new Date(),
      changeFrequency: "monthly",
      priority: 0.8,
    },
    {
      url: `${baseUrl}/dashboard`,
      lastModified: new Date(),
      changeFrequency: "daily",
      priority: 0.7,
    },
  ];
}
