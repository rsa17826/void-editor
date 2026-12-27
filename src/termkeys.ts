import type { Terminal } from "@xterm/xterm"
import { invoke } from "@tauri-apps/api/core"

/**
 * Puts text on the clipboard synchronously, from a throwaway textarea (a textarea keeps its line breaks, and
 * execCommand needs no permission or focus rules, unlike navigator.clipboard.writeText which WebKitGTK is flaky with).
 */
export function copyToClipboard(text: string): void {
  const previous = document.activeElement as HTMLElement | null
  const box = document.createElement("textarea")
  box.value = text
  box.style.cssText = "position:fixed;top:0;left:0;opacity:0;pointer-events:none"
  document.body.append(box)
  box.select()
  const ok = document.execCommand("copy")
  box.remove()
  // preventScroll: focusing the editor's (very tall) content otherwise jumps the scroller to the top of the file
  previous?.focus({ preventScroll: true })
  if (!ok) throw new Error("the browser refused to copy to the clipboard")
}

/**
 * xterm's custom key hook: false means xterm must not turn this key into input for the shell.
 * Those keys are either handled here, by the editor (palette, quick open, terminal toggle/split/maximize),
 * or left to the browser.
 */
export function terminalKey(term: Terminal, e: KeyboardEvent): boolean {
  if (e.type !== "keydown" || !e.ctrlKey || e.altKey) return true
  // Ctrl+C copies when text is selected; with no selection it reaches the shell as an interrupt.
  if (e.code === "KeyC" && (e.shiftKey || term.hasSelection())) {
    if (term.hasSelection()) {
      copyToClipboard(term.getSelection())
      term.clearSelection()
    }
    // Without this the browser also runs its own copy for Ctrl+C and overwrites the clipboard with the page's selection.
    e.preventDefault()
    return false
  }
  // Ctrl+V / Ctrl+Shift+V paste. term.paste keeps bracketed paste; preventDefault stops the browser pasting a second time.
  if (e.code === "KeyV") {
    e.preventDefault()
    void invoke<string>("clipboard_text").then((text) => term.paste(text))
    return false
  }
  if (e.code === "Backquote" || e.code === "Backslash") return false
  if (e.code === "KeyP") return false
  if (e.code === "KeyJ" && e.shiftKey) return false // maximize toggle; plain Ctrl+J still reaches the shell
  return true
}
