import { applyRules, fixText, languageIdFor } from "../src/autoregex.ts"
import assert from "node:assert/strict"

const base = { filePath: "/p/a.py", workspaceRule: null, globalRule: { path: "/g/replace.regex", text: null }, noReplace: false }
const py = languageIdFor("/p/a.py")
assert.equal(py, "python")
assert.equal(languageIdFor("/p/replace.regex"), null)

// 1. comment rule only affects text after it, not the rule itself
let r = applyRules({ ...base, lang: py, text: "# @name t\n# @regex foo\n# @replace bar\n# @endregex\nx = foo\nfoo()\n" })
assert.equal(r.text, "# @name t\n# @regex foo\n# @replace bar\n# @endregex\nx = bar\nbar()\n")
assert.deepEqual(r.errors, [])

// 2. capture groups + untilfail
r = applyRules({ ...base, lang: py, text: "# @regex \\(\\(\n# @replace (\n# @untilfail\n# @endregex\nf((((x\n" })
assert.equal(r.text.split("\n")[4], "f(x")

// 3. @js
r = applyRules({ ...base, lang: py, text: "# @js\n# return [...text.matchAll(/two/g)].map(m => ({start: m.index, end: m.index + 3, text: 'TWO'}))\n# @endjs\none two three\n" })
assert.equal(r.text.split("\n")[3], "one TWO three")
assert.deepEqual(r.errors, [])

// 4. diagnostics: no replacement happens with noReplace, offsets are absolute
const src = "# @regex TODO\n# @warn found a todo\n# @endregex\nx = 1  # TODO later\n"
r = applyRules({ ...base, lang: py, text: src, noReplace: true })
assert.equal(r.diagnostics.length, 1)
assert.equal(src.slice(r.diagnostics[0].from, r.diagnostics[0].to), "TODO")
assert.equal(r.diagnostics[0].severity, "warning")
assert.equal(r.diagnostics[0].message, "found a todo")

// 5. workspace rule file with @file filter
const ws = { path: "/p/replace.regex", text: "@name w\n@file \\.py$\n@regex cat\n@replace dog\n@endregex\n\n@name j\n@file \\.js$\n@regex dog\n@replace fish\n@endregex\n" }
r = applyRules({ ...base, lang: py, text: "cat\n", workspaceRule: ws })
assert.equal(r.text, "dog\n")
r = applyRules({ ...base, filePath: "/p/a.js", lang: "javascript", text: "cat dog\n", workspaceRule: ws })
assert.equal(r.text, "cat fish\n")

// 6. a bad regex is reported, not thrown
r = applyRules({ ...base, lang: py, text: "# @regex (\n# @replace x\n# @endregex\nabc\n" })
assert.equal(r.errors.length, 1)
assert.equal(r.text.split("\n")[3], "abc")

// 7. rule file edited directly: rules apply to text after themselves
r = applyRules({ ...base, filePath: "/p/replace.regex", lang: null, text: "@regex a\n@replace b\n@endregex\n\na a\n", workspaceRule: { path: "/p/replace.regex", text: "stale" } })
console.log(JSON.stringify(r.text))
assert.ok(r.text.startsWith("@regex a\n@replace b\n@endregex\n"))
assert.ok(r.text.endsWith("b b\n") || r.text.endsWith("a a\n"))
// 8. @warn with several @replace: each is a fix for the diagnostic, and none is applied by itself
const fixSrc = "# @regex \\b(var)\\b (\\w+)\n# @warn use let\n# @errgroup 1\n# @replace let $2\n# @replace const $2\n# @endregex\nvar x = 1\n"
for (const noReplace of [true, false]) {
  r = applyRules({ ...base, lang: py, text: fixSrc, noReplace })
  assert.equal(r.text, fixSrc, "a rule with @warn never replaces on its own")
  assert.deepEqual(r.errors, [])
  assert.equal(r.diagnostics.length, 1)
}
const d = r.diagnostics[0]
assert.equal(fixSrc.slice(d.from, d.to), "var")
assert.deepEqual(d.fixes.map((f) => f.replace), ["let $2", "const $2"])
// the fix replaces the whole match ("var x"), not just the @errgroup part
assert.deepEqual(d.fixes.map((f) => fixText(fixSrc, f, d.from - f.before, d.to + f.after)), ["let x", "const x"])
assert.throws(() => fixText("let x = 1\n", d.fixes[0], d.from - d.fixes[0].before, d.to + d.fixes[0].after), /changed/)
// @replace before the @warn means the same
r = applyRules({ ...base, lang: py, text: "# @regex TODO\n# @replace DONE\n# @warn todo\n# @endregex\nTODO\n", noReplace: false })
assert.equal(r.text.split("\n")[4], "TODO")
assert.deepEqual(r.diagnostics[0].fixes.map((f) => f.replace), ["DONE"])
// no diagnostic at all: still only the first @replace is used, and the rest is reported
r = applyRules({ ...base, lang: py, text: "# @regex a\n# @replace b\n# @replace c\n# @endregex\na\n" })
assert.equal(r.text.split("\n")[4], "b")
assert.equal(r.errors.length, 1)
// a plain diagnostic has no fixes
r = applyRules({ ...base, lang: py, text: src, noReplace: true })
assert.deepEqual(r.diagnostics[0].fixes, [])
console.log("autoregex ok")
