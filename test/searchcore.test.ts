import assert from "node:assert/strict"
import { SearchQuery } from "@codemirror/search"
import { FileCache, findHits, HitCache, replacements, replaceInDiskText, textOf, type FileStamp } from "../src/search-core.ts"
import { sharedFolder } from "../src/filekind.ts"

// sharedFolder
assert.equal(sharedFolder([]), null)
assert.equal(sharedFolder(["/a/b/x"]), "/a/b")
assert.equal(sharedFolder(["/a/b/x", "/a/b/y"]), "/a/b")
assert.equal(sharedFolder(["/a/b/x", "/a/c/y"]), null)
assert.equal(sharedFolder(["/a/b/x", "/a/b/c/y"]), null)
assert.equal(sharedFolder(["/x"]), "/")

// matching and replacing follow the find box
const doc = textOf("Foo foo foobar\r\nbar foo")
const q = (search: string, extra = {}) => new SearchQuery({ search, ...extra })
assert.equal(findHits(doc, q("foo")).length, 4)
assert.equal(findHits(doc, q("foo", { caseSensitive: true })).length, 3)
assert.equal(findHits(doc, q("foo", { wholeWord: true })).length, 3)
assert.deepEqual(findHits(doc, q("foo")).at(-1), { from: 19, to: 22, line: 1, col: 4, lineText: "bar foo" })
assert.equal(findHits(doc, q("(", { regexp: true })).length, 0)
assert.equal(findHits(doc, q("")).length, 0)
assert.deepEqual(replacements(textOf("ab12"), q("([a-z]+)(\\d+)", { regexp: true, replace: "$2-$1" })), [{ from: 0, to: 4, insert: "12-ab" }])
assert.equal(replaceInDiskText("a x\r\nx\r\n", replacements(textOf("a x\r\nx\r\n"), q("x", { replace: "y" }))), "a y\r\ny\r\n")
assert.equal(replaceInDiskText("x\n", replacements(textOf("x\n"), q("x", { replace: "1\\n2" }))), "1\n2\n")

// hits are kept while the text is the same one
const cache = new HitCache()
const first = cache.get("k", doc, q("foo"))
assert.equal(cache.get("k", doc, q("foo")), first)
cache.get("k", doc, q("bar"))
assert.equal(cache.get("k", doc, q("foo")), first, "an earlier query is still cached")
assert.notEqual(cache.get("k", textOf("foo"), q("foo")), first)

// files are only read again when they change
let disk: (FileStamp & { text: string })[] = [
  { path: "a", mtime: 1, size: 1, text: "a" },
  { path: "b", mtime: 1, size: 1, text: "b" },
  { path: "skip", mtime: 1, size: 1, text: "" },
]
const reads: string[] = []
const files = new FileCache({
  scan: async () => disk.map(({ path, mtime, size }) => ({ path, mtime, size })),
  read: async (paths) => {
    reads.push(...paths)
    return paths.map((p) => ({ text: disk.find((d) => `/r/${d.path}` === p)!.text, error: null }))
  },
})
const sync = () => files.sync("/r", [], (rel) => rel === "skip")
assert.equal(await sync(), true)
assert.deepEqual(reads, ["/r/a", "/r/b"])
assert.equal(await sync(), false)
assert.equal(reads.length, 2)
disk[1] = { path: "b", mtime: 2, size: 1, text: "B" }
assert.equal(await sync(), true)
assert.deepEqual(reads.slice(2), ["/r/b"])
disk = [disk[0]]
assert.equal(await sync(), true)
assert.deepEqual([...files.files.keys()], ["/r/a"])
console.log("search ok")
