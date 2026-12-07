import { invoke } from "@tauri-apps/api/core"
import { appConfigDir } from "@tauri-apps/api/path"

export interface FormatterDef {
  program: string
  args: string[] // "{file}" is replaced by the file path
}

export interface LspDef {
  command: string
  args: string[]
  /** File extensions (without the dot) this server handles. */
  extensions: string[]
  languageId: string
}

export interface Settings {
  /** Language servers by name; redefine a name to override it. */
  lsp: Record<string, LspDef>
  "files.exclude": Record<string, boolean>
  /** File extension (or "*") -> formatter steps, run in this order. Steps: "autoregex", "pybrace", or a key of formatterDefs. */
  formatters: Record<string, string[]>
  formatterDefs: Record<string, FormatterDef>
  /** Apply the auto-regex rules whenever a file is saved. */
  "autoregex.onSave": boolean
  /** Show text owoified (display only). */
  "owoify.enabled": boolean
}

const BUILT_IN: Settings = {
  lsp: { go: { command: "gopls", args: [], extensions: ["go"], languageId: "go" } },
  "files.exclude": {
    "**/.git": true,
    "**/node_modules": true,
    "**/target": true,
    "**/dist": true,
    "**/__pycache__": true,
    "**/.venv": true,
  },
  formatters: {
    py: ["autoregex", "ruff", "pybrace"],
    "*": ["autoregex"],
  },
  formatterDefs: {
    ruff: { program: "ruff", args: ["format", "--stdin-filename", "{file}", "-"] },
  },
  "autoregex.onSave": true,
  "owoify.enabled": true,
}

async function readJson(path: string): Promise<Partial<Settings> | null> {
  const text = await invoke<string | null>("read_text_if_exists", { path })
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch (e) {
    throw new Error(`${path}: ${(e as Error).message}`)
  }
}

export async function configDir(): Promise<string> {
  return (await appConfigDir()).replace(/\/$/, "")
}

/**
 * Built-in defaults, then <config dir>/settings.json, then <workspace>/.void/settings.json.
 * The map settings (files.exclude, formatters, formatterDefs) are merged per key, so
 * `"**\/.git": false` shows .git again and `"formatters": { "py": [...] }` replaces only the py list.
 */
export async function loadSettings(workspace: string | null): Promise<Settings> {
  const layers = [await readJson(`${await configDir()}/settings.json`)]
  if (workspace !== null) layers.push(await readJson(`${workspace}/.void/settings.json`))
  const out: Settings = {
    "files.exclude": { ...BUILT_IN["files.exclude"] },
    lsp: { ...BUILT_IN.lsp },
    formatters: { ...BUILT_IN.formatters },
    formatterDefs: { ...BUILT_IN.formatterDefs },
    "autoregex.onSave": BUILT_IN["autoregex.onSave"],
    "owoify.enabled": BUILT_IN["owoify.enabled"],
  }
  for (const layer of layers) {
    if (!layer) continue
    Object.assign(out["files.exclude"], layer["files.exclude"])
    Object.assign(out.lsp, layer.lsp)
    Object.assign(out.formatters, layer.formatters)
    Object.assign(out.formatterDefs, layer.formatterDefs)
    if (layer["autoregex.onSave"] !== undefined) out["autoregex.onSave"] = layer["autoregex.onSave"]
    if (layer["owoify.enabled"] !== undefined) out["owoify.enabled"] = layer["owoify.enabled"]
  }
  return out
}
