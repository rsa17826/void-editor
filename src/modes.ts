// The languages ^k m offers. A chosen language makes a file count as one with that extension: highlighting, indent,
// formatters and language servers all follow it.

export interface Mode {
  ext: string
  label: string
  /** "#!" names a language server may select this language by. */
  interpreters: string[]
}

const mode = (ext: string, label: string, ...interpreters: string[]): Mode => ({ ext, label, interpreters })

export const MODES: Mode[] = [
  mode("py", "Python", "python", "python3", "pypy", "pypy3"),
  mode("js", "JavaScript", "node", "nodejs", "deno", "bun"),
  mode("jsx", "JavaScript JSX"),
  mode("ts", "TypeScript"),
  mode("tsx", "TypeScript JSX"),
  mode("json", "JSON"),
  mode("jsonc", "JSON with Comments"),
  mode("jsonl", "JSON Lines"),
  mode("go", "Go"),
  mode("rs", "Rust"),
  mode("html", "HTML"),
  mode("css", "CSS"),
  mode("md", "Markdown"),
  mode("yaml", "YAML"),
  mode("toml", "TOML"),
  mode("nix", "Nix"),
  mode("sh", "Shell", "sh", "bash", "zsh", "dash", "ksh"),
  mode("rb", "Ruby", "ruby"),
  mode("pl", "Perl", "perl"),
  mode("txt", "Plain Text"),
]

/** MODES plus one for every extension a configured language server handles that is not among them. */
export function allModes(serverExtensions: string[]): Mode[] {
  const extra = [...new Set(serverExtensions)].filter((e) => e !== "*" && !MODES.some((m) => m.ext === e))
  return [...MODES, ...extra.sort().map((e) => mode(e, e))]
}
