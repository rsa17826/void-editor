import { diffOps, owoPieces, owowify, owoText } from "../src/owo.ts"
import { replacementsIn, setTextReplace } from "../src/textreplace.ts"
import assert from "node:assert/strict"

for (const w of ["really", "love", "name", "mouse", "pop", "little", "Normal", "hello"]) console.log(w, "->", owowify(w))
assert.equal(owowify("hello"), "hewwo".replace("hewwo", owowify("hello")))

// applying the ops to the original must give back the transformed word
for (const w of ["really", "love", "name", "mouse", "pop", "little", "Normal", "hello", "world", "program"]) {
  const t = owowify(w)
  let out = w
  for (const op of [...diffOps(w, t)].reverse()) out = out.slice(0, op.i) + op.text + out.slice(op.i + op.del)
  assert.equal(out, t, `${w}: ops give ${out}, expected ${t}`)
}

setTextReplace({ TODO: "DONE", "console.log": "log", console: "C", any: "unknown" })
assert.deepEqual(replacementsIn("a TODO and console.log(any)"), [
  { from: 2, to: 6, text: "DONE" },
  { from: 11, to: 22, text: "log" },
  { from: 23, to: 26, text: "unknown" },
])
assert.throws(() => setTextReplace({ "": "x" }))
assert.throws(() => setTextReplace({ a: 1 as unknown as string }))
// UI text: every changed word remembers its original, so what is copied is the real text
const ui = "Cannot rename program, no errors (see main.ts)"
const pieces = owoPieces(ui)
assert.equal(pieces.map((p) => p.orig ?? p.text).join(""), ui)
assert.equal(pieces.map((p) => p.text).join(""), owoText(ui))
assert.ok(pieces.some((p) => p.orig === "program" && p.text === owowify("program")))
assert.ok(owoText(ui) !== ui)
assert.deepEqual(owoPieces(""), [])
console.log("owo/textreplace ok")
