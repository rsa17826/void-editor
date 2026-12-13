import { Terminal } from "@xterm/xterm"
import { FitAddon } from "@xterm/addon-fit"
import "@xterm/xterm/css/xterm.css"
import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { terminalKey } from "./termkeys.ts"

interface Pane {
  id: string
  term: Terminal
  fit: FitAddon
  el: HTMLElement
  observer: ResizeObserver
}

const panel = document.getElementById("terminal-panel")!
const panes: Pane[] = []
let focusedPane: Pane | null = null
let counter = 0
let cwdProvider: () => string = () => ""
let onEmpty: () => void = () => {}

export function configureTerminals(cwd: () => string, emptied: () => void): void {
  cwdProvider = cwd
  onEmpty = emptied
}

const paneById = (id: string) => {
  const p = panes.find((p) => p.id === id)
  if (!p) throw new Error(`terminal event for unknown terminal ${id}`)
  return p
}

void listen<{ id: string; data: string }>("pty-data", (e) => {
  const bin = atob(e.payload.data)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  paneById(e.payload.id).term.write(bytes)
})
void listen<{ id: string }>("pty-exit", (e) => closePane(paneById(e.payload.id)))

/** True when keyboard focus is inside the terminal panel. */
export const terminalHasFocus = () => panel.contains(document.activeElement)
export const terminalVisible = () => !panel.hidden

/** Types `data` into the focused terminal's shell. */
export function sendToFocusedTerminal(data: string): void {
  if (focusedPane === null) throw new Error("no terminal is focused")
  void invoke("pty_write", { id: focusedPane.id, data })
}

/** Gives the keyboard focus back to the terminal that had it last. */
export function focusTerminal(): void {
  if (focusedPane === null) throw new Error("no terminal is open")
  focusedPane.term.focus()
}

// While maximized (and shown) the panes fill the window height and the editors are hidden (see body.term-max in style.css).
let maximized = false

function setPanelHidden(hidden: boolean): void {
  panel.hidden = hidden
  document.body.classList.toggle("term-max", maximized && !hidden)
}

/** ^+j : switch the terminal panes between their normal height and the full window height. */
export function toggleTerminalMaximized(): void {
  if (panel.hidden) throw new Error("no terminal is open")
  maximized = !maximized
  setPanelHidden(false)
  // Hiding the editors takes keyboard focus with them; the panes refit themselves through their ResizeObservers.
  focusedPane!.term.focus()
}

function fitAll(): void {
  for (const p of panes) p.fit.fit()
}

export async function newTerminal(): Promise<void> {
  setPanelHidden(false)
  const id = `t${++counter}`
  const el = document.createElement("div")
  el.className = "term-pane"
  // The new terminal opens to the right of the one in use, not at the far end.
  if (focusedPane !== null) focusedPane.el.after(el)
  else panel.append(el)
  const term = new Terminal({
    fontFamily: '"JetBrains Mono", "Fira Code", ui-monospace, monospace',
    fontSize: 13,
    theme: { background: "#00000000", foreground: "#e2d8ff", cursor: "#cc88ff", selectionBackground: "#3d2868" },
    cursorBlink: true,
    allowTransparency: true,
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.open(el)
  fit.fit()
  const pane: Pane = { id, term, fit, el, observer: new ResizeObserver(() => fit.fit()) }
  pane.observer.observe(el)
  panes.splice(focusedPane === null ? panes.length : panes.indexOf(focusedPane) + 1, 0, pane)
  focusedPane = pane
  el.addEventListener("focusin", () => (focusedPane = pane))
  // Focus follows the mouse here too (but never steals focus from the picker).
  el.addEventListener("mouseenter", () => {
    if (document.getElementById("palette")!.hidden && !el.contains(document.activeElement)) term.focus()
  })
  term.attachCustomKeyEventHandler((e) => terminalKey(term, e))
  term.onData((data) => void invoke("pty_write", { id, data }))
  term.onResize(({ rows, cols }) => void invoke("pty_resize", { id, rows, cols }))
  await invoke("pty_open", { id, cwd: cwdProvider(), rows: term.rows, cols: term.cols })
  term.focus()
}

function closePane(pane: Pane): void {
  void invoke("pty_kill", { id: pane.id }) // kills a live shell, or just drops an exited one from the backend map
  pane.observer.disconnect()
  pane.term.dispose()
  pane.el.remove()
  const at = panes.indexOf(pane)
  panes.splice(at, 1)
  if (focusedPane === pane) focusedPane = panes[Math.min(at, panes.length - 1)] ?? null
  if (panes.length === 0) {
    setPanelHidden(true)
    onEmpty()
  } else {
    fitAll()
    focusedPane!.term.focus()
  }
}

export function killTerminal(): void {
  if (panes.length === 0) throw new Error("no terminal is open")
  closePane(focusedPane ?? panes[panes.length - 1])
}

/** ^` : show the panel (opening a terminal if there is none) or hide it, keeping the shells alive. */
export async function toggleTerminal(): Promise<void> {
  if (panel.hidden) {
    if (panes.length === 0) return newTerminal()
    setPanelHidden(false)
    requestAnimationFrame(() => {
      fitAll()
      focusedPane?.term.focus()
    })
  } else {
    setPanelHidden(true)
    onEmpty()
  }
}
