import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { serverGet } from "@/lib/api";
import { absoluteUrl, jsonLd, truncate } from "@/lib/seo";
import type { FoodPayload } from "@/lib/types";
import { FoodView } from "./food-view";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const d = await serverGet<FoodPayload>(`/food/${encodeURIComponent(id)}`, undefined, 120);
  if (!d) return { title: "Dish not found", robots: { index: false } };
  const title = `${d.item.name} from ${d.restaurant.name}`;
  const description = truncate(`${d.item.name} — ₹${d.item.price}. ${d.item.description} Order from ${d.restaurant.name}, ${d.restaurant.area}.`);
  return { title, description, alternates: { canonical: `/food/${d.item.id}` }, openGraph: { title, description, type: "website", url: absoluteUrl(`/food/${d.item.id}`) }, twitter: { card: "summary", title, description } };
}

export default async function FoodPage({ params }: Props) {
  const { id } = await params;
  const d = await serverGet<FoodPayload>(`/food/${encodeURIComponent(id)}`, undefined, 120);
  if (!d) notFound();
  const ld = {
    "@context": "https://schema.org",
    "@type": "MenuItem",
    name: d.item.name,
    description: d.item.description,
    url: absoluteUrl(`/food/${d.item.id}`),
    offers: { "@type": "Offer", price: d.item.price, priceCurrency: "INR", availability: d.item.is_available ? "https://schema.org/InStock" : "https://schema.org/OutOfStock", seller: { "@type": "Restaurant", name: d.restaurant.name, url: absoluteUrl(`/restaurant/${d.restaurant.slug}`) } },
    suitableForDiet: d.item.diet === "veg" || d.item.diet === "vegan" ? "https://schema.org/VegetarianDiet" : undefined,
    ...(d.item.calories ? { nutrition: { "@type": "NutritionInformation", calories: `${d.item.calories} calories` } } : {}),
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} />
      <FoodView id={id} initial={d} />
    </>
  );
}
