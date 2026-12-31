import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import type { LspDef } from "./settings.ts"
import { selectorsMatch, shebangInterpreter } from "./filekind.ts"
import type { Mode } from "./modes.ts"
import type { LspContentChange } from "./lspsync.ts"

export interface LspPosition {
  line: number
  character: number
}
export interface LspRange {
  start: LspPosition
  end: LspPosition
}
export interface LspDiagnostic {
  range: LspRange
  severity?: 1 | 2 | 3 | 4
  message: string
  source?: string
  /** 1 = unnecessary (unused code), 2 = deprecated */
  tags?: number[]
}
export interface LspLocation {
  path: string
  range: LspRange
}

/** One entry of a file's outline (textDocument/documentSymbol), flattened; `container` is the enclosing symbol's name. */
export interface LspSymbol {
  name: string
  kind: number
  container: string
  /** Where the name is: what to jump to. */
  range: LspRange
}

export const pathToUri = (p: string) => "file://" + p.split("/").map(encodeURIComponent).join("/")
export const uriToPath = (u: string) => {
  if (!u.startsWith("file://")) throw new Error(`unsupported uri ${u}`)
  return decodeURIComponent(u.slice(7))
}

interface Pending {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
}

class Server {
  /** How long a server may take to answer `initialize` before the user is told it probably is not a language server. */
  static startupTimeoutMs = 20000
  private nextId = 1
  private pending = new Map<number, Pending>()
  ready: Promise<void>
  /** True once the server answered `initialize`; requests that combine servers only wait for these. */
  up = false
  legend: { tokenTypes: string[]; tokenModifiers: string[] } | null = null
  /** True when the server can say in advance (textDocument/prepareRename) whether a position can be renamed. */
  canPrepareRename = false
  /** What the server wants in didChange: 1 the whole text, 2 only what changed. (Whole text when it does not say.) */
  syncKind = 1
  canRename = false
  /** uri -> latest diagnostics and the document version they were computed for */
  diagnostics = new Map<string, { version: number | undefined; items: LspDiagnostic[] }>()

  constructor(
    readonly id: string,
    readonly def: LspDef,
    root: string,
    private onDiagnostics: (uri: string) => void,
    private onApplyEdit: (edit: any) => Promise<void>,
    onStartFailed: (id: string, error: unknown) => void,
  ) {
    this.ready = this.init(root)
    this.ready.then(() => (this.up = true), () => {})
    // Reported once here; the notifications queued behind `ready` then just do not happen.
    this.ready.catch((e: unknown) => onStartFailed(id, e)) // Tauri commands reject with a plain string
    const silent = setTimeout(() => {
      const command = [def.command, ...(def.args ?? [])].join(" ")
      onStartFailed(id, new Error(`no answer to "initialize" after ${Server.startupTimeoutMs / 1000} s: is \`${command}\` a language server that speaks LSP over stdio? (a linter CLI that reads stdin is not one)`))
    }, Server.startupTimeoutMs)
    this.ready.then(() => clearTimeout(silent), () => clearTimeout(silent))
  }

