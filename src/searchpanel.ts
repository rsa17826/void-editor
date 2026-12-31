// The "find and replace in all files" box (^+!f). It stays open while you edit; the list follows what changes.
import { SearchQuery } from "@codemirror/search"
import type { ChangeDesc, Text } from "@codemirror/state"
import { FileCache, HitCache, replacements, type FileIO, type Hit, type Replacement } from "./search-core.ts"

/** A file (or untitled buffer) that can be searched. */
export interface SearchTarget {
  /** The buffer key of an open buffer, else the absolute path (which is the key it would get). */
  key: string
  path: string | null
  label: string
  doc: Text
}

export interface SearchHost {
  io: FileIO
  openTargets(): SearchTarget[]
  workspace(): string | null
  /** Folder names not to enter, and which relative paths to leave out. */
  excludes(root: string): Promise<{ skip: string[]; excluded: (rel: string) => boolean }>
  /** Show a match; `focusEditor` false leaves the focus in the search box. */
  show(target: SearchTarget, from: number, to: number, focusEditor: boolean): Promise<void>
  /** Change one file. `compute` gets its current text. Returns how many replacements were made. */
  replace(target: SearchTarget, compute: (doc: Text) => Replacement[]): Promise<number>
  confirm(message: string): Promise<boolean>
  showError(message: string): void
  errorText(e: unknown): string
  owoNodes(text: string): (Node | string)[]
  icons(path: string): Node[]
  selectionText(): string
  focusEditor(): void
}

interface Row {
  target: SearchTarget
  hit: Hit
}

/** Rows drawn at once, around the selected one. */
const DRAWN = 500
/** How often the files on disk are looked at while the box is open. */
const POLL_MS = 1500

const byLabel = (a: SearchTarget, b: SearchTarget) =>
  a.label < b.label ? -1 : a.label > b.label ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0

export class SearchPanel {
  private el = document.getElementById("search-panel")!
  private findInput = document.getElementById("search-find") as HTMLInputElement
  private replaceInput = document.getElementById("search-replace") as HTMLInputElement
  private statusEl = document.getElementById("search-status")!
  readonly list = document.getElementById("search-results")!
  private toggles = {
    caseSensitive: document.getElementById("search-case") as HTMLButtonElement,
    wholeWord: document.getElementById("search-word") as HTMLButtonElement,
    regexp: document.getElementById("search-regex") as HTMLButtonElement,
  }
  private options = { caseSensitive: false, wholeWord: false, regexp: false }
  private files: FileCache
  private hits = new HitCache()
  private rows: Row[] = []
  /** The selected match, by place rather than row number, so it survives edits to the list. */
  private selected: { key: string; label: string; from: number } | null = null
  private syncing: Promise<void> | null = null
  private loaded = false
  private scanError: string | null = null
  private busy = false // replacing
  private timer: number | undefined
  private renderTimer: number | undefined
  /** Jumps run one after another: opening a file is not instant. */
  private jumps: Promise<void> = Promise.resolve()

  constructor(private host: SearchHost) {
    this.files = new FileCache(host.io)
    this.findInput.addEventListener("input", () => {
      this.selected = null
      this.update()
    })
    this.findInput.addEventListener("focus", () => void this.sync())
    for (const [name, button] of Object.entries(this.toggles)) {
      button.onclick = () => this.toggle(name as keyof typeof this.options)
    }
    document.getElementById("search-prev")!.onclick = () => this.step(-1, false)
    document.getElementById("search-next")!.onclick = () => this.step(1, false)
    document.getElementById("search-replace-one")!.onclick = () => this.run(this.replaceOne())
    document.getElementById("search-replace-all")!.onclick = () => this.run(this.replaceEverything())
    document.getElementById("search-close")!.onclick = () => this.close()
    this.el.addEventListener("keydown", (e) => this.onKey(e))
    window.addEventListener("focus", () => {
      if (this.isOpen()) void this.sync()
    })
  }

  isOpen(): boolean {
    return !this.el.hidden
  }

  /** Opens the box (or goes back to it), with the selected text as the search when there is one on a single line. */
  open(): void {
    const selection = this.host.selectionText()
    if (selection !== "" && !selection.includes("\n") && !this.el.contains(document.activeElement)) {
      const value = this.options.regexp ? selection.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : selection
      if (value !== this.findInput.value) this.selected = null
      this.findInput.value = value
    }
    if (this.el.hidden) {
      this.el.hidden = false
      this.timer = window.setInterval(() => void this.sync(), POLL_MS)
    }
    this.findInput.focus()
    this.findInput.select()
    this.update() // what is cached shows at once
    void this.sync()
  }

  close(): void {
    this.el.hidden = true
    clearInterval(this.timer)
    this.host.focusEditor()
  }

  /** An open buffer's text changed (or buffers were opened or closed). */
  textsChanged(key?: string, changes?: ChangeDesc): void {
    if (this.selected !== null && changes !== undefined && this.selected.key === key) {
      this.selected.from = changes.mapPos(this.selected.from)
    }
    if (!this.isOpen()) return
    clearTimeout(this.renderTimer)
    this.renderTimer = window.setTimeout(() => this.update(), 60)
  }

