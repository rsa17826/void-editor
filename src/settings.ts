import { invoke } from "@tauri-apps/api/core"
import { appConfigDir } from "@tauri-apps/api/path"

import { checkIndentTable, type IndentTable } from "./indent.ts"

export interface FormatterDef {
  program: string
  args: string[] // "{file}" is replaced by the file path
}

export interface LspDef {
  command: string
  /** Arguments for the command; none when left out. */
  args?: string[]
  /** File extensions (without the dot) this server handles; "*" is every file. */
  extensions?: string[]
  /** Interpreters this server handles by the file's first line: "sh" matches "#!/bin/sh" and "#!/usr/bin/env sh". At least one of `extensions` and "#!" is required. */
  "#!"?: string[]
  languageId: string
  /** Sent to the server as `initializationOptions` (server specific; e.g. gopls "ui.semanticTokens"). */
  initOptions?: Record<string, unknown>
}

export interface Settings {
  /** Language servers by name; redefine a name to override it. */
  lsp: Record<string, LspDef>
  "files.exclude": Record<string, boolean>
  /**
   * File extension, "#!<interpreter>" (such as "#!sh", for files whose first line is "#!/bin/sh" or "#!/usr/bin/env sh") or "*"
   * -> formatter steps, run in this order. The extension is tried first, then the "#!" line, then "*".
   * Steps: "autoregex", "pybrace", or a key of formatterDefs.
   */
  formatters: Record<string, string[]>
  formatterDefs: Record<string, FormatterDef>
  /** Apply the auto-regex rules whenever a file is saved. */
  "autoregex.onSave": boolean
  /** Background image behind everything, and a sticker pinned to the bottom right. Absolute paths, or relative to the app config folder. */
  "background.image": string | null
  "background.sticker": string | null
  /** 0..1: how much of the background image is darkened so text stays readable. */
  "background.dim": number
  /** File extension, "#!<interpreter>" (as in "#!sh", for files starting with "#!/bin/sh" or "#!/usr/bin/env sh") or "*" -> indent. 2 is two spaces; -2 is a tab character drawn two wide. Tried in that order. */
  indent: IndentTable
  /** Show text owoified (display only). */
  "owoify.enabled": boolean
}

export const DEFAULT_INDENT: IndentTable = { "*": 4 }

const BUILT_IN: Settings = {
  indent: DEFAULT_INDENT,
  lsp: {
    go: {
      command: "gopls",
      args: [],
      extensions: ["go"],
      languageId: "go",
      // gopls only sends semantic tokens (function / variable / type colours) when asked to.
      initOptions: { "ui.semanticTokens": true },
    },
  },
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
  "background.image": null,
  "background.sticker": null,
  "background.dim": 0,
}

/** JSONC (line and block comments, trailing commas) to plain JSON. */
export function stripJsonc(text: string): string {
  let out = ""
  let i = 0
  const skipTrivia = (j: number): number => {
    for (;;) {
      if (/\s/.test(text[j] ?? "x") && j < text.length) j++
      else if (text.startsWith("//", j)) j = text.indexOf("\n", j) === -1 ? text.length : text.indexOf("\n", j)
      else if (text.startsWith("/*", j)) j = text.indexOf("*/", j) === -1 ? text.length : text.indexOf("*/", j) + 2
      else return j
    }
  }
  while (i < text.length) {
    const c = text[i]
    if (c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1
      out += text.slice(i, j + 1)
      i = j + 1
    } else if (text.startsWith("//", i) || text.startsWith("/*", i)) {
      i = skipTrivia(i)
    } else if (c === ",") {
      const next = skipTrivia(i + 1)
      if (text[next] === "}" || text[next] === "]") i++ // trailing comma
      else (out += c, i++)
    } else (out += c, i++)
  }
  return out
}

/** The settings file is settings.jsonc (comments and trailing commas allowed); a settings.json from before is read when there is no .jsonc yet. */
async function readSettingsIn(dir: string): Promise<Partial<Settings> | null> {
  for (const name of ["settings.jsonc", "settings.json"]) {
    const path = `${dir}/${name}`
    const text = await invoke<string | null>("read_text_if_exists", { path })
    if (text === null) continue
    try {
      return JSON.parse(stripJsonc(text))
    } catch (e) {
      throw new Error(`${path}: ${(e as Error).message}`)
    }
  }
  return null
}

export async function configDir(): Promise<string> {
  return (await appConfigDir()).replace(/\/$/, "")
}

/**
 * Built-in defaults, then <config dir>/settings.jsonc, then <workspace>/.void/settings.jsonc.
 * The map settings (files.exclude, formatters, formatterDefs) are merged per key, so
 * `"**\/.git": false` shows .git again and `"formatters": { "py": [...] }` replaces only the py list.
 */
export async function loadSettings(workspace: string | null): Promise<Settings> {
  const layers = [await readSettingsIn(await configDir())]
  if (workspace !== null) layers.push(await readSettingsIn(`${workspace}/.void`))
  const out: Settings = {
    "files.exclude": { ...BUILT_IN["files.exclude"] },
    lsp: { ...BUILT_IN.lsp },
    formatters: { ...BUILT_IN.formatters },
    formatterDefs: { ...BUILT_IN.formatterDefs },
    indent: { ...BUILT_IN.indent },
    "autoregex.onSave": BUILT_IN["autoregex.onSave"],
    "owoify.enabled": BUILT_IN["owoify.enabled"],
    "background.image": BUILT_IN["background.image"],
    "background.sticker": BUILT_IN["background.sticker"],
    "background.dim": BUILT_IN["background.dim"],
  }
  for (const layer of layers) {
    if (!layer) continue
    Object.assign(out["files.exclude"], layer["files.exclude"])
    Object.assign(out.lsp, layer.lsp)
    Object.assign(out.formatters, layer.formatters)
    Object.assign(out.formatterDefs, layer.formatterDefs)
    Object.assign(out.indent, layer.indent)
    if (layer["autoregex.onSave"] !== undefined) out["autoregex.onSave"] = layer["autoregex.onSave"]
    if (layer["owoify.enabled"] !== undefined) out["owoify.enabled"] = layer["owoify.enabled"]
    for (const k of ["background.image", "background.sticker", "background.dim"] as const) {
      if (layer[k] !== undefined) (out as any)[k] = layer[k]
    }
  }
  checkIndentTable(out.indent)
  return out
}
