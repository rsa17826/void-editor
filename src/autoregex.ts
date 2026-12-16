// Port of the auto-regex VS Code extension's rule engine (no editor API).
// Rules live in comments of the edited file, in <workspace>/replace.regex and in the global replace.regex.

/** A replacement offered for a diagnostic (an `@replace` that follows its `@info`/`@warn`/`@error`). */
export interface Fix {
  /** The replacement text, as in `@replace` (`$1` etc. work). */
  replace: string
  regex: string
  flags: string
  /** How far the whole match starts before the diagnostic's range, and ends after it (they differ when `@errgroup` is used). */
  before: number
  after: number
}

export interface Diag {
  from: number
  to: number
  severity: "info" | "warning" | "error"
  message: string
  fixes: Fix[]
}

export interface Chunk {
  match: string
  start: number
  length: number
}

export interface RuleOptions {
  text: string
  lang: string | null // language id of the edited file; null for .regex rule files
  filePath: string
  workspaceRule: { path: string; text: string | null } | null
  globalRule: { path: string; text: string | null }
  noReplace: boolean
}

export interface RuleResult {
  text: string
  diagnostics: Diag[]
  errors: string[] // rule errors; the caller shows them
}

const regexCache = new Map<string, string>()
const jsCache = new Map<string, { start: number; end: number; text: string }[]>()
const tokenCache = new Map<string, { token: string; value: string; string: string }[]>()

function regrep(a: string, s: RegExp, d: string): string {
  const key = a + "||" + s.source + "||" + s.flags + "||" + d
  const hit = regexCache.get(key)
  if (hit !== undefined) return hit
  const result = a.replace(s, d)
  if (regexCache.size > 5000) regexCache.clear()
  regexCache.set(key, result)
  return result
}

function runJs(code: string, text: string): { start: number; end: number; text: string }[] {
  const key = code + "||" + text
  const hit = jsCache.get(key)
  if (hit) return hit
  const fn = new Function("text", code)
  const result = fn(text)
  if (!Array.isArray(result)) {
    throw new Error(`@js block must return an array of {start, end, text}, got ${typeof result}`)
  }
  for (const m of result) {
    if (typeof m?.start !== "number" || typeof m?.end !== "number" || typeof m?.text !== "string") {
      throw new Error(
        `@js block returned an invalid match: ${JSON.stringify(m)} — each match needs a numeric start, numeric end, and string text`,
      )
    }
    if (!Number.isInteger(m.start) || !Number.isInteger(m.end) || m.start < 0 || m.end < m.start || m.end > text.length) {
      throw new Error(
        `@js block returned an out-of-range match: ${JSON.stringify(m)} — start and end are absolute offsets into text (length ${text.length}) with 0 <= start <= end <= text.length; end is exclusive`,
      )
    }
  }
  if (jsCache.size > 200) jsCache.clear()
  jsCache.set(key, result)
  return result
}

/**
 * What `fix` replaces the match that is at text[from, to) with. Throws when the text no longer has that match there
 * (it was edited since the diagnostic was made).
 */
