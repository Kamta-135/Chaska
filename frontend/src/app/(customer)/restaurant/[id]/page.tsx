import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { serverGet } from "@/lib/api";
import { absoluteUrl, jsonLd, truncate } from "@/lib/seo";
import type { Dish, Restaurant } from "@/lib/types";
import { RestaurantView, type RestaurantPayload } from "./restaurant-view";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const data = await serverGet<RestaurantPayload>(`/restaurants/${encodeURIComponent(id)}`, undefined, 120);
  if (!data) return { title: "Restaurant not found", robots: { index: false } };
  const r = data.restaurant;
  const title = `${r.name} — order online`;
  const description = truncate(`${r.name} in ${r.area}, ${r.city}. ${r.cuisines.join(", ")}. ${r.rating ? `Rated ${r.rating.toFixed(1)}★ by ${r.rating_count} customers. ` : ""}${r.description}`);
  return {
    title,
    description,
    alternates: { canonical: `/restaurant/${r.slug}` },
    openGraph: { title, description, type: "website", url: absoluteUrl(`/restaurant/${r.slug}`) },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default async function RestaurantPage({ params }: Props) {
  const { id } = await params;
  const data = await serverGet<RestaurantPayload>(`/restaurants/${encodeURIComponent(id)}`, undefined, 120);
  if (!data) notFound();
  const r: Restaurant = data.restaurant;
  const dishes: Dish[] = data.sections.flatMap((s) => s.items).slice(0, 25);
  const ld = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: r.name,
    description: r.description,
    url: absoluteUrl(`/restaurant/${r.slug}`),
    servesCuisine: r.cuisines,
    priceRange: r.price_for_two ? `₹${r.price_for_two} for two` : undefined,
    telephone: r.phone,
    address: { "@type": "PostalAddress", streetAddress: r.address_line, addressLocality: r.area || r.city, addressRegion: "Madhya Pradesh", postalCode: r.pincode, addressCountry: "IN" },
    geo: { "@type": "GeoCoordinates", latitude: r.lat, longitude: r.lng },
    ...(r.rating_count > 0 ? { aggregateRating: { "@type": "AggregateRating", ratingValue: r.rating.toFixed(1), reviewCount: r.rating_count } } : {}),
    hasMenu: {
      "@type": "Menu",
      hasMenuItem: dishes.map((d) => ({ "@type": "MenuItem", name: d.name, description: d.description, offers: { "@type": "Offer", price: d.price, priceCurrency: "INR" }, suitableForDiet: d.diet === "veg" || d.diet === "vegan" ? "https://schema.org/VegetarianDiet" : undefined })),
    },
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(ld) }} />
      <RestaurantView idOrSlug={id} initial={data} />
    </>
  );
}
