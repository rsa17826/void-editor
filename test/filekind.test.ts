import assert from "node:assert/strict"
import { extOf, formatterKey, selectorsMatch, shebangInterpreter } from "../src/filekind.ts"

// extOf
assert.equal(extOf("/a/b/main.go"), "go")
assert.equal(extOf("/a.b/script"), "") // a dot in a folder name is not an extension
assert.equal(extOf("C:\\x\\run.sh"), "sh")
assert.equal(extOf("/a/archive.tar.gz"), "gz")

// shebangInterpreter
for (const [line, want] of [
  ["#!/usr/bin/env sh", "sh"],
  ["#!/usr/bin/sh", "sh"],
  ["#!/bin/sh", "sh"],
  ["#! /bin/bash", "bash"],
  ["#!/bin/bash -e", "bash"],
  ["#!/bin/sh\r", "sh"],
  ["#!/usr/bin/env -S bash -e", "bash"],
  ["#!/usr/bin/env -i FOO=1 zsh", "zsh"],
  ["#!/usr/bin/env -u HOME dash", "dash"],
  ["#!/usr/bin/env", null],
  ["#!", null],
  ["# !/bin/sh", null],
  ["echo hi", null],
  ["", null],
] as const) assert.equal(shebangInterpreter(line), want, JSON.stringify(line))

// selectorsMatch: the example from the settings docs
const shell = { extensions: ["sh", "bash"], "#!": ["sh", "bash", "dash"] }
assert.ok(selectorsMatch(shell, "/x/run.sh", null))
assert.ok(selectorsMatch(shell, "/x/run", "dash")) // no extension, found by its #! line
assert.ok(selectorsMatch(shell, "/x/run.txt", "bash")) // wrong extension, found by its #! line
assert.ok(!selectorsMatch(shell, "/x/run", "python3"))
assert.ok(!selectorsMatch(shell, "/x/run", null))
assert.ok(selectorsMatch({ extensions: ["*"] }, "/x/anything", null))
assert.ok(selectorsMatch({ "#!": ["sh"] }, "/x/run", "sh")) // no extensions at all
assert.ok(!selectorsMatch({ "#!": ["sh"] }, "/x/run.sh", null))

// formatterKey
const table = { py: [], "#!sh": [], "*": [] }
assert.equal(formatterKey(table, "/x/a.py", "#!/bin/sh"), "py") // the extension wins
assert.equal(formatterKey(table, "/x/run", "#!/usr/bin/env sh"), "#!sh")
assert.equal(formatterKey(table, "/x/run", "#!/bin/bash"), "*") // no "#!bash" entry
assert.equal(formatterKey(table, "/x/run", "echo"), "*")
assert.equal(formatterKey({ py: [] }, "/x/run", "#!/bin/sh"), null)
assert.equal(formatterKey({ "*": [] }, "/x/file.constructor", ""), "*") // not an inherited property

console.log("filekind tests passed")
