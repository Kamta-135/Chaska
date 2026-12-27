import type { MetadataRoute } from "next";
import { serverGet } from "@/lib/api";
import { SITE_URL } from "@/lib/config";
import type { Paged, Restaurant } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const fixed = ["", "/restaurants", "/categories", "/offers", "/search", "/help", "/ai-assistant"].map((p) => ({ url: `${SITE_URL}${p}`, lastModified: now, changeFrequency: "daily" as const, priority: p === "" ? 1 : 0.7 }));
  const rs = await serverGet<Paged<Restaurant>>("/restaurants", { page_size: 100 }, 600);
  const rest = (rs?.items ?? []).map((r) => ({ url: `${SITE_URL}/restaurant/${r.slug}`, lastModified: now, changeFrequency: "daily" as const, priority: 0.8 }));
  return [...fixed, ...rest];
}
