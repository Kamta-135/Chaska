import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/config";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/restaurants", "/restaurant/", "/food/", "/offers", "/categories"],
        // private / account / portal areas are never indexed
        disallow: ["/admin", "/delivery", "/restaurant/dashboard", "/cart", "/checkout", "/orders", "/profile", "/addresses", "/payments", "/notifications", "/settings", "/favorites", "/foodcoins", "/food-passport", "/group-order", "/login", "/signup"],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
