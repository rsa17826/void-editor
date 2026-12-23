import assert from "node:assert"
import { textChanges } from "../src/textdiff.ts"

const apply = (s: string, changes: ReturnType<typeof textChanges>) => {
  for (const c of [...changes].reverse()) s = s.slice(0, c.from) + c.insert + s.slice(c.to)
  return s
}
let seed = 1
const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n
const words = ["a", "b", "foo", " ", "  ", "\n", "(", ")", ",", "'", '"']
const make = () => Array.from({ length: rand(60) }, () => words[rand(words.length)]).join("")
for (let i = 0; i < 20000; i++) {
  const before = make()
  const after = make()
  assert.equal(apply(before, textChanges(before, after)), after, JSON.stringify({ before, after }))
}
// Re-indenting changes only the whitespace, so a cursor inside a word stays in it.
const changes = textChanges("x=1\nif x:\n  y( 'a' )\n", 'x = 1\nif x:\n    y("a")\n')
assert.ok(changes.every((c) => !/[xy]/.test("x=1\nif x:\n  y( 'a' )\n".slice(c.from, c.to))))
console.log("textdiff ok")
