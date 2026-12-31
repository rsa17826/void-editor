// Find and replace in all files, without the UI: matching works exactly like the find box (same SearchQuery), results are
// kept per query and per text, and unopened files are read again only when they change on disk.
import { replaceAll, search, SearchQuery, setSearchQuery } from "@codemirror/search"
import { ChangeSet, EditorState, Text } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"

export interface Hit {
  from: number
  to: number
  /** 0-based */
  line: number
  col: number
  lineText: string
}

export interface Replacement {
  from: number
  to: number
  insert: string
}

/** A file's text split into lines the way the editor splits it. */
export const textOf = (s: string): Text => Text.of(s.split(/\r\n?|\n/))

/** At most this many matches are listed per file ("Replace All" is not limited by it). */
export const HITS_PER_FILE = 10_000

export function findHits(doc: Text, query: SearchQuery): Hit[] {
  if (!query.valid) return []
  const hits: Hit[] = []
  const cursor = query.getCursor(doc)
  for (let r = cursor.next(); !r.done && hits.length < HITS_PER_FILE; r = cursor.next()) {
    const { from, to } = r.value
    const line = doc.lineAt(from)
    hits.push({ from, to, line: line.number - 1, col: from - line.from, lineText: line.text })
  }
  return hits
}

/** What the find box's "replace all" would change in `doc`. */
export function replacements(doc: Text, query: SearchQuery): Replacement[] {
  const out: Replacement[] = []
  let state = EditorState.create({ doc, extensions: search() })
  state = state.update({ effects: setSearchQuery.of(query) }).state
  // The command only needs a state to read and somewhere to dispatch to.
  replaceAll({
    state,
    dispatch: (spec: { changes: Replacement[] }) => out.push(...spec.changes),
  } as unknown as EditorView)
  return out
}

/** The text of a file on disk after `changes` (positions in `textOf(disk)`), keeping its CRLF line endings. */
export function replaceInDiskText(disk: string, changes: Replacement[]): string {
  const doc = textOf(disk)
  const out = ChangeSet.of(changes, doc.length).apply(doc).toString()
  return disk.includes("\r\n") ? out.replace(/\n/g, "\r\n") : out
}

/** Matches per query and file, so a file is only searched again when its text is another one. */
export class HitCache {
  private queries = new Map<string, Map<string, { doc: Text; hits: Hit[] }>>()

  get(key: string, doc: Text, query: SearchQuery): Hit[] {
    const q = JSON.stringify([query.search, query.caseSensitive, query.regexp, query.wholeWord])
    let files = this.queries.get(q)
    if (files === undefined) {
      files = new Map()
      this.queries.set(q, files)
      // Keep the queries used most recently.
      if (this.queries.size > 20) this.queries.delete(this.queries.keys().next().value!)
    } else {
      this.queries.delete(q)
      this.queries.set(q, files)
    }
    const known = files.get(key)
    if (known !== undefined && known.doc === doc) return known.hits
    const hits = findHits(doc, query)
    files.set(key, { doc, hits })
    return hits
  }
}

export interface FileStamp {
  /** Relative to the root. */
  path: string
  mtime: number
  size: number
}

export interface ReadResult {
  text: string | null
  error: string | null
}

export interface FileIO {
  scan(root: string, skip: string[]): Promise<FileStamp[]>
  read(paths: string[]): Promise<ReadResult[]>
}

export interface CachedFile {
  label: string // relative to the root
  mtime: number
  size: number
  doc: Text | null // null = could not be read as text
  error: string | null
}

const READ_BATCH = 200

/** The texts of the workspace's files, by absolute path. */
export class FileCache {
  files = new Map<string, CachedFile>()

  constructor(private io: FileIO) {}

  /** Brings the cache up to date with the disk. True when anything changed. */
  async sync(root: string, skip: string[], excluded: (rel: string) => boolean): Promise<boolean> {
    const stamps = (await this.io.scan(root, skip)).filter((s) => !excluded(s.path))
    const listed = new Set(stamps.map((s) => `${root}/${s.path}`))
    let changed = false
    for (const path of this.files.keys()) {
      if (!listed.has(path)) changed = this.files.delete(path)
    }
    const stale = stamps.filter((s) => {
      const f = this.files.get(`${root}/${s.path}`)
      return f === undefined || f.mtime !== s.mtime || f.size !== s.size || f.label !== s.path
    })
    for (let i = 0; i < stale.length; i += READ_BATCH) {
      const batch = stale.slice(i, i + READ_BATCH)
      const results = await this.io.read(batch.map((s) => `${root}/${s.path}`))
      batch.forEach((s, n) => {
        const { text, error } = results[n]
        this.files.set(`${root}/${s.path}`, {
          label: s.path,
          mtime: s.mtime,
          size: s.size,
          doc: text === null ? null : textOf(text),
          error,
        })
      })
      changed = true
    }
    return changed
  }
}
