import { invoke } from "@tauri-apps/api/core"
import { padBlankLines } from "./pybrace-core.ts"

export interface Formatter {
  program: string
  args: string[] // "{file}" is replaced by the file path
  /** Extra pure text pass run on the formatter's output. */
  after?: (text: string) => string
}

// File extension -> formatter. Add more here, e.g. rs: { program: "rustfmt", args: ["--emit", "stdout"] }.
export const formatters: Record<string, Formatter> = {
  py: {
    program: "ruff",
    args: ["format", "--stdin-filename", "{file}", "-"],
    after: padBlankLines, // pybrace wants one blank line per closed block
  },
}

export async function formatText(
  text: string,
  path: string,
): Promise<string> {
  const ext = path.split(".").pop()!
  const f = formatters[ext]
  if (!f) throw new Error(`No formatter configured for .${ext} files (see src/formatters.ts)`)
  const out = await invoke<string>("run_formatter", {
    program: f.program,
    args: f.args.map((a) => a.replace("{file}", path)),
    input: text,
  })
  return f.after ? f.after(out) : out
}
