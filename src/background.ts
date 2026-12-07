import { invoke } from "@tauri-apps/api/core"
import { configDir, type Settings } from "./settings.ts"

async function dataUrl(path: string): Promise<string> {
  const abs = path.startsWith("/") ? path : `${await configDir()}/${path}`
  return invoke<string>("read_data_url", { path: abs })
}

/** Apply background.image / background.sticker / background.dim from the settings. */
export async function applyBackground(s: Settings): Promise<void> {
  const root = document.documentElement
  const set = (name: string, value: string | null) =>
    value === null ? root.style.removeProperty(name) : root.style.setProperty(name, value)
  const image = s["background.image"] === null ? null : await dataUrl(s["background.image"])
  const sticker = s["background.sticker"] === null ? null : await dataUrl(s["background.sticker"])
  set("--bg-image", image === null ? null : `url("${image}")`)
  set("--sticker-image", sticker === null ? null : `url("${sticker}")`)
  set("--bg-dim", String(s["background.dim"]))
  document.body.classList.toggle("has-bg", image !== null)
  document.body.classList.toggle("has-sticker", sticker !== null)
}
