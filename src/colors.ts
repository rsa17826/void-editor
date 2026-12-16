import { type Extension, type Range } from "@codemirror/state"
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view"

// Colours written in the text are shown in that colour: #rgb / #rgba / #rrggbb / #rrggbbaa get it as their background,
// and ANSI escape sequences (a real ESC, or written as \e \x1b \033 \u001b ESC or the ␛ symbol, then [..m) colour the
// text after them the way a terminal would. The sequences themselves are dimmed.

const BASIC = ["#000000", "#cd3131", "#0dbc79", "#e5e510", "#2472c8", "#bc3fbc", "#11a8cd", "#e5e5e5"]
const BRIGHT = ["#666666", "#f14c4c", "#23d18b", "#f5f543", "#3b8eea", "#d670d6", "#29b8db", "#ffffff"]

const SEQ = /(?:\\e|\\x1[bB]|\\0?33|\\u001[bB]|\x1b|ESC|␛)\[([0-9;]*)m/g
const SEQ_START = /(?:\\e|\\x1[bB]|\\0?33|\\u001[bB]|\x1b|ESC|␛)\[/
const HEX = /(?<![\w#&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![\w#])/g

export interface AnsiState {
  fg: string | null
  bg: string | null
  bold: boolean
  dim: boolean
  italic: boolean
  underline: boolean
  strike: boolean
}
export const freshState = (): AnsiState => ({ fg: null, bg: null, bold: false, dim: false, italic: false, underline: false, strike: false })

const hex2 = (v: number) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, "0")
const rgb = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`

function color256(n: number): string {
  if (n < 8) return BASIC[n]
  if (n < 16) return BRIGHT[n - 8]
  if (n < 232) {
    const i = n - 16
    const lvl = (v: number) => (v === 0 ? 0 : 55 + v * 40)
    return rgb(lvl(Math.floor(i / 36)), lvl(Math.floor(i / 6) % 6), lvl(i % 6))
  }
  const g = 8 + (n - 232) * 10
  return rgb(g, g, g)
}

/** Applies the numbers of one `ESC[...m` to `state`. Codes with no CSS equivalent (blink, inverse, fonts) are ignored. */
export function applySgr(state: AnsiState, params: string): void {
  const p = params === "" ? [0] : params.split(";").map((s) => (s === "" ? 0 : Number(s)))
  for (let i = 0; i < p.length; i++) {
    const c = p[i]
    if (c === 0) Object.assign(state, freshState())
    else if (c === 1) state.bold = true
    else if (c === 2) state.dim = true
    else if (c === 3) state.italic = true
    else if (c === 4) state.underline = true
    else if (c === 9) state.strike = true
    else if (c === 22) state.bold = state.dim = false
    else if (c === 23) state.italic = false
    else if (c === 24) state.underline = false
    else if (c === 29) state.strike = false
    else if (c >= 30 && c <= 37) state.fg = BASIC[c - 30]
    else if (c === 39) state.fg = null
    else if (c >= 40 && c <= 47) state.bg = BASIC[c - 40]
    else if (c === 49) state.bg = null
    else if (c >= 90 && c <= 97) state.fg = BRIGHT[c - 90]
    else if (c >= 100 && c <= 107) state.bg = BRIGHT[c - 100]
    else if (c === 38 || c === 48) {
      const key = c === 38 ? "fg" : "bg"
      if (p[i + 1] === 5) {
        state[key] = color256(p[i + 2])
        i += 2
      } else if (p[i + 1] === 2) {
        state[key] = rgb(p[i + 2], p[i + 3], p[i + 4])
        i += 4
      }
    }
  }
}

export const isPlain = (s: AnsiState) => !s.fg && !s.bg && !s.bold && !s.dim && !s.italic && !s.underline && !s.strike

export function cssFor(s: AnsiState): string {
  let css = ""
  if (s.fg) css += `color:${s.fg};`
  if (s.bg) css += `background-color:${s.bg};`
  if (s.bold) css += "font-weight:bold;"
  if (s.italic) css += "font-style:italic;"
  const deco = [s.underline ? "underline" : "", s.strike ? "line-through" : ""].filter(Boolean).join(" ")
  if (deco) css += `text-decoration:${deco};`
  if (s.dim) css += "opacity:0.6;"
  return css
}

export interface ColorSpan {
  from: number
  to: number
  css: string
  /** An escape sequence itself (shown dimmed). */
  marker?: boolean
}

/** The colour of a "#rgb[a]" / "#rrggbb[aa]" literal, as CSS for its background and a readable text colour. */
export function hexCss(lit: string): string {
  let h = lit.slice(1)
  if (h.length <= 4) h = [...h].map((c) => c + c).join("")
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
  const text = a < 0.5 ? "" : `color:${0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#000" : "#fff"};`
  return `background-color:rgba(${r},${g},${b},${+a.toFixed(3)});${text}border-radius:2px;`
}

/** The colour spans of one line; `state` is the ANSI state coming in and is left at the state going out. */
export function colorsInLine(text: string, state: AnsiState, offset = 0): ColorSpan[] {
  const out: ColorSpan[] = []
  const emit = (a: number, b: number) => {
    if (b > a && !isPlain(state)) out.push({ from: offset + a, to: offset + b, css: cssFor(state) })
  }
  let segStart = 0
  SEQ.lastIndex = 0
  for (let m = SEQ.exec(text); m !== null; m = SEQ.exec(text)) {
    emit(segStart, m.index)
    out.push({ from: offset + m.index, to: offset + m.index + m[0].length, css: "opacity:0.35;", marker: true })
    applySgr(state, m[1])
    segStart = m.index + m[0].length
  }
  emit(segStart, text.length)
  HEX.lastIndex = 0
  for (let m = HEX.exec(text); m !== null; m = HEX.exec(text)) out.push({ from: offset + m.index, to: offset + m.index + m[0].length, css: hexCss(m[0]) })
  return out
}

function build(view: EditorView): DecorationSet {
  const { doc } = view.state
  const viewportEnd = view.viewport.to
  const state = freshState()
  const ranges: Range<Decoration>[] = []
  // The ANSI state runs on from line to line, so lines before the viewport are read too. Usually none of them has a
  // sequence (one native scan finds that out), and then the first line that can matter is the viewport's.
  const firstLine = SEQ_START.test(doc.sliceString(0, view.viewport.from)) ? 1 : doc.lineAt(view.viewport.from).number
  for (let n = firstLine; n <= doc.lines; n++) {
    const line = doc.line(n)
    if (line.from > viewportEnd) break
    if (line.to < view.viewport.from && !line.text.includes("[")) continue
    for (const s of colorsInLine(line.text, state, line.from)) {
      if (line.to >= view.viewport.from) ranges.push(Decoration.mark({ attributes: { style: s.css } }).range(s.from, s.to))
    }
  }
  return Decoration.set(ranges, true)
}

export const colorsExtension: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = build(view)
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = build(u.view)
    }
  },
  { decorations: (p) => p.decorations },
)
