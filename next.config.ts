import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  ...(process.env.CITATION_STUDIO_DESKTOP_BUILD === "1" && {
    output: "standalone",
    distDir: ".next-desktop",
    typescript: { tsconfigPath: "desktop/tsconfig.json" },
  }),
};

export default nextConfig;

