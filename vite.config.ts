import { defineConfig, type Plugin } from "vite"

// WebKitGTK bug 279313: with an accessibility client running, an <img> in editable text can abort the web process.
// CodeMirror puts <img class="cm-widgetBuffer"> next to widgets, so make those <span>s (non-editable, or the cursor gets inside them). Fails the build if that code changes.
function spanWidgetBuffers(): Plugin {
  const img = 'let img = document.createElement("img");'
  let patched = false
  return {
    name: "span-widget-buffers",
    transform(code, id) {
      if (!id.includes("@codemirror/view")) return null
      if (code.split(img).length !== 2) throw new Error(`span-widget-buffers: expected exactly one widget buffer <img> in ${id}`)
      patched = true
      return { code: code.replace(img, 'let img = document.createElement("span"); img.contentEditable = "false";'), map: null }
    },
    buildEnd(error) {
      if (!error && !patched) this.error("span-widget-buffers: @codemirror/view was never transformed")
    },
  }
}

export default defineConfig({
  plugins: [spanWidgetBuffers()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // Never watch the Rust build output; it holds tens of thousands of files.
      ignored: ["**/src-tauri/**", "**/dist/**"],
    },
  },
  // Only scan the real entry point for dependencies. @codemirror/view is left unbundled so the plugin reaches it in dev too.
  optimizeDeps: { entries: ["index.html"], exclude: ["@codemirror/view"] },
  build: { target: "es2022" },
})