  private async init(root: string): Promise<void> {
    await invoke("lsp_start", { id: this.id, program: this.def.command, args: this.def.args ?? [], cwd: root })
    const init = await this.request("initialize", {
      processId: null,
      rootUri: pathToUri(root),
      initializationOptions: this.def.initOptions,
      workspaceFolders: [{ uri: pathToUri(root), name: root.split("/").pop() }],
      capabilities: {
        workspace: { workspaceEdit: { documentChanges: false }, applyEdit: true },
        textDocument: {
          synchronization: { didSave: true },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          publishDiagnostics: { versionSupport: true, tagSupport: { valueSet: [1, 2] } },
          semanticTokens: {
            requests: { full: true },
            tokenTypes: [
              "namespace", "type", "class", "enum", "interface", "struct", "typeParameter", "parameter", "variable",
              "property", "enumMember", "event", "function", "method", "macro", "keyword", "modifier", "comment",
              "string", "number", "regexp", "operator", "decorator",
            ],
            tokenModifiers: ["declaration", "definition", "readonly", "static", "deprecated", "modification"],
            formats: ["relative"],
          },
          definition: { linkSupport: false },
          references: {},
          hover: { contentFormat: ["markdown", "plaintext"] },
          rename: { prepareSupport: true },
          codeAction: {
            codeActionLiteralSupport: {
              codeActionKind: {
                valueSet: ["quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source", "source.organizeImports"],
              },
            },
            dataSupport: true,
            resolveSupport: { properties: ["edit"] },
          },
          completion: { completionItem: { snippetSupport: false } },
        },
      },
    }, true)
    this.legend = init.capabilities.semanticTokensProvider?.legend ?? null
    this.canRename = Boolean(init.capabilities.renameProvider)
    this.canPrepareRename = init.capabilities.renameProvider?.prepareProvider === true
    const sync = init.capabilities.textDocumentSync
    this.syncKind = typeof sync === "number" ? sync : (sync?.change ?? 1)
    this.notify("initialized", {})
  }

  handle(raw: string): void {
    const msg = JSON.parse(raw)
    if (msg.method === undefined) {
      const p = this.pending.get(msg.id)
      if (!p) throw new Error(`${this.id}: response to unknown request ${msg.id}`)
      this.pending.delete(msg.id)
      if (msg.error) p.reject(new Error(`${this.id}: ${msg.error.message}`))
      else p.resolve(msg.result)
    } else if (msg.method === "textDocument/publishDiagnostics") {
      this.diagnostics.set(msg.params.uri, { version: msg.params.version, items: msg.params.diagnostics })
      this.onDiagnostics(msg.params.uri)
    } else if (msg.method === "workspace/applyEdit") {
      this.onApplyEdit(msg.params.edit).then(
        () => this.send({ jsonrpc: "2.0", id: msg.id, result: { applied: true } }),
        (e: Error) => this.send({ jsonrpc: "2.0", id: msg.id, result: { applied: false, failureReason: e.message } }),
      )
    } else if (msg.id !== undefined) {
      // Server -> client request we do not implement: answer so the server does not wait forever.
      void this.send({ jsonrpc: "2.0", id: msg.id, result: null })
    }
  }

  private send(obj: unknown): Promise<void> {
    return invoke("lsp_send", { id: this.id, message: JSON.stringify(obj) })
  }

  request(method: string, params: unknown, skipReady = false): Promise<any> {
    return (skipReady ? Promise.resolve() : this.ready).then(
      () =>
        new Promise((resolve, reject) => {
          const id = this.nextId++
          this.pending.set(id, { resolve, reject })
          this.send({ jsonrpc: "2.0", id, method, params }).catch(reject)
        }),
    )
  }

  notify(method: string, params: unknown): void {
    void this.send({ jsonrpc: "2.0", method, params })
  }
}

/** Starts every configured server for a file lazily (one per name and root) and keeps open documents in sync with all of them. */
export class LspManager {
  /** For tests: how long to wait for a server's first answer. */
  static setStartupTimeout(ms: number): void {
    Server.startupTimeoutMs = ms
  }

  private servers = new Map<string, Server>()
  private versions = new Map<string, number>() // uri -> version, the same for every server of that file
  private defs: Record<string, LspDef> = {}
  /** path -> the interpreter named by the file's "#!" line (only files that have one). */
  private interpreters = new Map<string, string>()
  /** path -> the language chosen for it, which then decides its servers instead of its name and "#!" line. */
  private modes = new Map<string, Mode>()
  onDiagnostics: (path: string) => void = () => {}
  /** A server could not be started or initialised (a missing program, say); the other servers keep working. */
  onStartFailed: (id: string, error: unknown) => void = (id, e) => {
    throw new Error(`language server ${id}: ${e instanceof Error ? e.message : String(e)}`)
  }
  /** Applies a WorkspaceEdit the server asks for (workspace/applyEdit). */
  onApplyEdit: (edit: any) => Promise<void> = () => Promise.reject(new Error("no workspace edit handler"))