  /** Redraws (the owoify setting changed). */
  redraw(): void {
    if (this.isOpen()) this.render()
  }

  private sync(): Promise<void> {
    this.syncing ??= this.syncNow().finally(() => (this.syncing = null))
    return this.syncing
  }

  private async syncNow(): Promise<void> {
    const root = this.host.workspace()
    const before = this.scanError
    let changed = false
    try {
      if (root === null) {
        changed = this.files.files.size > 0
        this.files.files.clear()
      } else {
        const { skip, excluded } = await this.host.excludes(root)
        changed = await this.files.sync(root, skip, excluded)
      }
      this.scanError = null
    } catch (e) {
      this.scanError = this.host.errorText(e)
    }
    const first = !this.loaded
    this.loaded = true
    if (this.isOpen() && (changed || first || before !== this.scanError)) this.update()
  }

  private query(): SearchQuery {
    return new SearchQuery({ search: this.findInput.value, replace: this.replaceInput.value, ...this.options })
  }

  /** Open buffers (unsaved edits included) and every workspace file that is not open. */
  private targets(): SearchTarget[] {
    const open = this.host.openTargets()
    const openPaths = new Set(open.map((t) => t.path))
    const out = [...open]
    for (const [path, f] of this.files.files) {
      if (f.doc !== null && !openPaths.has(path)) out.push({ key: path, path, label: f.label, doc: f.doc })
    }
    return out.sort(byLabel)
  }

  /** Recomputes the list; files whose text did not change are answered from the cache. */
  private update(): void {
    const query = this.query()
    const rows: Row[] = []
    if (query.valid) {
      for (const target of this.targets()) {
        for (const hit of this.hits.get(target.key, target.doc, query)) rows.push({ target, hit })
      }
    }
    this.rows = rows
    this.render()
  }

  /** The row of the selected match, or of the first one after where it was; rows.length when there is none after it. */
  private selectedRow(): { index: number; exact: boolean } {
    const s = this.selected
    if (s === null) return { index: 0, exact: false }
    const index = this.rows.findIndex((r) => {
      const order = byLabel(r.target, { ...r.target, key: s.key, label: s.label })
      return order > 0 || (order === 0 && r.hit.from >= s.from)
    })
    if (index === -1) return { index: this.rows.length, exact: false }
    const r = this.rows[index]
    return { index, exact: r.target.key === s.key && r.hit.from === s.from }
  }

  private render(): void {
    const { index, exact } = this.selectedRow()
    const start = Math.max(0, Math.min(index - DRAWN / 2, this.rows.length - DRAWN))
    this.list.replaceChildren(
      ...this.rows.slice(start, start + DRAWN).map((row, i) => this.drawRow(row, exact && start + i === index)),
    )
    this.list.querySelector(".active")?.scrollIntoView({ block: "nearest" })
    this.statusEl.textContent = this.status(exact ? index : null, start)
    this.statusEl.title = [this.scanError, ...this.unreadable().slice(0, 20)].filter((x) => x !== null).join("\n")
  }

  private unreadable(): string[] {
    return [...this.files.files.values()].flatMap((f) => (f.error === null ? [] : [f.error]))
  }

  private status(index: number | null, start: number): string {
    const parts: string[] = []
    if (this.scanError !== null) parts.push(this.scanError)
    else if (!this.loaded) parts.push("Reading files…")
    else if (this.host.workspace() === null) parts.push("No folder open: searching open files only")
    const query = this.query()
    if (query.search !== "") {
      if (!query.valid) parts.push("Invalid regular expression")
      else {
        const files = new Set(this.rows.map((r) => r.target.key)).size
        const count = `${this.rows.length} match${this.rows.length === 1 ? "" : "es"} in ${files} file${files === 1 ? "" : "s"}`
        parts.push(index === null ? count : `${index + 1} of ${count}`)
        if (this.rows.length > DRAWN) parts.push(`listing ${start + 1}–${start + DRAWN}`)
      }
    }
    const unreadable = this.unreadable().length
    if (unreadable > 0) parts.push(`${unreadable} file(s) not searched (not text; hover to see why)`)
    return parts.join("  ·  ")
  }

  private drawRow(row: Row, active: boolean): HTMLLIElement {
    const { target, hit } = row
    const li = document.createElement("li")
    if (active) li.className = "active"
    const where = document.createElement("span")
    where.className = "search-where"
    where.append(...this.host.owoNodes(`${target.label}:${hit.line + 1}`))
    const start = Math.max(0, hit.col - 40) // keep the match visible on long lines
    const end = hit.col + (hit.to - hit.from) // past the line for a match over several lines: slice stops there
    const before = hit.lineText.slice(start, hit.col).trimStart()
    const match = document.createElement("mark")
    match.append(...this.host.owoNodes(hit.lineText.slice(hit.col, end)))
    const text = document.createElement("span")
    text.className = "search-line"
    text.append(start > 0 ? "…" : "", ...this.host.owoNodes(before), match, ...this.host.owoNodes(hit.lineText.slice(end, end + 160)))
    li.append(...(target.path === null ? [] : this.host.icons(target.path)), where, text)
    li.onmousedown = (e) => {
      e.preventDefault()
      this.jump(row, true)
    }
    return li
  }

