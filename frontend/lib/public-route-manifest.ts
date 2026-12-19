export interface PublicRoute {
  path: string;
  lastModified: string;
  changeFrequency:
    | "always"
    | "hourly"
    | "daily"
    | "weekly"
    | "monthly"
    | "yearly"
    | "never";
  priority: number;
}

export const PUBLIC_ROUTE_MANIFEST: readonly PublicRoute[] = [
  {
    path: "/",
    lastModified: "2026-10-21",
    changeFrequency: "daily",
    priority: 1,
  },
  {
    path: "/post-job",
    lastModified: "2026-11-19",
    changeFrequency: "monthly",
    priority: 0.8,
  },
  {
    path: "/compare",
    lastModified: "2026-11-26",
    changeFrequency: "weekly",
    priority: 0.7,
  },
  {
    path: "/fee-calculator",
    lastModified: "2026-08-01",
    changeFrequency: "monthly",
    priority: 0.7,
  },
  {
    path: "/earnings-estimator",
    lastModified: "2026-07-29",
    changeFrequency: "monthly",
    priority: 0.7,
  },
  {
    path: "/help",
    lastModified: "2026-06-29",
    changeFrequency: "monthly",
    priority: 0.6,
  },
  {
    path: "/templates",
    lastModified: "2026-08-31",
    changeFrequency: "monthly",
    priority: 0.7,
  },
  {
    path: "/legal/privacy",
    lastModified: "2026-07-29",
    changeFrequency: "yearly",
    priority: 0.3,
  },
  {
    path: "/legal/terms",
    lastModified: "2026-07-29",
    changeFrequency: "yearly",
    priority: 0.3,
  },
] as const;

export const PRIVATE_ROUTE_PREFIXES = [
  "/admin",
  "/dashboard",
  "/disputes",
  "/meetings",
  "/messages",
  "/profile/builder",
  "/settings",
  "/transactions",
] as const;
