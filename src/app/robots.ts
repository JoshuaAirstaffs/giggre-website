import type { MetadataRoute } from "next";

// Served at /robots.txt. Signed-in areas and API routes stay out of search.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/app/", "/select-role", "/api/"],
    },
    sitemap: "https://giggre.com/sitemap.xml",
    host: "https://giggre.com",
  };
}