  constructor() {
    void listen<{ id: string; message: string }>("lsp-message", (e) => {
      this.servers.get(e.payload.id)!.handle(e.payload.message)
    })
  }

  configure(defs: Record<string, LspDef>): void {
    for (const [name, def] of Object.entries(defs)) {
      if ((def.extensions ?? []).length === 0 && (def["#!"] ?? []).length === 0) {
        throw new Error(`lsp "${name}": give "extensions" and/or "#!" so it is known which files it handles`)
      }
    }
    this.defs = defs
  }

  /**
   * Every configured server that handles the file, in settings order: by its extension ("*" in `extensions` matches every
   * file) or by the interpreter on its "#!" line (see setFirstLine).
   */
  private defsFor(path: string): [string, LspDef][] {
    const mode = this.modes.get(path)
    if (mode !== undefined) return Object.entries(this.defs).filter(([, def]) => LspManager.defHandles(def, mode))
    const interpreter = this.interpreters.get(path) ?? null
    return Object.entries(this.defs).filter(([, def]) => selectorsMatch(def, path, interpreter))
  }

  private static defHandles(def: LspDef, mode: Mode): boolean {
    return selectorsMatch(def, `x.${mode.ext}`, null) || mode.interpreters.some((i) => (def["#!"] ?? []).includes(i))
  }

  /** Names of the configured servers that would handle a file of this language. */
  serversForMode(mode: Mode): string[] {
    return Object.entries(this.defs).filter(([, def]) => LspManager.defHandles(def, mode)).map(([name]) => name)
  }

  /** Every extension a configured server handles. */
  extensions(): string[] {
    return Object.values(this.defs).flatMap((def) => def.extensions ?? [])
  }

  /**
   * Chooses the language of `path` (null: back to its name and "#!" line). Servers of an already open file are told as in
   * setFirstLine. Returns the ids of the servers that no longer handle it.
   */
  setMode(path: string, root: string, mode: Mode | null, text: () => string): string[] {
    return this.reselect(path, root, text, () => {
      if (mode === null) this.modes.delete(path)
      else this.modes.set(path, mode)
    }).removed
  }

  /** Tells the servers of `path` it is closed and forgets it. Returns their ids. */
  close(path: string, root: string): string[] {
    if (!this.isOpen(path)) return []
    const uri = pathToUri(path)
    const servers = this.serversFor(path, root)
    for (const s of servers) this.closeIn(s, uri)
    this.versions.delete(uri)
    return servers.map((s) => s.id)
  }

  private closeIn(s: Server, uri: string): void {
    s.diagnostics.delete(uri)
    this.afterReady(s, () => s.notify("textDocument/didClose", { textDocument: { uri } }))
  }

  /**
   * Tells the manager the first line of `path`'s text; call it whenever that line may have changed, and before asking
   * whether the file is handled. When the "#!" line starts or stops selecting servers for a file that is already open,
   * the servers that now handle it are sent the file and the ones that no longer do are told it was closed.
   * Returns true when the set of servers for the file changed.
   */
  setFirstLine(path: string, root: string, firstLine: string, text: () => string): boolean {
    const interpreter = shebangInterpreter(firstLine)
    if ((this.interpreters.get(path) ?? null) === interpreter) return false
    return this.reselect(path, root, text, () => {
      if (interpreter === null) this.interpreters.delete(path)
      else this.interpreters.set(path, interpreter)
    }).changed
  }

