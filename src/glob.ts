/** Convert a VS Code style glob (`**`, `*`, `?`, `{a,b}`) to a RegExp anchored at both ends. */
export function globToRegExp(glob: string): RegExp {
  let re = ""
  let depth = 0
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++
        if (glob[i + 1] === "/") {
          i++
          re += "(?:.*/)?"
        } else {
          re += ".*"
        }
      } else {
        re += "[^/]*"
      }
    } else if (c === "?") {
      re += "[^/]"
    } else if (c === "{") {
      depth++
      re += "(?:"
    } else if (c === "}" && depth > 0) {
      depth--
      re += ")"
    } else if (c === "," && depth > 0) {
      re += "|"
    } else {
      re += c.replace(/[.+^$()|[\]\\{}]/g, "\\$&")
    }
  }
  if (depth !== 0) throw new Error(`Unbalanced { in glob "${glob}"`)
  return new RegExp(`^${re}$`)
}

/** A path is excluded when it, or any folder above it, matches a pattern (like VS Code's files.exclude). */
export function makeExcluder(exclude: Record<string, boolean>): (relPath: string) => boolean {
  const res = Object.entries(exclude)
    .filter(([, on]) => on === true)
    .map(([glob]) => globToRegExp(glob))
  return (relPath) => {
    const parts = relPath.split("/")
    let prefix = ""
    for (const part of parts) {
      prefix = prefix ? `${prefix}/${part}` : part
      if (res.some((r) => r.test(prefix))) return true
    }
    return false
  }
}

/** Bare folder names from patterns like "**\/node_modules": the directory walk skips these entirely. */
export function prunableNames(exclude: Record<string, boolean>): string[] {
  const names: string[] = []
  for (const [glob, on] of Object.entries(exclude)) {
    const m = on === true && /^\*\*\/([^/*?{}[\]]+)$/.exec(glob)
    if (m) names.push(m[1])
  }
  return names
}
