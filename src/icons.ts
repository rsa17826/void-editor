import { invoke } from "@tauri-apps/api/core"
import { ICON_THEME_PATH } from "./config.ts"
import { pickIconId, type IconTheme } from "./icon-theme.ts"

let theme: IconTheme | null = null
let themeUrl = ""

export async function initIconTheme(): Promise<void> {
  themeUrl = new URL(ICON_THEME_PATH, location.href).href
  const res = await fetch(themeUrl)
  if (!res.ok) throw new Error(`Icon theme ${ICON_THEME_PATH}: HTTP ${res.status}`)
  theme = await res.json()
}

/** URL of the icon for a file name, or null while the theme is still loading. */
export function fileIconUrl(fileName: string): string | null {
  if (theme === null) return null
  const id = pickIconId(theme, fileName)
  if (id === undefined) return null
  const def = theme.iconDefinitions[id]
  if (!def) throw new Error(`Icon theme has no definition "${id}"`)
  if (!def.iconPath) {
    throw new Error(`Icon "${id}" has no iconPath (font based icon themes are not supported)`)
  }
  return new URL(def.iconPath, themeUrl).href
}

const FOLDER_ICON = ".foldericon.png"
const dataUrls = new Map<string, string>()
let folderIcons = new Map<string, string>() // absolute folder -> data url

/** Find every .foldericon.png in the workspace listing and load it. */
export async function loadFolderIcons(root: string, relFiles: string[]): Promise<void> {
  const map = new Map<string, string>()
  for (const rel of relFiles) {
    if (rel !== FOLDER_ICON && !rel.endsWith("/" + FOLDER_ICON)) continue
    const abs = `${root}/${rel}`
    let url = dataUrls.get(abs)
    if (url === undefined) {
      url = await invoke<string>("read_data_url", { path: abs })
      dataUrls.set(abs, url)
    }
    map.set(abs.slice(0, abs.length - FOLDER_ICON.length - 1), url)
  }
  folderIcons = map
}

/** The .foldericon.png of the nearest folder above this file, if any. */
export function folderIconUrlFor(absFile: string): string | null {
  let dir = absFile
  for (;;) {
    const slash = dir.lastIndexOf("/")
    if (slash <= 0) return null
    dir = dir.slice(0, slash)
    const url = folderIcons.get(dir)
    if (url !== undefined) return url
  }
}

export function iconImg(url: string): HTMLImageElement {
  const img = document.createElement("img")
  img.className = "icon"
  img.src = url
  img.draggable = false
  return img
}
