import type { MetadataRoute } from "next";
import {
  PRIVATE_ROUTE_PREFIXES,
  PUBLIC_ROUTE_MANIFEST,
} from "@/lib/public-route-manifest";

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL ?? "https://stellarwork.app";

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
}
