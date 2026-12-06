import { globToRegExp, makeExcluder, prunableNames } from "../src/glob.ts"
import { pickIconId } from "../src/icon-theme.ts"
import assert from "node:assert/strict"

assert.ok(globToRegExp("**/*.pyc").test("a/b/c.pyc"))
assert.ok(globToRegExp("**/*.pyc").test("c.pyc"))
assert.ok(!globToRegExp("*.pyc").test("a/c.pyc"))
assert.ok(globToRegExp("**/{a,b}.txt").test("x/b.txt"))
assert.ok(!globToRegExp("**/{a,b}.txt").test("x/c.txt"))

const ex = makeExcluder({ "**/node_modules": true, "**/.git": true, "**/*.pyc": true, "**/keep": false })
assert.ok(ex("node_modules/x/y.js"))
assert.ok(ex("a/node_modules/x.js"))
assert.ok(ex("src/a.pyc"))
assert.ok(!ex("src/a.py"))
assert.ok(!ex("keep/a.py"))
assert.deepEqual(prunableNames({ "**/node_modules": true, "**/*.pyc": true, "**/off": false, "**/.git": true }), ["node_modules", ".git"])

const theme = { iconDefinitions: {}, file: "f", fileNames: { "package.json": "npm" }, fileExtensions: { js: "js", "test.js": "jest" } }
assert.equal(pickIconId(theme, "package.json"), "npm")
assert.equal(pickIconId(theme, "a.test.js"), "jest")
assert.equal(pickIconId(theme, "a.js"), "js")
assert.equal(pickIconId(theme, "README"), "f")
console.log("glob/icon ok")