  private jump(row: Row, focusEditor: boolean): void {
    this.selected = { key: row.target.key, label: row.target.label, from: row.hit.from }
    this.render()
    const fromBox = document.activeElement
    this.jumps = this.jumps.then(async () => {
      try {
        await this.host.show(row.target, row.hit.from, row.hit.to, focusEditor)
        if (!focusEditor && fromBox instanceof HTMLInputElement) fromBox.focus()
      } catch (e) {
        this.host.showError(this.host.errorText(e))
      }
    })
  }

  /** Goes to the next (1) or previous (-1) match, wrapping around. */
  step(dir: 1 | -1, focusEditor: boolean): void {
    if (this.rows.length === 0) return
    const { index, exact } = this.selectedRow()
    // When the selected match is gone (edited or replaced), `index` already is the one after it.
    const next = this.selected === null ? (dir > 0 ? 0 : -1) : dir > 0 ? index + (exact ? 1 : 0) : index - 1
    this.jump(this.rows[(next + this.rows.length) % this.rows.length], focusEditor)
  }

  /** Replaces the selected match and goes to the next one. With none selected it only selects one, like the find box. */
  private async replaceOne(): Promise<void> {
    await this.jumps
    this.update()
    const { index, exact } = this.selectedRow()
    if (!exact) return this.step(1, false)
    const { target, hit } = this.rows[index]
    const query = this.query()
    this.jump(this.rows[index], false) // the file is open and on screen when it changes
    await this.jumps
    let insertedEnd = hit.from
    const made = await this.host.replace(target, (doc) => {
      const found = replacements(doc, query).filter((r) => r.from === hit.from && r.to === hit.to)
      if (found.length > 0) insertedEnd = hit.from + found[0].insert.length
      return found
    })
    if (made === 0) this.host.showError("That match has changed, so it was not replaced")
    // Carry on after what was put in, which may match the search again.
    else this.selected = { key: target.key, label: target.label, from: insertedEnd }
    this.update()
    this.step(1, false)
  }

  private async replaceEverything(): Promise<void> {
    await this.sync()
    this.update()
    const query = this.query()
    const targets = [...new Map(this.rows.map((r) => [r.target.key, r.target])).values()]
    if (targets.length === 0) return
    const total = targets.reduce((n, t) => n + replacements(t.doc, query).length, 0)
    const ok = await this.host.confirm(
      `Replace ${total} match${total === 1 ? "" : "es"} of "${query.search}" with "${query.replace}" in ${targets.length} file${targets.length === 1 ? "" : "s"} and save?`,
    )
    if (!ok) return
    let done = 0
    const failed: string[] = []
    for (const target of targets) {
      try {
        done += await this.host.replace(target, (doc) => replacements(doc, query))
      } catch (e) {
        failed.push(`${target.label}: ${this.host.errorText(e)}`)
      }
    }
    if (failed.length > 0) this.host.showError(`Replaced ${done}; failed in ${failed.length} file(s): ${failed.join("  |  ")}`)
    await this.syncing
    await this.sync()
    this.update()
  }

  /** One replacing action at a time. */
  private run(action: Promise<void>): void {
    if (this.busy) return
    this.busy = true
    action.catch((e) => this.host.showError(this.host.errorText(e))).finally(() => (this.busy = false))
  }

  private toggle(name: keyof typeof this.options): void {
    this.options[name] = !this.options[name]
    this.toggles[name].classList.toggle("on", this.options[name])
    this.selected = null
    this.update()
  }

  private onKey(e: KeyboardEvent): void {
    const stop = () => (e.preventDefault(), e.stopPropagation())
    if (e.altKey && !e.ctrlKey && (e.code === "KeyR" || e.code === "KeyW" || e.code === "KeyC")) {
      stop()
      this.toggle(e.code === "KeyR" ? "regexp" : e.code === "KeyW" ? "wholeWord" : "caseSensitive")
    } else if (e.key === "Escape") {
      stop()
      this.close()
    } else if (e.key === "Enter" && e.ctrlKey && e.altKey) {
      stop()
      this.run(this.replaceEverything())
    } else if (e.key === "Enter" && e.target === this.replaceInput) {
      stop()
      this.run(this.replaceOne())
    } else if (e.key === "Enter" && e.target === this.findInput) {
      stop()
      this.step(e.shiftKey ? -1 : 1, false)
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "F4") {
      stop()
      this.step(e.key === "ArrowUp" || (e.key === "F4" && e.shiftKey) ? -1 : 1, false)
    }
  }
}
