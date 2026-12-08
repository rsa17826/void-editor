import { invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import type { LspDef } from "./settings.ts"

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
  private nextId = 1
  private pending = new Map<number, Pending>()
  ready: Promise<void>
  legend: { tokenTypes: string[]; tokenModifiers: string[] } | null = null
  /** uri -> latest diagnostics and the document version they were computed for */
  diagnostics = new Map<string, { version: number | undefined; items: LspDiagnostic[] }>()

  constructor(
    readonly id: string,
    readonly def: LspDef,
    root: string,
    private onDiagnostics: (uri: string) => void,
    private onApplyEdit: (edit: any) => Promise<void>,
  ) {
    this.ready = this.init(root)
  }

  private async init(root: string): Promise<void> {
    await invoke("lsp_start", { id: this.id, program: this.def.command, args: this.def.args, cwd: root })
    const init = await this.request("initialize", {
      processId: null,
      rootUri: pathToUri(root),
      initializationOptions: this.def.initOptions,
      workspaceFolders: [{ uri: pathToUri(root), name: root.split("/").pop() }],
      capabilities: {
        workspace: { workspaceEdit: { documentChanges: false }, applyEdit: true },
        textDocument: {
          synchronization: { didSave: true },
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
          rename: {},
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

/** Starts one server per (language, root) lazily and keeps open documents in sync with it. */
export class LspManager {
  private servers = new Map<string, Server>()
  private versions = new Map<string, number>() // uri -> version
  private defs: Record<string, LspDef> = {}
  onDiagnostics: (path: string) => void = () => {}
  /** Applies a WorkspaceEdit the server asks for (workspace/applyEdit). */
  onApplyEdit: (edit: any) => Promise<void> = () => Promise.reject(new Error("no workspace edit handler"))

  constructor() {
    void listen<{ id: string; message: string }>("lsp-message", (e) => {
      this.servers.get(e.payload.id)!.handle(e.payload.message)
    })
  }

  configure(defs: Record<string, LspDef>): void {
    this.defs = defs
  }

  private defFor(path: string): [string, LspDef] | null {
    const ext = path.split(".").pop()!
    for (const [name, def] of Object.entries(this.defs)) if (def.extensions.includes(ext)) return [name, def]
    return null
  }

  private serverFor(path: string, root: string): Server | null {
    const found = this.defFor(path)
    if (!found) return null
    const [name, def] = found
    const id = `${name}:${root}`
    let s = this.servers.get(id)
    if (!s) {
      s = new Server(id, def, root, (uri) => this.onDiagnostics(uriToPath(uri)), (edit) => this.onApplyEdit(edit))
      this.servers.set(id, s)
    }
    return s
  }

  isOpen(path: string): boolean {
    return this.versions.has(pathToUri(path))
  }

  handles(path: string): boolean {
    return this.defFor(path) !== null
  }

  open(path: string, root: string, text: string): void {
    const s = this.serverFor(path, root)
    if (!s) return
    const uri = pathToUri(path)
    this.versions.set(uri, 1)
    void s.ready.then(() =>
      s.notify("textDocument/didOpen", {
        textDocument: { uri, languageId: s.def.languageId, version: 1, text },
      }),
    )
  }

  change(path: string, root: string, text: string): void {
    const s = this.serverFor(path, root)
    if (!s) return
    const uri = pathToUri(path)
    const version = this.versions.get(uri)
    if (version === undefined) throw new Error(`lsp: ${path} changed before it was opened`)
    this.versions.set(uri, version + 1)
    void s.ready.then(() =>
      s.notify("textDocument/didChange", {
        textDocument: { uri, version: version + 1 },
        contentChanges: [{ text }],
      }),
    )
  }

  save(path: string, root: string, text: string): void {
    const s = this.serverFor(path, root)
    if (!s) return
    void s.ready.then(() => s.notify("textDocument/didSave", { textDocument: { uri: pathToUri(path) }, text }))
  }

  /** Diagnostics for `path`, or null when the server's are for an older version of the text. */
  diagnosticsFor(path: string, root: string): LspDiagnostic[] | null {
    const s = this.serverFor(path, root)
    if (!s) return []
    const uri = pathToUri(path)
    const d = s.diagnostics.get(uri)
    if (!d) return []
    if (d.version !== undefined && d.version !== this.versions.get(uri)) return null
    return d.items
  }

  currentVersion(path: string): number | undefined {
    return this.versions.get(pathToUri(path))
  }

  /** Decoded semantic tokens of the whole file, or null when the server has none. */
  async semanticTokens(path: string, root: string) {
    const s = this.serverFor(path, root)
    if (!s) return null
    await s.ready
    if (!s.legend) return null
    const version = this.versions.get(pathToUri(path))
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
    return { version, tokens: out }
  }

  /** Any request on the server that handles `path`. */
  call(method: string, path: string, root: string, params: unknown): Promise<any> {
    const s = this.serverFor(path, root)
    if (!s) throw new Error(`no language server configured for ${path}`)
    return s.request(method, params)
  }

  async locations(
    method: "textDocument/definition" | "textDocument/references",
    path: string,
    root: string,
    pos: LspPosition,
  ): Promise<LspLocation[]> {
    const s = this.serverFor(path, root)
    if (!s) throw new Error(`no language server configured for ${path}`)
    const params: any = { textDocument: { uri: pathToUri(path) }, position: pos }
    if (method === "textDocument/references") params.context = { includeDeclaration: true }
    const res = await s.request(method, params)
    if (res === null) return []
    const arr = Array.isArray(res) ? res : [res]
    return arr.map((l: any) => ({ path: uriToPath(l.uri ?? l.targetUri), range: l.range ?? l.targetSelectionRange }))
  }
}
