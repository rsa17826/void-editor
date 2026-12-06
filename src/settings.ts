import { invoke } from "@tauri-apps/api/core"
import { appConfigDir } from "@tauri-apps/api/path"

export interface Settings {
  "files.exclude": Record<string, boolean>
}

const BUILT_IN: Settings = {
  "files.exclude": {
    "**/.git": true,
    "**/node_modules": true,
    "**/target": true,
    "**/dist": true,
    "**/__pycache__": true,
    "**/.venv": true,
  },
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

/**
 * Built-in defaults, then <config dir>/settings.json, then <workspace>/.void/settings.json.
 * Entries of files.exclude are merged per pattern, so `"**\/.git": false` shows .git again.
 */
export async function loadSettings(workspace: string | null): Promise<Settings> {
  const globalPath = `${(await appConfigDir()).replace(/\/$/, "")}/settings.json`
  const layers = [await readJson(globalPath)]
  if (workspace !== null) layers.push(await readJson(`${workspace}/.void/settings.json`))
  const exclude = { ...BUILT_IN["files.exclude"] }
  for (const layer of layers) Object.assign(exclude, layer?.["files.exclude"])
  return { "files.exclude": exclude }
}
