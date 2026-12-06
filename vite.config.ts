import { defineConfig } from "vite"

export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // Never watch the Rust build output; it holds tens of thousands of files.
      ignored: ["**/src-tauri/**", "**/dist/**"],
    },
  },
  // Only scan the real entry point for dependencies.
  optimizeDeps: { entries: ["index.html"] },
  build: { target: "es2022" },
})