export function fixText(text: string, fix: Fix, from: number, to: number): string {
  const re = new RegExp(fix.regex, fix.flags.replace(/[gdy]/g, "") + "y")
  re.lastIndex = from
  const m = re.exec(text)
  if (m === null || m[0].length !== to - from) {
    throw new Error(`The text changed since this problem was found: /${fix.regex}/ no longer matches at ${from}`)
  }
  re.lastIndex = from
  const replaced = text.replace(re, fix.replace)
  return replaced.slice(from, replaced.length - (text.length - to))
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

const EXT_LANG: Record<string, string> = {
  py: "python",
  pyi: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  java: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  hpp: "cpp",
  css: "css",
  gd: "gdscript",
  ahk: "ahk",
  ahk2: "ahk2",
  ah2: "ah2",
  html: "html",
  htm: "html",
}

/** Language id used to find comments; null means a .regex rule file; "" has no comment syntax. */
export function languageIdFor(path: string | null): string | null {
  const name = (path ?? "untitled.py").split(/[\\/]/).pop()!
  const ext = name.includes(".") ? name.split(".").pop()! : ""
  if (ext === "regex") return null
  return EXT_LANG[ext] ?? ""
}

export function detectComments(text: string, LANG: string | null): Chunk[] {
  const comments: Chunk[] = []
  text = text.replaceAll("\r\n", "\n")
  let lineComment: string | undefined
  let blockCommentStart: string | undefined
  let blockCommentEnd: string | undefined

  switch (LANG) {
    case "typescript":
    case "javascript":
    case "java":
    case "c":
    case "cpp":
      lineComment = "//"
      blockCommentStart = "/*"
      blockCommentEnd = "*/"
      break
    case "css":
      blockCommentStart = "/*"
      blockCommentEnd = "*/"
      break
    case "python":
    case "gdscript":
      lineComment = "#"
      blockCommentStart = '"""'
      blockCommentEnd = '"""'
      break
    case "ahk":
    case "ahk2":
    case "ah2":
      lineComment = ";"
      break
    case "html":
      blockCommentStart = "<!--"
      blockCommentEnd = "-->"
      break
    case null:
      lineComment = ""
      break
  }
  if (LANG === null) {
    const blockCommentRegex = /(?:^(?!\s*$).+\n?)+/gm
    const countOpens = (str: string) => (str.match(/(?:^|\n)@(?:regex|js)\b/g) || []).length
    const countCloses = (str: string) => (str.match(/(?:^|\n)@(?:endregex|endjs)\b/g) || []).length
    const raw = [...(text + "\n").matchAll(blockCommentRegex)].map((match) => ({
      match: match[0],
      length: match[0].length,
      start: match.index!,
    }))
    // A blank line inside an unclosed @regex/@js block must not split it, so keep merging
    // consecutive chunks while the accumulated text opens more blocks than it closes.
    const merged: Chunk[] = []
    for (const chunk of raw) {
      const last = merged[merged.length - 1]
      if (last && countOpens(last.match) > countCloses(last.match)) {
        const gap = text.slice(last.start + last.length, chunk.start)
        last.match += gap + chunk.match
        last.length += gap.length + chunk.length
        continue
      }
      merged.push({ ...chunk })
    }
    comments.push(...merged)
    return comments
  }
  if (lineComment !== undefined) {
    const lineCommentRegex = new RegExp(
      `^( *)(?:${escapeRegExp(lineComment)}$|${escapeRegExp(lineComment)}${lineComment ? " " : ""}.*)(\\r?\\n\\1(?:${escapeRegExp(lineComment)}$|${escapeRegExp(lineComment)} .*))*`,
      "gm",
    )
    for (const match of [...text.matchAll(lineCommentRegex)]) {
      comments.push({
        match: String(match[0]).replaceAll(new RegExp(`^ *${escapeRegExp(lineComment)}(?: |$)`, "gm"), ""),
        start: match.index!,
        length: match[0].length,
      })
    }
  }
  if (blockCommentStart && blockCommentEnd) {
    const blockCommentRegex = new RegExp(
      `(?<=${escapeRegExp(blockCommentStart)})[\\s\\S]*?(?=${escapeRegExp(blockCommentEnd)})`,
      "g",
    )
    let match
    while ((match = blockCommentRegex.exec(text)) !== null) {
      comments.push({ match: match[0], length: match[0].length, start: match.index })
    }
  }
  return comments
}

function gettoken(match: string): { token: string; value: string; string: string }[] {
  const hit = tokenCache.get(match)
  if (hit) return hit
  const strs = match.replaceAll("ƒ", "").split("\n")
  const temparr: string[] = []
  for (const str of strs) {
    if (str.startsWith("@")) temparr.push(str)
    else if (temparr.length > 0) temparr.push(temparr.pop() + "\n" + str)
  }
  const result = temparr.map((e) => ({
    token: e.match(/^@(\w+)/)?.[1] ?? "",
    value: e.match(/^@\w+ ?([^]*)$/)?.[1] ?? "",
    string: e,
  }))
  if (tokenCache.size > 2000) tokenCache.clear()
  tokenCache.set(match, result)
  return result
}

type Tok = { token: string; value: string | undefined; end: number | undefined }

export function applyRules(opts: RuleOptions): RuleResult {
  const { lang, filePath, noReplace } = opts
  const text = opts.text.replaceAll("\r\n", "\n")
  const comments = detectComments(text, lang)
  const diagnostics: Diag[] = []
  const errors: string[] = []
  let newText = text
  let mode = "inactive"
  let startreg = ""
  let replace = ""
  let replaces: string[] = [] // every @replace of the rule being read

  const tokens: Tok[] = []
  function pushChunkTokens(chunk: Chunk, startsAfterChunk: boolean) {
    // Carried-over state (like @file) is reset only after a completed @endregex.
    const prev = tokens[tokens.length - 1]
    if (prev && prev.token === "endregex") tokens.push({ token: "!reset", value: undefined, end: undefined })
    // A rule written in the edited document only applies after the chunk that defines it.
    const end = startsAfterChunk ? chunk.start + chunk.length : 0
    for (const t of gettoken(chunk.match)) tokens.push({ token: t.token, value: t.value, end })
  }
  for (const c of comments) pushChunkTokens(c, true)

  if (opts.workspaceRule) {
    const self = opts.workspaceRule.path === filePath
    const ruleText = self ? text : opts.workspaceRule.text
    if (ruleText !== null) for (const part of detectComments(ruleText, null)) pushChunkTokens(part, self)
  }
  {
    const self = opts.globalRule.path === filePath
    const ruleText = self ? text : opts.globalRule.text
    if (ruleText !== null) for (const part of detectComments(ruleText, null)) pushChunkTokens(part, self)
  }

  const normPath = filePath.replaceAll("\\", "/")
  let flags = "gm"
  let name = "unnamed regex"
  let untilfail = false
  let full = false
  let isJs = false
  let jsCode = ""
  let fileMatchRequirement: string | undefined
  let diagSeverity: Diag["severity"] = "error"
  let diagMessage = ""
  let errgroup = 0
  let regex: RegExp = /(?:)/

  const fileMismatch = () => !!fileMatchRequirement && !new RegExp(fileMatchRequirement, "i").test(normPath)

  for (const { token, value, end } of tokens) {
    if (token === "!reset" && value === undefined) {
      fileMatchRequirement = undefined
      name = "unnamed regex"
      continue
    }
    const v = value as string
    const at = end as number
    if (token === "noregex") break
    if ((mode === "replacing" || mode === "started") && token === "untilfail") {
      untilfail = true
    } else if ((mode === "inactive" || mode === "replacing" || mode === "started") && token === "file") {
      fileMatchRequirement = v
    } else if ((mode === "replacing" || mode === "started") && token === "full") {
      full = true
    } else if ((mode === "replacing" || mode === "started") && token === "flags") {
      flags = v
    } else if (mode === "inactive" && token === "name") {
      name = v
    } else if (mode === "inactive" && token === "regex") {
      mode = "started"
      flags = "gm"
      untilfail = false
      full = false
      isJs = false
      replaces = []
      startreg = v
    } else if (mode === "inactive" && token === "js") {
      mode = "started"
      flags = "gm"
      untilfail = false
      full = false
      isJs = true
      replaces = []
      startreg = ""
      jsCode = v
    } else if (mode === "started" && isJs && token === "endjs") {
      if (fileMismatch() || noReplace) {
        name = "unnamed regex"
        mode = "inactive"
        isJs = false
        continue
      }
      try {
        // Offsets returned by the js are absolute within the text it was given, which starts at `from`.
        const from = full ? 0 : at
        const target = newText.substring(from)
        const jsMatches = runJs(jsCode, target)
        if (jsMatches.length) {
          let replaced = target
          let limit = target.length
          for (const m of [...jsMatches].sort((a, b) => b.start - a.start)) {
            if (m.end > limit) {
              throw new Error(`@js matches overlap: ${JSON.stringify(m)} runs into a later match starting at ${limit}`)
            }
            replaced = replaced.substring(0, m.start) + m.text + replaced.substring(m.end)
            limit = m.start
          }
          newText = newText.substring(0, from) + replaced
        }
      } catch (e) {
        mode = "inactive"
        isJs = false
        errors.push(`@error ${name}\n@js\n${jsCode}\n${(e as Error).message}`)
        continue
      }
      name = "unnamed regex"
      mode = "inactive"
      isJs = false
    } else if ((mode === "started" || mode === "replacing" || mode === "diagnosing") && token === "replace") {
      // With an @info/@warn/@error every @replace is a fix offered for it; without one only the first is used.
      replaces.push(v)
      replace = replaces[0]
      if (mode === "started") mode = "replacing"
    } else if ((mode === "started" || mode === "replacing") && (token === "info" || token === "warn" || token === "error")) {
      mode = "diagnosing"
      diagMessage = v
      diagSeverity = token === "info" ? "info" : token === "warn" ? "warning" : "error"
    } else if (mode === "diagnosing" && token === "errgroup") {
      errgroup = Number(v)
    } else if (mode === "diagnosing" && token === "endregex") {
      if (fileMismatch()) {
        mode = "inactive"
        continue
      }
      try {
        const searchOffset = full ? 0 : at
        const textAfterEnd = newText.substring(searchOffset)
        const re = new RegExp(startreg, flags.replace("d", "") + "d")
        for (const match of textAfterEnd.matchAll(re)) {
          const indices = (match as RegExpMatchArray & { indices?: [number, number][] }).indices?.[errgroup]
          if (!indices) {
            throw new Error(
              `regex group ${errgroup} has no indices for match ${JSON.stringify(match[0])} — check errgroup in the "diagnosing" config`,
            )
          }
          const [startidx, endidx] = indices
          const msg = diagMessage.replace(/(?<!\w)!ln\.(\d)(?!\w)/g, (_, ln) => {
            const groupIndices = (match as RegExpMatchArray & { indices?: [number, number][] }).indices![Number(ln)]
            if (!groupIndices) {
              throw new Error(`regex group ${ln} referenced in "!ln.${ln}" has no indices for match ${JSON.stringify(match[0])}`)
            }
            return String(newText.slice(0, searchOffset + groupIndices[0]).split("\n").length)
          })
          const matchFrom = searchOffset + match.index!
          diagnostics.push({
            from: searchOffset + startidx,
            to: searchOffset + endidx,
            severity: diagSeverity,
            message: regrep(match[0], re, msg) || name,
            fixes: replaces.map((r) => ({
              replace: r,
              regex: startreg,
              flags,
              before: searchOffset + startidx - matchFrom,
              after: matchFrom + match[0].length - (searchOffset + endidx),
            })),
          })
        }
      } catch (e) {
        mode = "inactive"
        errors.push(`@error ${name}\n/${startreg}/${flags}\n${(e as Error).message}`)
        continue
      }
      mode = "inactive"
      errgroup = 0
      diagSeverity = "error"
      diagMessage = ""
      replaces = []
    } else if (mode === "replacing" && token === "endregex") {
      if (noReplace || fileMismatch()) {
        name = "unnamed regex"
        mode = "inactive"
        continue
      }
      if (replaces.length > 1) {
        errors.push(`${name}: only the first @replace is applied; with several @replace the rule needs an @info, @warn or @error, and each is offered as a fix`)
      }
      try {
        regex = new RegExp(startreg, flags)
        if (untilfail && regrep("", regex, "TEMP") === "TEMP") {
          errors.push(`${name}: /${startreg}/ matches empty strings. 'untilfail' disabled to prevent freeze.`)
          untilfail = false
        }
      } catch (e) {
        mode = "inactive"
        errors.push(`@error ${name}\n/${startreg}/${flags}\n${(e as Error).message}`)
        continue
      }
      const from = full ? 0 : at
      let body = newText.substring(from)
      let iterations = 0
      do {
        const replaced = regrep(body, regex, replace)
        if (replaced === body) break
        body = replaced
        if (++iterations >= 3000) {
          errors.push(`${name}: too many replacements`)
          break
        }
      } while (untilfail)
      newText = newText.substring(0, from) + body
      name = "unnamed regex"
      mode = "inactive"
      replaces = []
    }
  }
  return { text: newText, diagnostics, errors }
}
