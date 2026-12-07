import { EditorView } from "@codemirror/view"
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language"
import { tags as t } from "@lezer/highlight"
import type { Extension } from "@codemirror/state"

// Palette from the Void theme.
const c = {
  bg: "#0b0914",
  bgAlt: "#0f0c1e",
  fg: "#e2d8ff",
  fgMute: "#7860a8",
  border: "#1a1228",
  sel: "#3d2868",
  purple: "#cc88ff",
  violet: "#cc55ff",
  magenta: "#e840ff",
  blue: "#7c6fff",
  cyan: "#00f5d0",
  sky: "#50c8ff",
  pink: "#ff70a8",
  rose: "#ff80c8",
  red: "#ff4d9f",
  yellow: "#ffcc00",
  comment: "#9070c8",
  variable: "#ddd4ff",
}

export const voidHighlight = HighlightStyle.define([
      { tag: t.comment, color: c.comment, fontStyle: "italic" },
      { tag: [t.keyword, t.controlKeyword, t.moduleKeyword], color: c.violet, fontStyle: "italic" },
      { tag: [t.string, t.special(t.string)], color: c.pink },
      { tag: [t.number, t.bool, t.null], color: c.purple },
      { tag: t.function(t.variableName), color: c.blue },
      { tag: t.definition(t.function(t.variableName)), color: c.blue },
      { tag: [t.className, t.typeName], color: c.magenta },
      { tag: t.definition(t.className), color: c.magenta },
      { tag: t.standard(t.variableName), color: c.cyan },
      { tag: [t.variableName, t.propertyName], color: c.variable },
      { tag: [t.operator, t.operatorKeyword], color: c.rose },
      { tag: [t.punctuation, t.bracket], color: c.fgMute },
  { tag: t.self, color: c.sky, fontStyle: "italic" },
])

export const voidTheme: Extension = [
  EditorView.theme(
    {
      "&": { color: c.fg, backgroundColor: c.bg, height: "100%" },
      ".cm-content": { caretColor: c.purple, padding: "0" },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: c.purple,
        borderLeftWidth: "2px",
      },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        { backgroundColor: c.sel },
      ".cm-gutters": {
        backgroundColor: c.bg,
        color: "#3a2e55",
        border: "none",
      },
      ".cm-activeLine": { backgroundColor: "#7860a814" },
      ".cm-activeLineGutter": {
        backgroundColor: c.bgAlt,
        color: "#7c5aaa",
      },
      ".cm-panels": { backgroundColor: c.bgAlt, color: c.fg },
      ".cm-panels.cm-panels-bottom": { borderTop: `1px solid ${c.border}` },
      ".cm-panels input, .cm-panels button": {
        backgroundColor: c.bg,
        color: c.fg,
        border: `1px solid ${c.border}`,
      },
      ".cm-selectionMatch": { backgroundColor: "#4a287899" },
      ".cm-searchMatch": { backgroundColor: "#4a287855" },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: "#cc55ff66",
      },
      ".cm-matchingBracket": {
        backgroundColor: "#4a2878",
        outline: "none",
      },
    },
    { dark: true },
  ),
  syntaxHighlighting(voidHighlight),
]
