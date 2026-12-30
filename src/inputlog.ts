import { EditorView } from "@codemirror/view"
import { copyToClipboard } from "./termkeys.ts"

// Temporary: records what happened to the editor so a scrambled line can be traced. Ctrl+Alt+Shift+L copies the log.

const log: string[] = []

function note(entry: string): void {
  log.push(`${performance.now().toFixed(0)} ${entry}`)
  if (log.length > 400) log.shift()
}

for (const type of ["keydown", "beforeinput", "compositionstart", "compositionend", "focus", "blur", "visibilitychange"]) {
  window.addEventListener(
    type,
    (e) => {
      const detail = e instanceof KeyboardEvent ? JSON.stringify(e.key) : e instanceof InputEvent ? `${e.inputType} ${JSON.stringify(e.data)}` : ""
      note(`${type} ${detail}`)
    },
    true,
  )
}

window.addEventListener(
  "keydown",
  (e) => {
    if (!e.ctrlKey || !e.altKey || !e.shiftKey || e.code !== "KeyL") return
    e.preventDefault()
    copyToClipboard(log.join("\n"))
  },
  true,
)

export const inputLog = EditorView.updateListener.of((u) => {
  for (const tr of u.transactions) {
    if (!tr.docChanged && !tr.selection) continue
    const changes: string[] = []
    tr.changes.iterChanges((from, to, _a, _b, text) => changes.push(`${from}-${to}:${JSON.stringify(text.toString())}`))
    const event = ["input.type", "input.format", "input", "select.pointer", "select", "delete"].find((n) => tr.isUserEvent(n)) ?? "none"
    note(`tr ${event} sel ${tr.startState.selection.main.head}->${tr.state.selection.main.head} ${changes.join(" ")} composing=${u.view.composing}`)
  }
})
