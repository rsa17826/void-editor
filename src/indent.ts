import { indentUnit } from "@codemirror/language"
import { EditorState } from "@codemirror/state"
import { extOf, shebangInterpreter } from "./filekind.ts"

/**
 * File extension, or "#!<interpreter>" (such as "#!sh"), -> indent: n > 0 is n spaces, n < 0 is a tab character shown n wide.
 * "*" is every other file.
 */
export type IndentTable = Record<string, number>

/** Throws a readable error for an indent table that cannot be used. */
export function checkIndentTable(table: IndentTable): void {
  if (table["*"] === undefined) throw new Error(`settings "indent" needs a "*" entry for the extensions not listed`)
  for (const [ext, n] of Object.entries(table)) {
    if (!Number.isInteger(n) || n === 0 || Math.abs(n) > 16) {
      throw new Error(`settings "indent": ${JSON.stringify(ext)} is ${JSON.stringify(n)}; use 1..16 for spaces or -1..-16 for a tab shown that wide`)
    }
  }
}

/** Extensions that share the indent of another one unless they have their own entry. */
const SAME_AS: Record<string, string> = { jsonc: "json" }

/**
 * The indent of a file: its extension's entry, else the entry for the interpreter on its "#!" line ("#!sh" for a file that
 * starts with "#!/bin/sh" or "#!/usr/bin/env sh"), else "*". A buffer without a path is treated as python, like the language is.
 */
export function indentFor(table: IndentTable, path: string | null, firstLine: string): number {
  const ext = path === null ? "py" : extOf(path).toLowerCase()
  if (Object.hasOwn(table, ext)) return table[ext]
  const same = SAME_AS[ext]
  if (same !== undefined && Object.hasOwn(table, same)) return table[same]
  const interpreter = shebangInterpreter(firstLine)
  if (interpreter !== null && Object.hasOwn(table, `#!${interpreter}`)) return table[`#!${interpreter}`]
  return table["*"]
}

/** What Tab / Shift+Tab / ^] / ^[ and auto indent use, and how wide a tab character is drawn. */
export function indentExtension(table: IndentTable, path: string | null, firstLine: string) {
  const n = indentFor(table, path, firstLine)
  return [indentUnit.of(n < 0 ? "\t" : " ".repeat(n)), EditorState.tabSize.of(Math.abs(n))]
}
