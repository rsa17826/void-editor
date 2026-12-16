import { ChangeSet, Text } from "@codemirror/state"
import { contentChanges, type LspContentChange } from "../src/lspsync.ts"
import assert from "node:assert/strict"

/** What a language server does with didChange events: applies them one after the other to its copy of the text. */
function applyEvents(text: string, events: LspContentChange[]): string {
  for (const e of events) {
    const lines = text.split("\n")
    const at = (p: { line: number; character: number }) => lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character
    text = text.slice(0, at(e.range.start)) + e.text + text.slice(at(e.range.end))
  }
  return text
}

const before = "line one\nline two\n\nlast line é𝄞 x"
const doc = Text.of(before.split("\n"))
const cases: [string, { from: number; to?: number; insert?: string }[]][] = [
  ["insert", [{ from: 4, insert: "X" }]],
  ["delete", [{ from: 3, to: 6 }]],
  ["replace across lines", [{ from: 5, to: 20, insert: "A\nB\nC" }]],
  ["several, in order", [{ from: 0, insert: "> " }, { from: 9, to: 13, insert: "LINE" }, { from: before.length, insert: "!\n" }]],
  ["newline at start of an empty line", [{ from: 18, insert: "\n\n" }]],
  ["after a non-BMP character", [{ from: before.length - 2, insert: "Z" }]],
  ["delete everything", [{ from: 0, to: before.length }]],
]
for (const [name, specs] of cases) {
  const changes = ChangeSet.of(specs, doc.length)
  const expected = changes.apply(doc).toString()
  assert.equal(applyEvents(before, contentChanges(doc, changes)), expected, name)
}

// A composed set of random edits, as one view update delivers them.
let seed = 12345
const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n)
for (let round = 0; round < 200; round++) {
  let cur = doc
  let all: ChangeSet | null = null
  for (let k = 0; k < 1 + rand(4); k++) {
    const from = rand(cur.length + 1)
    const to = Math.min(cur.length, from + rand(6))
    const cs = ChangeSet.of({ from, to, insert: ["", "a", "\n", "ab\ncd"][rand(4)] }, cur.length)
    all = all === null ? cs : all.compose(cs)
    cur = cs.apply(cur)
  }
  assert.equal(applyEvents(before, contentChanges(doc, all!)), cur.toString(), `random round ${round}`)
}
console.log("lspsync ok")
