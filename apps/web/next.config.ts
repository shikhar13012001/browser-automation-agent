import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // It loads its own .wasm file from its package folder.
  serverExternalPackages: ["@electric-sql/pglite"],
};

export default nextConfig;
