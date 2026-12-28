import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@songmate/shared", "api"],
  // Skia is a native addon: left to Node at run time, never bundled into the API route.
  serverExternalPackages: ["@napi-rs/canvas"],
  // The service worker must never come from a cache, or a fix to it would reach people days late.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
      // "Sign in with Google" asks for this when tried on http://localhost (Google's setup guide). Development only.
      ...(process.env.NODE_ENV === "development" ? [{ source: "/:path*", headers: [{ key: "Referrer-Policy", value: "no-referrer-when-downgrade" }] }] : []),
    ];
  },
  // Library is part of Sing now, and each page keeps its own history. Old links still land somewhere useful.
  async redirects() {
    return [
      { source: "/app/library", destination: "/app/search", permanent: false },
      { source: "/app/history", has: [{ type: "query", key: "kind", value: "shayari" }], destination: "/app/create/shayari/history", permanent: false },
      { source: "/app/history", destination: "/app/create/history", permanent: false },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
