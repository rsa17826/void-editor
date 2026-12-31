// What kind of file something is, for choosing language servers and formatters: its extension, or the interpreter
// named by its "#!" line (so a script without an extension, or with a misleading one, is still recognised).

/** The extension of a file's name without the dot ("" when the name has none). */
export function extOf(path: string): string {
  const name = path.split(/[\\/]/).pop()!
  const dot = name.lastIndexOf(".")
  return dot === -1 ? "" : name.slice(dot + 1)
}

/** `env` options that take the next word as their value (so it is not the program). */
const ENV_OPTIONS_WITH_VALUE = new Set(["-u", "--unset", "-C", "--chdir", "-P", "--default-path"])

/**
 * The interpreter a "#!" line names, as the program's bare name: "#!/bin/sh" and "#!/usr/bin/env sh" are both "sh".
 * `env` options and NAME=value words before the program ("#!/usr/bin/env -S FOO=1 bash -e") are skipped.
 * Null when the line is not a "#!" line (or names no program).
 */
export function shebangInterpreter(firstLine: string): string | null {
  const m = /^#!\s*(\S+)\s*(.*)$/.exec(firstLine.trimEnd())
  if (m === null) return null
  const bare = (p: string) => p.split("/").pop()!
  const program = bare(m[1])
  if (program !== "env") return program
  const words = m[2].split(/\s+/).filter((w) => w !== "")
  for (let i = 0; i < words.length; i++) {
    if (ENV_OPTIONS_WITH_VALUE.has(words[i])) i++
    else if (words[i].startsWith("-") || words[i].includes("=")) continue
    else return bare(words[i])
  }
  return null
}

/** A language server's selectors: file extensions ("*" is every file) and "#!" interpreter names. */
export interface FileSelectors {
  extensions?: string[]
  "#!"?: string[]
}

/** Does a server with these selectors handle `path`, whose "#!" line names `interpreter` (null when it has none)? */
export function selectorsMatch(sel: FileSelectors, path: string, interpreter: string | null): boolean {
  const ext = extOf(path)
  if ((sel.extensions ?? []).some((e) => e === ext || e === "*")) return true
  return interpreter !== null && (sel["#!"] ?? []).includes(interpreter)
}

/**
 * Which key of a `formatters` table applies to a file: its extension, else "#!<interpreter>" (as in "#!sh"), else "*".
 * Null when none of them is in the table.
 */
export function formatterKey(formatters: Record<string, unknown>, path: string, firstLine: string): string | null {
  const ext = extOf(path)
  if (Object.hasOwn(formatters, ext)) return ext
  const interpreter = shebangInterpreter(firstLine)
  if (interpreter !== null && Object.hasOwn(formatters, `#!${interpreter}`)) return `#!${interpreter}`
  return Object.hasOwn(formatters, "*") ? "*" : null
}

/** The folder that all of `files` (absolute paths) are directly in, or null when there is none or they differ. */
export function sharedFolder(files: string[]): string | null {
  const folders = new Set(files.map((f) => f.slice(0, f.lastIndexOf("/")) || "/"))
  return folders.size === 1 ? [...folders][0] : null
}
