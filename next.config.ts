import type { NextConfig } from "next";

// Set for hosts that only serve static files (see .github/workflows/pages.yml).
const staticExport = process.env.STATIC_EXPORT === "1";

const nextConfig: NextConfig = {
  output: staticExport ? "export" : undefined,
  // Sub-path the app is served from, e.g. "/sign-it" on GitHub Pages.
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
  turbopack: {
    resolveAlias: {
      // pdfjs-dist imports '@napi-rs/canvas' in its Node.js code path; stub it
      // out so Turbopack doesn't try to resolve it for the browser bundle.
      // NOTE: must be a relative path — Turbopack on Windows rejects absolute paths.
      "@napi-rs/canvas": "./src/lib/empty.ts",
    },
  },
};

export default nextConfig;