  /** Applies `change` to what selects the servers of `path`, and opens / closes the file in the ones that differ. */
  private reselect(path: string, root: string, text: () => string, change: () => void): { changed: boolean; removed: string[] } {
    const before = this.defsFor(path).map(([name]) => name)
    change()
    const after = this.defsFor(path).map(([name]) => name)
    const changed = before.join("\n") !== after.join("\n")
    const gone = before.filter((n) => !after.includes(n))
    const removed = gone.map((name) => `${name}:${root}`)
    if (!changed || !this.isOpen(path)) return { changed, removed }
    const uri = pathToUri(path)
    for (const id of removed) {
      const s = this.servers.get(id)
      if (s) this.closeIn(s, uri)
    }
    const added = after.filter((n) => !before.includes(n))
    if (added.length > 0) {
      const body = text()
      const version = this.versions.get(uri)!
      for (const s of this.serversFor(path, root).filter((x) => added.includes(LspManager.nameOf(x.id)))) {
        this.afterReady(s, () =>
          s.notify("textDocument/didOpen", { textDocument: { uri, languageId: s.def.languageId, version, text: body } }),
        )
      }
    }
    return { changed, removed }
  }

  private serversFor(path: string, root: string): Server[] {
    return this.defsFor(path).map(([name, def]) => {
      const id = `${name}:${root}`
      let s = this.servers.get(id)
      if (!s) {
        s = new Server(id, def, root, (uri) => this.onDiagnostics(uriToPath(uri)), (edit) => this.onApplyEdit(edit), (i, e) => this.onStartFailed(i, e))
        this.servers.set(id, s)
      }
      return s
    })
  }

  /**
   * The servers of the file that are initialised. A server that is still starting, never answers (a program that is not
   * a language server) or failed must not hold up the others, so combined requests skip it; only when none is up yet
   * is the first one to come up waited for.
   */
  private async liveServers(path: string, root: string): Promise<Server[]> {
    const all = this.serversFor(path, root)
    if (all.length === 0) throw new Error(`no language server configured for ${path}`)
    if (!all.some((s) => s.up)) {
      try {
        await Promise.any(all.map((s) => s.ready))
      } catch (e) {
        throw (e as AggregateError).errors[0]
      }
    }
    return all.filter((s) => s.up)
  }

  /** Runs `fn` once the server is up; if it never comes up that was reported by `onStartFailed` already. */
  private afterReady(s: Server, fn: () => void): void {
    s.ready.then(fn, () => {})
  }

  /** The server named `name` (its id is `<name>:<root>`), which must handle the file. */
  private serverNamed(name: string, path: string, root: string): Server {
    const s = this.serversFor(path, root).find((x) => x.id === `${name}:${root}`)
    if (!s) throw new Error(`language server "${name}" does not handle ${path}`)
    return s
  }

  /** Name (as in settings) of a server id. */
  static nameOf(id: string): string {
    return id.slice(0, id.indexOf(":"))
  }

  isOpen(path: string): boolean {
    return this.versions.has(pathToUri(path))
  }

  handles(path: string): boolean {
    return this.defsFor(path).length > 0
  }

  open(path: string, root: string, text: string): void {
    const uri = pathToUri(path)
    this.versions.set(uri, 1)
    for (const s of this.serversFor(path, root)) {
      this.afterReady(s, () =>
        s.notify("textDocument/didOpen", {
          textDocument: { uri, languageId: s.def.languageId, version: 1, text },
        }),
      )
    }
  }

  /**
   * Tells the servers the file changed. `text` is the new whole text (asked for only when a server needs it) and `edits`
   * what changed, when that is known: servers that take incremental changes are sent just that, so a keystroke does not
   * cost a copy of the whole file per server.
   */
  change(path: string, root: string, text: () => string, edits: LspContentChange[] | null): void {
    const uri = pathToUri(path)
    const version = this.versions.get(uri)
    if (version === undefined) throw new Error(`lsp: ${path} changed before it was opened`)
    this.versions.set(uri, version + 1)
    let whole: string | undefined
    for (const s of this.serversFor(path, root)) {
      // Each server's notifications are queued in order behind its didOpen, so edits always follow the text they apply to.
      this.afterReady(s, () => {
        const contentChanges: unknown[] = edits !== null && s.syncKind === 2 ? edits : [{ text: (whole ??= text()) }]
        s.notify("textDocument/didChange", { textDocument: { uri, version: version + 1 }, contentChanges })
      })
    }
  }

