import { invoke } from "@tauri-apps/api/core"
import { padBlankLines } from "./pybrace-core.ts"
import type { Settings } from "./settings.ts"
import { formatterKey } from "./filekind.ts"

/**
 * Run every formatter configured for this file, in the order given in the settings (`formatters`, keyed by
 * extension, else by its "#!" line as "#!sh", else "*").
 */
export async function runFormatters(
  text: string,
  path: string,
  settings: Settings,
  autoregex: (text: string) => Promise<string>,
): Promise<string> {
  const key = formatterKey(settings.formatters, path, text.split("\n", 1)[0])
  if (key === null) throw new Error(`No formatters configured for ${path} (settings "formatters": its extension, its "#!" line, or "*")`)
  const steps = settings.formatters[key]
  for (const step of steps) {
    if (step === "autoregex") {
      text = await autoregex(text)
    } else if (step === "pybrace") {
      text = padBlankLines(text)
    } else {
      const def = settings.formatterDefs[step]
      if (!def) {
        throw new Error(`Unknown formatter "${step}" (in formatters "${key}"): add it to "formatterDefs" in settings.jsonc`)
      }
      const out = await invoke<string>("run_formatter", {
        program: def.program,
        args: def.args.map((a) => a.replace("{file}", path)),
        input: text,
      })
      // A formatter that edits the file in place (instead of reading stdin and printing to stdout) prints nothing.
      if (out === "" && text.trim() !== "") {
        throw new Error(
          `Formatter "${step}" printed nothing for a non-empty file. It must read stdin and write the result to stdout (for nixfmt: ["--filename", "{file}", "-"]).`,
        )
      }
      text = out
    }
  }
  return text
}
