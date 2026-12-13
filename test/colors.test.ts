import { colorsInLine, freshState } from "../src/colors.ts"
import assert from "node:assert/strict"

const hex = (t: string) => colorsInLine(t, freshState()).map((s) => t.slice(s.from, s.to))
assert.deepEqual(hex("a #f00 b #f0a3 c #ff8800 d #ff880080"), ["#f00", "#f0a3", "#ff8800", "#ff880080"])
assert.deepEqual(hex("&#123; abc#fff #ggg #12345 color:#FfF;"), ["#FfF"])

const st = freshState()
const a = colorsInLine("\x1b[31mred\x1b[0m plain \\e[1;38;5;196mbold", st)
assert.deepEqual(a.map((s) => [!!s.marker, s.css]), [
  [true, "opacity:0.35;"], [false, "color:#cd3131;"], [true, "opacity:0.35;"], [true, "opacity:0.35;"], [false, "color:#ff0000;font-weight:bold;"],
])
// state carries to the next line
assert.equal(colorsInLine("still", st)[0].css, "color:#ff0000;font-weight:bold;")
assert.equal(colorsInLine("␛[38;2;1;2;3;48;5;21mx", freshState()).at(-1)!.css, "color:#010203;background-color:#0000ff;")
console.log("colors ok")
