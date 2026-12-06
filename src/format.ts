import { invoke } from "@tauri-apps/api/core"
import { padBlankLines } from "./pybrace-core.ts"
import type { Settings } from "./settings.ts"

/**
 * Run every formatter configured for this file, in the order given in the settings
 * (`formatters`, keyed by extension, falling back to "*").
 */
export async function runFormatters(
  text: string,
  path: string,
  settings: Settings,
  autoregex: (text: string) => Promise<string>,
): Promise<string> {
  const ext = path.includes(".") ? path.split(".").pop()! : ""
  const steps = settings.formatters[ext] ?? settings.formatters["*"]
  if (!steps) throw new Error(`No formatters configured for .${ext} files (settings "formatters")`)
  for (const step of steps) {
    if (step === "autoregex") {
      text = await autoregex(text)
    } else if (step === "pybrace") {
      text = padBlankLines(text)
    } else {
      const def = settings.formatterDefs[step]
      if (!def) {
        throw new Error(`Unknown formatter "${step}" for .${ext}: add it to "formatterDefs" in settings.json`)
      }
      text = await invoke<string>("run_formatter", {
        program: def.program,
        args: def.args.map((a) => a.replace("{file}", path)),
        input: text,
      })
    }
  }
  return text
}