  save(path: string, root: string, text: string): void {
    for (const s of this.serversFor(path, root)) {
      this.afterReady(s, () => s.notify("textDocument/didSave", { textDocument: { uri: pathToUri(path) }, text }))
    }
  }

  /**
   * The latest diagnostics of each server that handles `path`. A server whose diagnostics are for an older version of
   * the text is left out (it publishes again for the current one), and so is a server that has not published yet.
   */
  diagnosticsByServer(path: string, root: string): { server: string; items: LspDiagnostic[] }[] {
    const uri = pathToUri(path)
    const out: { server: string; items: LspDiagnostic[] }[] = []
    for (const s of this.serversFor(path, root)) {
      const d = s.diagnostics.get(uri)
      if (!d) continue
      if (d.version !== undefined && d.version !== this.versions.get(uri)) continue
      out.push({ server: s.id, items: d.items })
    }
    return out
  }

  currentVersion(path: string): number | undefined {
    return this.versions.get(pathToUri(path))
  }

  /** Decoded semantic tokens of the whole file from every server that has them, or null when none does. */
  async semanticTokens(path: string, root: string) {
    const version = this.versions.get(pathToUri(path))
    const all = await this.settled(
      (await this.liveServers(path, root)).map(async (s) => {
        if (!s.legend) return null
        const res = await s.request("textDocument/semanticTokens/full", { textDocument: { uri: pathToUri(path) } })
        if (res === null) return null
        const out: { line: number; start: number; length: number; type: string }[] = []
        let line = 0
        let start = 0
        const d: number[] = res.data
        for (let i = 0; i < d.length; i += 5) {
          line += d[i]
          start = d[i] === 0 ? start + d[i + 1] : d[i + 1]
          out.push({ line, start, length: d[i + 2], type: s.legend.tokenTypes[d[i + 3]] })
        }
        return out
      }),
    )
    const lists = all.filter((l): l is NonNullable<typeof l> => l !== null)
    if (lists.length === 0) return null
    return { version, tokens: lists.flat() }
  }

  /**
   * Runs every promise; the ones that fail are dropped (a server without that feature answers "method not found"),
   * but when all of them fail the first error is thrown, so a missing or broken server is not silent.
   */
  private async settled<T>(promises: Promise<T>[]): Promise<T[]> {
    const ok: T[] = []
    let firstError: unknown
    let failed = false
    await Promise.all(
      promises.map((p) =>
        p.then(
          (v) => void ok.push(v),
          (e) => {
            if (!failed) firstError = e
            failed = true
          },
        ),
      ),
    )
    if (ok.length === 0 && failed) throw firstError
    return ok
  }

  /** A request to one server: the one named `server` (an id from `callAll`), or the first configured for the file. */
  call(method: string, path: string, root: string, params: unknown, server?: string): Promise<any> {
    const servers = this.serversFor(path, root)
    if (servers.length === 0) throw new Error(`no language server configured for ${path}`)
    const s = server === undefined ? servers[0] : servers.find((x) => x.id === server)
    if (!s) throw new Error(`language server ${server} does not handle ${path}`)
    return s.request(method, params)
  }

  /**
   * The server that renames in this file: the first one (in settings order) that is up and says it can. Others, such as
   * a spell checker on "*", may well be listed before it. When none is up yet, the first to come up with rename.
   */
  private async renameServer(path: string, root: string): Promise<Server> {
    const all = this.serversFor(path, root)
    const up = all.find((s) => s.up && s.canRename)
    if (up) return up
    try {
      return await Promise.any(
        all.map(async (s) => {
          await s.ready
          if (!s.canRename) throw new Error(`${s.id} cannot rename`)
          return s
        }),
      )
    } catch (e) {
      const reasons = (e as AggregateError).errors.map((x) => (x instanceof Error ? x.message : String(x)))
      throw new Error(`no language server can rename in ${path}: ${reasons.join("; ")}`)
    }
  }

