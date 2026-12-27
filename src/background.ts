import { invoke } from "@tauri-apps/api/core"
import { configDir, type Settings } from "./settings.ts"

async function dataUrl(path: string): Promise<string> {
  const abs = path.startsWith("/") ? path : `${await configDir()}/${path}`
  return invoke<string>("read_data_url", { path: abs })
}

/** The image at `path` as a data: URL; throws when the file is missing or cannot be shown as an image. */
async function imageUrl(path: string): Promise<string> {
  const url = await dataUrl(path)
  const img = new Image()
  img.src = url
  // read_data_url only looks at the extension, so the contents are checked by decoding them
  await img.decode().catch(() => {
    throw `${path}: not a valid image`
  })
  return url
}

/**
 * Apply background.image / background.sticker / background.dim from the settings.
 * An image that cannot be loaded is reported through `report` and left out; the rest still applies.
 */
export async function applyBackground(s: Settings, report: (msg: string) => void): Promise<void> {
  const root = document.documentElement
  const set = (name: string, value: string | null) =>
    value === null ? root.style.removeProperty(name) : root.style.setProperty(name, value)
  const errors: string[] = []
  const load = async (key: "background.image" | "background.sticker") => {
    const path = s[key]
    if (path === null) return null
    try {
      return await imageUrl(path)
    } catch (e) {
      errors.push(`${key}: ${e}`)
      return null
    }
  }
  const image = await load("background.image")
  const sticker = await load("background.sticker")
  if (errors.length) report(errors.join("  |  "))
  set("--bg-image", image === null ? null : `url("${image}")`)
  set("--sticker-image", sticker === null ? null : `url("${sticker}")`)
  set("--bg-dim", String(s["background.dim"]))
  document.body.classList.toggle("has-bg", image !== null)
  document.body.classList.toggle("has-sticker", sticker !== null)
}
