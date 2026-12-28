import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";

/**
 * Vitest configuration for the SmartServe frontend.
 *
 * The tests cover the pure logic and the React components that enforce the
 * role-based UI (SRS §4.1), the session/auth flow (FE-3) and the loading /
 * error / empty states every screen must render.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // The Next.js app router is not under test — the components and the pure
    // logic are. Excluding the app directory keeps the suite fast and avoids
    // pulling in the server-only build of Next.js.
    exclude: ["node_modules/**", ".next/**"],
  },
});
