import { analyze, formatEdits, padBlankLines } from "../src/pybrace-core.ts"
import assert from "node:assert/strict"

const src = `def f(x):
    if x:
        a = 1
    else:
        b = 2

    return 3


class A:
    def g(self):
        pass
`
const lines = src.split("\n")
const { opens, closes } = analyze(lines)
console.log("opens", opens)
console.log("closes", closes)

// def f, if, else, class, def g
assert.equal(opens.length, 5)
assert.deepEqual(
  opens.map((o) => o.depth),
  [0, 1, 1, 0, 1],
)
assert.equal(closes.length, 5)
// "else:" block ends before "return 3" -> close on the blank line 5 (index 5)
assert.ok(closes.some((c) => c.line === 5 && c.indent === 4))

// unformatted code needs blank lines inserted
const bad = ["def f():", "    if 1:", "        x", "y = 2"]
const edits = formatEdits(bad)
console.log("edits", edits)
assert.deepEqual(edits, [{ line: 3, newlines: 2 }])

// after formatting, analyze must not throw and give each close its own line
const fixed = ["def f():", "    if 1:", "        x", "", "", "y = 2"]
const a = analyze(fixed)
assert.deepEqual(
  a.closes.map((c) => c.line).sort(),
  [3, 4],
)
assert.equal(padBlankLines(bad.join("\n")), fixed.join("\n"))
console.log("ok")
