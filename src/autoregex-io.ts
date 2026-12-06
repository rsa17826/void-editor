import { invoke } from "@tauri-apps/api/core"
import { applyRules, languageIdFor, type RuleResult } from "./autoregex.ts"
import { configDir } from "./settings.ts"

/** Run the auto-regex rules on `text`, reading <workspace>/replace.regex and the global replace.regex fresh each time. */
export async function runAutoRegex(
  text: string,
  path: string | null,
  workspace: string | null,
  noReplace: boolean,
): Promise<RuleResult> {
  const globalPath = `${await configDir()}/replace.regex`
  const workspacePath = workspace === null ? null : `${workspace}/replace.regex`
  return applyRules({
    text,
    lang: languageIdFor(path),
    filePath: path ?? "untitled.py",
    noReplace,
    workspaceRule:
      workspacePath === null
        ? null
        : { path: workspacePath, text: await invoke<string | null>("read_text_if_exists", { path: workspacePath }) },
    globalRule: { path: globalPath, text: await invoke<string | null>("read_text_if_exists", { path: globalPath }) },
  })
}
