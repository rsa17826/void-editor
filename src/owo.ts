import { type Extension, type Range } from "@codemirror/state"
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view"
import { needsRebuild, replacementsIn, TextWidget, visibleLines, widgetClass, widgetSemanticClass } from "./textreplace.ts"

// Port of the owoify (vscodeowotest) extension. The word transformation below is copied unchanged.

const owoCache = new Map<string, string>()

/**
 * @param {String} inputText
 * @returns {String}
 */
function owowify(inputText: string): string {
  if (owoCache.has(inputText)) {
    return owoCache.get(inputText)!
  }
  const endSentencePattern = String.raw`([\w ,.!?]+)?` // endSentencePattern
  // const endSentencePattern1 = String.raw`([\w ,.?]+)?`; // endSentencePattern without "!" sign
  // const endSentencePattern2 = String.raw`([\w ,.]+)?`; // endSentencePattern without "!" and "?" sign
  const vowel = "[aiueo]"
  const vowelNoE = "[aiuo]" // vowel without e
  const vowelNoIE = "[auo]" // vowel without i and e
  const zackqyWord = "[jzckq]"
  var result = inputText
  // OwO emote
  result = result.replace(
    reg`/(i(?:'|)m(?:\s+|\s+so+\s+)bored)${endSentencePattern}/gi`,
    subOwoEmote("-w-"),
  )
  result = result.replace(
    reg`/(love\s+(?:you|him|her|them))${endSentencePattern}/gi`,
    subOwoEmote("uwu"),
  )
  result = result.replace(
    reg`/(i\s+don(?:'|)t\s+care|i\s*d\s*c)${endSentencePattern}/gi`,
    subOwoEmote("0w0"),
  )
  // world substitution
  result = result.replace(reg`/l[ou]ve?/gi`, ($0) =>
    subSameCase($0, "luv"),
  )
  // OwO translation
  // /*result = result replace all "r" to "w", no exception! */
  //     result = result.replace(/r/gi, $0 => subSameCase($0, "w"))
  /*result = result replace all "r" to "w", unless r is alone */
  result = result.replace(/(?<=\w)r/gi, ($0) => subSameCase($0, "w"))
  result = result.replace(/r(?=\w)/gi, ($0) => subSameCase($0, "w"))
  /* lame -> wame, goal -> goaw, gallery -> gallewy, lol -> lol, null -> null */
  // loaded -> woaded
  // url -> uwl instead of uww
  result = result.replace(
    reg`/(?<!([wl]${vowel}*))(?:l(?=\\w)|(?<=\\w)l)(?!([wl]))/gi`,
    ($0) => subSameCase($0, "w"),
  )
  /* na -> nya, nu -> nyu, no -> nyo, ne -> nye */
  // completionInfo -> compwetionInfo instead of compwetionYInfo
  result = result.replace(reg`/[nN](${vowelNoE}+)/g`, ($0, $vowel) =>
    subSameCase($0 + $vowel, `ny${$vowel}`),
  )
  result = result.replace(
    reg`/N(${vowelNoE.toUpperCase()}+)/g`,
    ($0: string, $vowel: string) =>
      subSameCase($0 + $vowel, `ny${$vowel}`),
  )
  /* ma -> mya, mu -> myu, mo -> myo */
  result = result.replace(
    reg`/[mM](${vowelNoIE}+)(?!w*${zackqyWord})/g`,
    ($0: string, $vowel: string) =>
      subSameCase($0 + $vowel, `my${$vowel}`),
  )
  result = result.replace(
    reg`/M(${vowelNoE.toUpperCase()}+)(?!w*${zackqyWord})/g`,
    ($0: string, $vowel: string) =>
      subSameCase($0 + $vowel, `my${$vowel}`),
  )
  /* pa -> pwa, pu -> pwu, po -> pwo */
  // AhkStopAlt -> AhkStopAwt instead of AhkStopWAwt
  result = result.replace(
    reg`/[pP](${vowelNoIE}+)(?!w*${zackqyWord})/g`,
    ($0: string, $vowel: string) =>
      subSameCase($0 + $vowel, `pw${$vowel}`),
  )
  result = result.replace(
    reg`/P(${vowelNoIE.toUpperCase()}+)(?!w*${zackqyWord})/g`,
    ($0: string, $vowel: string) =>
      subSameCase($0 + $vowel, `pw${$vowel}`),
  )

  owoCache.set(inputText, result)
  return result
}

