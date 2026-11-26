import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// En mode "preview" (aperçu statique), on utilise des chemins relatifs
// et le routage par hash pour pouvoir héberger le build n'importe où.
export default defineConfig(({ mode }) => ({
  base: mode === "preview" ? "./" : "/",
  plugins: [react()],
  resolve: {
    alias: {
      "@engine": path.resolve(__dirname, "./supabase/functions/_shared/engine"),
      "@combos": path.resolve(__dirname, "./supabase/functions/_shared/combos"),
      "@functions": path.resolve(__dirname, "./supabase/functions"),
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: { port: 8080, host: true },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ["react", "react-dom", "react-router-dom"],
          charts: ["recharts"],
          supabase: ["@supabase/supabase-js"],
        },
      },
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "supabase/functions/**/*.test.ts"],
  },
}));