  async rename(path: string, root: string, params: unknown): Promise<any> {
    return (await this.renameServer(path, root)).request("textDocument/rename", params)
  }

  /**
   * Asks the renaming server of the file whether the token at `pos` can be renamed, before anything is asked of the user.
   * Null: it cannot. Undefined: that server cannot tell in advance. Otherwise the range that would be renamed
   * (and the server's suggested name, if it has one).
   */
  async prepareRename(path: string, root: string, pos: LspPosition): Promise<{ range: LspRange; placeholder?: string } | null | undefined> {
    const s = await this.renameServer(path, root)
    if (!s.canPrepareRename) return undefined
    const res = await s.request("textDocument/prepareRename", { textDocument: { uri: pathToUri(path) }, position: pos })
    if (res === null) return null
    if (res.defaultBehavior === true) return undefined
    if (res.start !== undefined) return { range: res }
    return { range: res.range, placeholder: res.placeholder }
  }

  /**
   * The same request to every server of the file; `params` may depend on the server (its id is passed).
   * Servers that cannot answer are left out (see `settled`).
   */
  async callAll(
    method: string,
    path: string,
    root: string,
    params: unknown | ((server: string) => unknown),
  ): Promise<{ server: string; result: any }[]> {
    const servers = await this.liveServers(path, root)
    return this.settled(
      servers.map(async (s) => ({
        server: s.id,
        result: await s.request(method, typeof params === "function" ? (params as (id: string) => unknown)(s.id) : params),
      })),
    )
  }

  /** Every symbol of the file (nested ones included), in file order, from all of its servers. */
  async documentSymbols(path: string, root: string): Promise<LspSymbol[]> {
    const answers = await this.callAll("textDocument/documentSymbol", path, root, { textDocument: { uri: pathToUri(path) } })
    const seen = new Set<string>()
    const out: LspSymbol[] = []
    const add = (s: LspSymbol) => {
      const key = `${s.kind}:${s.name}:${s.range.start.line}:${s.range.start.character}`
      if (seen.has(key)) return
      seen.add(key)
      out.push(s)
    }
    // DocumentSymbol has children and selectionRange; SymbolInformation has location and containerName.
    const walk = (list: any[], container: string) => {
      for (const s of list) {
        if (s.location) add({ name: s.name, kind: s.kind, container: s.containerName ?? "", range: s.location.range })
        else {
          add({ name: s.name, kind: s.kind, container, range: s.selectionRange })
          walk(s.children ?? [], s.name)
        }
      }
    }
    for (const { result } of answers) if (result !== null) walk(result, "")
    return out.sort((a, b) => a.range.start.line - b.range.start.line || a.range.start.character - b.range.start.character)
  }

  async locations(
    method: "textDocument/definition" | "textDocument/references",
    path: string,
    root: string,
    pos: LspPosition,
  ): Promise<LspLocation[]> {
    const params: any = { textDocument: { uri: pathToUri(path) }, position: pos }
    if (method === "textDocument/references") params.context = { includeDeclaration: true }
    const answers = await this.callAll(method, path, root, params)
    const seen = new Set<string>()
    const out: LspLocation[] = []
    for (const { result } of answers) {
      if (result === null) continue
      for (const l of Array.isArray(result) ? result : [result]) {
        const loc = { path: uriToPath(l.uri ?? l.targetUri), range: l.range ?? l.targetSelectionRange }
        const key = `${loc.path}:${loc.range.start.line}:${loc.range.start.character}:${loc.range.end.line}:${loc.range.end.character}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push(loc)
      }
    }
    return out
  }
}
