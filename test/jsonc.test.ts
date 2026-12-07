import { stripJsonc } from "../src/settings.ts"
import assert from "node:assert/strict"
const src = `{
  // comment
  "a": "x // not a comment, \\" still string",
  /* block */ "b": [1, 2,],
  "c": { "d": 1, },
}`
assert.deepEqual(JSON.parse(stripJsonc(src)), { a: 'x // not a comment, " still string', b: [1, 2], c: { d: 1 } })
assert.deepEqual(JSON.parse(stripJsonc("{}")), {})
console.log("jsonc ok")