function subOwoEmote(emote: string) {
  const matchEndSpace = /^\s+$/g

  return (
    $0: string,
    $sentenceBeforeEnd: string,
    $endSentence: string,
  ) => {
    if (
      $endSentence == undefined ||
      matchEndSpace.test($endSentence)
    ) {
      return `${$sentenceBeforeEnd} ${emote}`
    } else return $0
  }
}

/**
 * @param {string} inputText
 * @param {string} replaceText
 */
function subSameCase(inputText: string, replaceText: string) {
  let result = ""

  for (let i = 0; i < replaceText.length; i++) {
    if (inputText[i] != undefined && replaceText[i] != undefined) {
      if (inputText[i].toUpperCase() == inputText[i]) {
        result += replaceText[i].toUpperCase()
      } else if (inputText[i].toLowerCase() == inputText[i]) {
        result += replaceText[i].toLowerCase()
      } else {
        result += replaceText[i]
      }
    } else {
      result += replaceText[i]
    }
  }

  return result
}

/** @param {[string[], ...any[]]} templateArgs */
function reg(
  strings: TemplateStringsArray,
  ...values: any[]
): RegExp {
  const rawString = String.raw({ raw: strings }, ...values)
  const pattern = rawString.substring(1, rawString.lastIndexOf("/"))
  const flags = rawString.substring(
    rawString.lastIndexOf("/") + 1,
    rawString.length,
  )

  return new RegExp(pattern, flags)
}

let enabled = true

export function setOwoEnabled(on: boolean): void {
  enabled = on
}

export function owoEnabled(): boolean {
  return enabled
}

/** Lines longer than this are left alone (the VS Code version scanned only their visible part). */
const MAX_LINE_LENGTH = 2000

export interface Op {
  i: number // offset inside the word
  del: number // characters of the original removed
  text: string // text shown instead
}

/** Walk original and transformed side by side and list the visual substitutions. */
export function diffOps(original: string, transformed: string): Op[] {
  const ops: Op[] = []
  for (let i = 0, j = 0; i < original.length || j < transformed.length; ) {
    const oldChar = original[i]
    const newChar = transformed[j]
    if (oldChar === newChar) {
      i++
      j++
      continue
    }
    if (oldChar && newChar && original[i + 1] === transformed[j + 1]) {
      ops.push({ i, del: 1, text: newChar })
      i++
      j++
    } else if (newChar && oldChar === transformed[j + 1]) {
      ops.push({ i, del: 0, text: newChar })
      j++
    } else if (oldChar && original[i + 1] === newChar) {
      ops.push({ i, del: 1, text: "" })
      i++
    } else {
      ops.push({ i, del: oldChar ? 1 : 0, text: newChar || "" })
      if (oldChar) i++
      if (newChar) j++
    }
  }
  return ops
}

function build(view: EditorView): DecorationSet {
  if (!enabled) return Decoration.none
  const ranges: Range<Decoration>[] = []
  for (const n of visibleLines(view)) {
    const line = view.state.doc.line(n)
    if (line.length > MAX_LINE_LENGTH) continue
    // Words that textreplace already displays differently are left alone.
    const reserved = replacementsIn(line.text)
    const wordRegex = /\b\w+\b/g
    let match
    while ((match = wordRegex.exec(line.text))) {
      const original = match[0]
      const transformed = owowify(original)
      if (transformed === original) continue
      const start = match.index
      const end = start + original.length
      if (reserved.some((r) => r.from < end && r.to > start)) continue
      for (const op of diffOps(original, transformed)) {
        const from = line.from + start + op.i
        const widget = op.text ? new TextWidget(op.text, widgetClass(view, from, from + op.del, "owo-text"), widgetSemanticClass(view, from)) : undefined
        if (op.del > 0) ranges.push(Decoration.replace({ widget }).range(from, from + op.del))
        else if (widget) ranges.push(Decoration.widget({ widget, side: -1 }).range(from))
      }
    }
  }
  return Decoration.set(ranges, true)
}

export const owoExtension: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = build(view)
    }
    update(u: ViewUpdate) {
      if (needsRebuild(u)) this.decorations = build(u.view)
    }
  },
  { decorations: (v) => v.decorations },
)

export { owowify }
