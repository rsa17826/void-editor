import { EditorSelection, type SelectionRange } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"

// Math on selections: replaces every number in the selection(s) with the result of an equation
// ($ = the number, i = its index), or narrows the selections to the numbers a comparison keeps.
// Ported from the VS Code extension "mathOnSelections"; the maths below is unchanged.

// ─── Big-Number Math Library ──────────────────────────────────────────────────
// Ported from user-supplied JS to avoid floating-point errors.

function alignNums(num1: string, num2: string): [string, string] {
  const temp1 = num1.replace("-", "").split(".")
  const temp2 = num2.replace("-", "").split(".")

  const lenDiff = temp1[0].length - temp2[0].length
  if (lenDiff > 0) {
    for (let i = 0; i < lenDiff; i++) temp2[0] = "0" + temp2[0]
  } else if (lenDiff < 0) {
    for (let i = 0; i < -lenDiff; i++) temp1[0] = "0" + temp1[0]
  }

  if (temp1.length === 1) temp1.push("0")
  if (temp2.length === 1) temp2.push("0")

  let t1dec = temp1.pop()!
  let t2dec = temp2.pop()!
  while (t2dec.length < t1dec.length) t2dec += "0"
  while (t1dec.length < t2dec.length) t1dec += "0"
  temp1.push(t1dec)
  temp2.push(t2dec)

  const r1 = (num1.startsWith("-") ? "-" : "") + temp1.join(".")
  const r2 = (num2.startsWith("-") ? "-" : "") + temp2.join(".")
  return [r1, r2]
}

function insertAtIndex(
  str: string,
  sub: string,
  idx: number,
): string {
  return str.slice(0, idx) + sub + str.slice(idx)
}

function modNums(num1: string, num2: string): string {
  // a % b = a - b * floor(a / b)
  const divResult = divideNums(num1, num2, 0) // integer division
  const intDiv = floorNumStr(divResult)
  const product = multiplyNums(num2, intDiv)
  return subNums(num1, product)
}

function addNums(num1: string, num2: string): string {
  const [n1, n2] = alignNums(num1, num2)
  let carry = 0

  if (n1.startsWith("-") !== n2.startsWith("-")) {
    // Different signs → subtract the smaller absolute value from the larger;
    // the result takes the sign of whichever operand has the larger magnitude.
    const a1 = n1.replace("-", "")
    const a2 = n2.replace("-", "")
    // aligned → same length and same dot position, so string compare works
    const cmp =
      a1 === a2 ? 0
      : a1 > a2 ? 1
      : -1
    if (cmp === 0) return "0"
    const [big, small] = cmp > 0 ? [a1, a2] : [a2, a1]
    const bigNeg = cmp > 0 ? n1.startsWith("-") : n2.startsWith("-")
    const dotIdx = big.indexOf(".")
    const bd = big.replace(".", "").split("").map(Number)
    const sd = small.replace(".", "").split("").map(Number)
    for (let i = bd.length - 1; i >= 0; i--) {
      bd[i] -= sd[i]
      if (bd[i] < 0) {
        bd[i] += 10
        bd[i - 1] -= 1 // big >= small so i - 1 always exists here
      }
    }
    let out = insertAtIndex(bd.join(""), ".", dotIdx)
    out = out.replace(/^0+(?=\d)/, "")
    return (bigNeg ? "-" : "") + out
  } else {
    // Same sign → add absolute values, then restore sign
    const negative = n1.startsWith("-")
    const temp1 = n1
      .replace("-", "")
      .split(".")
      .map((e) => e.split("").reverse())
    const temp2 = n2
      .replace("-", "")
      .split(".")
      .map((e) => e.split("").reverse())
    const result: string[][] = [[], []]
    for (let ii = 1; ii >= 0; ii--) {
      for (let i = 0; i < temp1[ii].length; i++) {
        const t = String(
          Number(temp1[ii][i]) + Number(temp2[ii][i]) + carry,
        )
        result[ii].push(t[t.length - 1])
        carry = t.length > 1 ? Number(t[0]) : 0
      }
    }
    // Handle final carry in the integer part
    if (carry > 0) result[0].push(String(carry))
    const raw = result.map((e) => e.reverse().join("")).join(".")
    return negative ? "-" + raw : raw
  }
}

function subNums(num1: string, num2: string): string {
  if (num2.startsWith("-")) return addNums(num1, num2.slice(1))
  return addNums(num1, "-" + num2)
}

/** Returns -1, 0 or 1 for a < b, a == b, a > b (exact, string-based). */
function compareNums(a: string, b: string): number {
  const d = subNums(a, b)
  if (/^-?0*\.?0*$/.test(d)) return 0
  return d.startsWith("-") ? -1 : 1
}

// ─── floor / ceil / round (string-based, no float precision loss) ────────────

function floorNumStr(numStr: string): string {
  const neg = numStr.startsWith("-")
  const s = neg ? numStr.slice(1) : numStr
  const [intPart, decPart] = s.split(".")
  if (!decPart || /^0*$/.test(decPart))
    return (neg ? "-" : "") + intPart
  if (!neg) return intPart
  return "-" + addNums(intPart, "1")
}

function ceilNumStr(numStr: string): string {
  const neg = numStr.startsWith("-")
  const s = neg ? numStr.slice(1) : numStr
  const [intPart, decPart] = s.split(".")
  if (!decPart || /^0*$/.test(decPart))
    return (neg ? "-" : "") + intPart
  if (neg) return "-" + intPart
  return addNums(intPart, "1")
}

function roundNumStr(numStr: string): string {
  const neg = numStr.startsWith("-")
  const s = neg ? numStr.slice(1) : numStr
  const [intPart, decPart] = s.split(".")
  if (!decPart || /^0*$/.test(decPart))
    return (neg ? "-" : "") + intPart
  const roundUp = Number(decPart[0]) >= 5
  const intResult = roundUp ? addNums(intPart, "1") : intPart
  return (neg ? "-" : "") + intResult
}

// Truncate toward zero — same as floor for positives, but unlike floor it
// never rounds negatives further away from zero (-5.1 → -5, not -6).
function intNumStr(numStr: string): string {
  const neg = numStr.startsWith("-")
  const s = neg ? numStr.slice(1) : numStr
  const intPart = s.split(".")[0] || "0"
  return (neg && intPart !== "0" ? "-" : "") + intPart
}

function multiplyNums(num1: string, num2: string): string {
  const neg1 = num1.startsWith("-")
  const neg2 = num2.startsWith("-")
  const resultNeg = neg1 !== neg2
  const a = num1.replace(/^-/, "")
  const b = num2.replace(/^-/, "")

  const dec1 = (a.split(".")[1] ?? "").length
  const dec2 = (b.split(".")[1] ?? "").length
  const totalDec = dec1 + dec2

  const int1 = a.replace(".", "")
  const int2 = b.replace(".", "")

  const res: number[] = new Array(int1.length + int2.length).fill(0)
  for (let i = int1.length - 1; i >= 0; i--) {
    for (let j = int2.length - 1; j >= 0; j--) {
      const mul = parseInt(int1[i]) * parseInt(int2[j])
      const p2 = i + j + 1
      const p1 = i + j
      const sum = mul + res[p2]
      res[p2] = sum % 10
      res[p1] += Math.floor(sum / 10)
    }
  }

  let str = res.join("")
  if (totalDec > 0) {
    while (str.length <= totalDec) str = "0" + str
    str =
      str.slice(0, str.length - totalDec) +
      "." +
      str.slice(str.length - totalDec)
  }
  str = str.replace(/^0+(?=\d)/, "") || "0"
  str = str.replace(/(\.\d*?)0+$/, "$1")
  str = str.replace(/\.$/, "")

  return resultNeg && str !== "0" ? "-" + str : str
}

function divideNums(
  dividend: string,
  divisor: string,
  precision = 10,
): string {
  if (
    String(divisor).replace(/^-?0+/, "") === "" ||
    divisor === "0"
  ) {
    throw new Error("Division by zero")
  }

  const negDiv = dividend.startsWith("-")
  const negDor = divisor.startsWith("-")
  const resultNeg = negDiv !== negDor
  dividend = dividend.replace(/^-/, "")
  divisor = divisor.replace(/^-/, "")

  function normalize(a: string, b: string): [string, string] {
    const aDec = (a.split(".")[1] ?? "").length
    const bDec = (b.split(".")[1] ?? "").length
    const shift = Math.max(aDec, bDec)
    const aInt = a.replace(".", "") + "0".repeat(shift - aDec)
    const bInt = b.replace(".", "") + "0".repeat(shift - bDec)
    return [
      aInt.replace(/^0+/, "") || "0",
      bInt.replace(/^0+/, "") || "0",
    ]
  }

  function multiplyDigit(num: string, digit: number): string {
    let carry = 0,
      res = ""
    for (let i = num.length - 1; i >= 0; i--) {
      const prod = parseInt(num[i]) * digit + carry
      res = (prod % 10) + res
      carry = Math.floor(prod / 10)
    }
    if (carry > 0) res = carry + res
    return res.replace(/^0+/, "") || "0"
  }

  function subtract(a: string, b: string): string {
    let carry = 0,
      res = ""
    const ar = a.split("").reverse()
    const br = b.split("").reverse()
    for (let i = 0; i < ar.length; i++) {
      let d = parseInt(ar[i]) - parseInt(br[i] ?? "0") - carry
      if (d < 0) {
        d += 10
        carry = 1
      } else {
        carry = 0
      }
      res = d + res
    }
    return res.replace(/^0+/, "") || "0"
  }

  function compare(a: string, b: string): number {
    a = a.replace(/^0+/, "") || "0"
    b = b.replace(/^0+/, "") || "0"
    if (a.length !== b.length) return a.length - b.length
    return a.localeCompare(b)
  }

  const [num, den] = normalize(dividend, divisor)
  let result = "",
    remainder = ""

  for (const digit of num) {
    remainder = (remainder + digit).replace(/^0+/, "") || "0"
    let q = 0
    for (let d = 9; d >= 1; d--) {
      if (compare(remainder, multiplyDigit(den, d)) >= 0) {
        q = d
        remainder = subtract(remainder, multiplyDigit(den, d))
        break
      }
    }
    result += q
  }

  if (precision > 0) {
    result += "."
    for (let i = 0; i < precision; i++) {
      remainder = (remainder + "0").replace(/^0+/, "") || "0"
      let q = 0
      for (let d = 9; d >= 1; d--) {
        if (compare(remainder, multiplyDigit(den, d)) >= 0) {
          q = d
          remainder = subtract(remainder, multiplyDigit(den, d))
          break
        }
      }
      result += q
    }
  }

  result = result.replace(/^0+(?=\d)/, "")
  result = result.replace(/(\.\d*?)0+$/, "$1")
  result = result.replace(/\.$/, "")
  if (!result) result = "0"

  return resultNeg && result !== "0" ? "-" + result : result
}

/**
 * Raise base to an integer or fractional exponent.
 *   - Non-negative integer exponent → exact big-number repeated squaring.
 *   - Negative integer exponent     → 1 / base^|exp| (exact division).
 *   - Fractional exponent           → JS Math.pow (precision limited but unavoidable).
 */
function powerNums(base: string, exp: string): string {
  const expIsNegInt = /^-\d+$/.test(exp)
  const expIsPosInt = /^\d+$/.test(exp)

  if (expIsPosInt) {
    let n = parseInt(exp, 10)
    if (n === 0) return "1"
    let result = "1"
    let b = base
    // Fast exponentiation by squaring (exact)
    while (n > 0) {
      if (n % 2 === 1) result = multiplyNums(result, b)
      b = multiplyNums(b, b)
      n = Math.floor(n / 2)
    }
    return result
  }

  if (expIsNegInt) {
    // base^-n = 1 / base^n
    return divideNums("1", powerNums(base, exp.slice(1)))
  }

  // Fractional exponent — fall back to JS floating point
  const result = Math.pow(parseFloat(base), parseFloat(exp))
  return String(result)
}

// ─── Hex Utilities ────────────────────────────────────────────────────────────

/**
 * Detect whether to use uppercase or lowercase for hex output.
 * Rules:
 *   - Any upper + any lower  → 'upper' (mixed → default to upper)
 *   - All upper (or no letters) → 'upper'
 *   - All lower               → 'lower'
 */
function detectHexCase(hexStr: string): "upper" | "lower" {
  // Strip the 0x prefix and any digits; only look at A-F letters
  const letters = hexStr
    .replace(/^-?0x/i, "")
    .replace(/[^a-fA-F]/g, "")
  if (!letters) return "upper" // no alpha hex digits → default upper
  const hasUpper = /[A-F]/.test(letters)
  const hasLower = /[a-f]/.test(letters)
  if (hasUpper && hasLower) return "upper" // mixed → default upper
  return hasUpper ? "upper" : "lower"
}

/** Convert a hex string (e.g. "0x0E" or "-0xFF") to a decimal string. */
function hexToDecStr(hex: string): string {
  const neg = hex.startsWith("-")
  const abs = neg ? hex.slice(1) : hex
  const val = BigInt(abs) // BigInt handles 0x prefix natively
  return neg ? "-" + val.toString(10) : val.toString(10)
}

/** Convert a decimal result string back to a hex string with the given case. */
function decStrToHex(
  dec: string,
  caseStyle: "upper" | "lower",
): string {
  // Round to nearest integer (hex literals are always integers)
  const neg = dec.startsWith("-")
  const absVal = parseFloat(neg ? dec.slice(1) : dec)
  const rounded = BigInt(Math.round(absVal))
  const h = rounded.toString(16)
  const hexDigits =
    caseStyle === "upper" ? h.toUpperCase() : h.toLowerCase()
  return (neg ? "-" : "") + "0x" + hexDigits
}

// ─── Expression Parser / Evaluator ───────────────────────────────────────────
// Grammar (with standard precedence):
//   expr   = term   (('+' | '-') term)*
//   term   = unary  (('*' | '/') unary)*
//   unary  = '-' unary | primary
//   primary = NUMBER | '(' expr ')'

// Seconds per unit. y = 365 days.
const UNIT_SECONDS: Record<string, string> = {
  y: "31536000",
  w: "604800",
  d: "86400",
  h: "3600",
  m: "60",
  s: "1",
  ms: "0.001",
}

type Token =
  | { type: "num"; value: string }
  | { type: "op"; value: string }
  | { type: "lparen" }
  | { type: "rparen" }
  | { type: "keyword"; value: "floor" | "ceil" | "round" | "int" }
  | { type: "unit"; value: string }

function tokenize(expr: string): Token[] {
  const tokens: Token[] = []
  let i = 0
  while (i < expr.length) {
    if (/\s/.test(expr[i])) {
      i++
      continue
    }
    if (expr[i] === "(") {
      tokens.push({ type: "lparen" })
      i++
      continue
    }
    if (expr[i] === ")") {
      tokens.push({ type: "rparen" })
      i++
      continue
    }
    if (
      ">" === expr[i] ||
      "<" === expr[i] ||
      "=" === expr[i] ||
      "!" === expr[i]
    ) {
      const two = expr.slice(i, i + 2)
      if (
        two === ">=" ||
        two === "<=" ||
        two === "!=" ||
        two === "=="
      ) {
        tokens.push({ type: "op", value: two === "==" ? "=" : two })
        i += 2
        continue
      }
      if (expr[i] === "!")
        throw new Error('Unexpected "!" (did you mean "!="?)')
      tokens.push({ type: "op", value: expr[i] })
      i++
      continue
    }
    if ("+-*/^%".includes(expr[i])) {
      // Check for ** before consuming a lone *
      if (expr[i] === "*" && expr[i + 1] === "*") {
        tokens.push({ type: "op", value: "**" })
        i += 2
      } else {
        tokens.push({ type: "op", value: expr[i] })
        i++
      }
      continue
    }
    if (
      /\d/.test(expr[i]) ||
      (expr[i] === "." && /\d/.test(expr[i + 1] ?? ""))
    ) {
      // Hex literal: 0x... or 0X...
      if (
        expr[i] === "0" &&
        i + 1 < expr.length &&
        /x/i.test(expr[i + 1])
      ) {
        let num = "0x"
        i += 2
        while (i < expr.length && /[0-9a-fA-F]/.test(expr[i]))
          num += expr[i++]
        // Convert hex → decimal string so the math library can handle it
        tokens.push({ type: "num", value: hexToDecStr(num) })
        continue
      }
      // Decimal / integer literal
      let num = ""
      while (i < expr.length && /[\d.]/.test(expr[i]))
        num += expr[i++]
      tokens.push({ type: "num", value: num })
      continue
    }
    if (/[a-zA-Z]/.test(expr[i])) {
      let word = ""
      while (i < expr.length && /[a-zA-Z]/.test(expr[i]))
        word += expr[i++]
      const lower = word.toLowerCase()
      if (Object.prototype.hasOwnProperty.call(UNIT_SECONDS, lower)) {
        tokens.push({ type: "unit", value: lower })
        continue
      }
      if (
        lower === "floor" ||
        lower === "ceil" ||
        lower === "round" ||
        lower === "int"
      ) {
        tokens.push({ type: "keyword", value: lower })
        continue
      }
      throw new Error(`Unknown keyword: "${word}"`)
    }
    throw new Error(
      `Unexpected character in expression: "${expr[i]}"`,
    )
  }
  return tokens
}

class ExprParser {
  private tokens: Token[]
  private pos = 0
  usedIntKeyword = false
  // true when the whole equation is a top-level comparison (→ selection filter)
  isFilter = false

  constructor(tokens: Token[]) {
    this.tokens = tokens
  }

  // Comparison has the lowest precedence. Yields "1" / "0".
  private parseCompare(): string {
    const left = this.parseExpr()
    const t = this.peek()
    if (
      !t ||
      t.type !== "op" ||
      !["<", ">", "<=", ">=", "=", "!="].includes(t.value)
    )
      return left
    this.consume()
    const right = this.parseExpr()
    const c = compareNums(left, right)
    const ok =
      t.value === "<" ? c < 0
      : t.value === ">" ? c > 0
      : t.value === "<=" ? c <= 0
      : t.value === ">=" ? c >= 0
      : t.value === "=" ? c === 0
      : c !== 0
    return ok ? "1" : "0"
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos]
  }
  private consume(): Token {
    return this.tokens[this.pos++]
  }

  parse(): string {
    const startPos = this.pos
    const val = this.parseCompare()
    if (this.pos < this.tokens.length)
      throw new Error("Unexpected token after expression end")
    // If a comparison operator was consumed at the top level, this is a filter
    this.isFilter = this.tokens
      .slice(startPos, this.pos)
      .some((tok, idx, arr) => {
        if (
          tok.type !== "op" ||
          !["<", ">", "<=", ">=", "=", "!="].includes(tok.value)
        )
          return false
        let depth = 0
        for (let k = 0; k < idx; k++) {
          if (arr[k].type === "lparen") depth++
          else if (arr[k].type === "rparen") depth--
        }
        return depth === 0
      })
    return val
  }

  private parseExpr(): string {
    let left = this.parseTerm()
    while (true) {
      const t = this.peek()
      if (
        !t ||
        t.type !== "op" ||
        (t.value !== "+" && t.value !== "-")
      )
        break
      const op = (this.consume() as { type: "op"; value: string })
        .value
      const next = this.peek()
      if (next && next.type === "unit") {
        this.consume()
        const secs = UNIT_SECONDS[next.value]
        // `/m` → x60 (minutes → seconds), `*ms` → ÷0.001 (seconds → ms)
        left =
          op === "*" ?
            divideNums(left, secs)
          : multiplyNums(left, secs)
        continue
      }
      const right = this.parseTerm()
      left = op === "+" ? addNums(left, right) : subNums(left, right)
    }
    return left
  }

  private applyTrailingKeywords(value: string): string {
    let val = value
    while (true) {
      const t = this.peek()
      if (!t || t.type !== "keyword") break
      this.consume()
      const kw = (
        t as {
          type: "keyword"
          value: "floor" | "ceil" | "round" | "int"
        }
      ).value
      if (kw === "floor") val = floorNumStr(val)
      else if (kw === "ceil") val = ceilNumStr(val)
      else if (kw === "round") val = roundNumStr(val)
      else {
        val = intNumStr(val)
        this.usedIntKeyword = true
      }
    }
    return val
  }
  // `1h`, `(2+3)m` → value x seconds-per-unit
  private applyPostfixUnit(value: string): string {
    const t = this.peek()
    if (t && t.type === "unit") {
      this.consume()
      return multiplyNums(value, UNIT_SECONDS[t.value])
    }
    return value
  }
  private parseTerm(): string {
    let left = this.parsePower()
    while (true) {
      const t = this.peek()
      if (
        !t ||
        t.type !== "op" ||
        (t.value !== "*" && t.value !== "/" && t.value !== "%")
      )
        break
      const op = (this.consume() as { type: "op"; value: string })
        .value
      const next = this.peek()
      if (next && next.type === "unit") {
        this.consume()
        const secs = UNIT_SECONDS[next.value]
        // `/m` → x60 (minutes → seconds), `*ms` → ÷0.001 (seconds → ms)
        left =
          op === "*" ?
            divideNums(left, secs)
          : multiplyNums(left, secs)
        continue
      }
      const right = this.parsePower()
      left =
        op === "*" ? multiplyNums(left, right)
        : op === "/" ? divideNums(left, right)
        : modNums(left, right)
    }
    return this.applyTrailingKeywords(left)
  }

  // Right-associative: 2**3**2 = 2**(3**2) = 512
  private parsePower(): string {
    const base = this.parseUnary()
    const t = this.peek()
    if (
      t &&
      t.type === "op" &&
      (t.value === "**" || t.value === "^")
    ) {
      this.consume()
      const exp = this.parsePower() // right-recursive
      return powerNums(base, exp)
    }
    return base
  }

  private parseUnary(): string {
    const t = this.peek()
    if (
      t &&
      t.type === "op" &&
      (t as { type: "op"; value: string }).value === "-"
    ) {
      this.consume()
      const val = this.parseUnary()
      // Negate: flip sign
      return val.startsWith("-") ? val.slice(1) : "-" + val
    }
    return this.parsePrimary()
  }

  private parsePrimary(): string {
    const t = this.peek()
    if (!t) throw new Error("Unexpected end of expression")
    if (t.type === "num") {
      this.consume()
      return this.applyPostfixUnit(t.value)
    }
    if (t.type === "lparen") {
      this.consume()
      const val = this.parseCompare()
      if (!this.peek() || this.peek()!.type !== "rparen")
        throw new Error("Expected closing )")
      this.consume()
      return this.applyPostfixUnit(val)
    }
    if (t.type === "unit")
      throw new Error(`Unit "${t.value}" must follow * or /`)
    throw new Error(`Unexpected token: ${JSON.stringify(t)}`)
  }
}

/**
 * Evaluate the equation string with `$` substituted by `value`.
 * The value is wrapped in parens so negative values work safely.
 */
function evaluateExpr(
  equation: string,
  value: string,
  index: number,
): { result: string; usedIntKeyword: boolean; isFilter: boolean } {
  const substituted = equation
    .replace(/\$/g, `(${value})`)
    .replace(/\bi\b/g, `(${index})`)
  const tokens = tokenize(substituted)
  const parser = new ExprParser(tokens)
  const result = parser.parse()
  return {
    result,
    usedIntKeyword: parser.usedIntKeyword,
    isFilter: parser.isFilter,
  }
}

// ─── Number Processing ────────────────────────────────────────────────────────

// Matches hex first, then decimal (including decimals like 3.14).
const NUMBER_RE =
  /(?:(?<![\w)\]])-)?(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?)/g

/**
 * Normalize a raw result string: strip trailing zero decimals, then
 * decide whether to keep a ".0" based on whether the *original* selected
 * number had a decimal point.
 *   - original had no "."  → never force a ".0" (e.g. 5 stays 5)
 *   - original had a "."   → whole-number results get ".0" (e.g. 5.0)
 * Results with genuine non-zero decimals are left untouched either way.
 */
function formatResult(raw: string, originalHadDot: boolean): string {
  const neg = raw.startsWith("-")
  const s = neg ? raw.slice(1) : raw
  let [intPart, decPart] = s.split(".")
  intPart = intPart || "0"
  if (decPart) decPart = decPart.replace(/0+$/, "")

  const sign = neg ? "-" : ""
  if (!decPart) {
    return sign + intPart + (originalHadDot ? ".0" : "")
  }
  return sign + intPart + "." + decPart
}

function processNumber(
  numText: string,
  equation: string,
  index: number,
): string | boolean {
  // Returns a boolean (keep this number selected?) when the equation is a
  // top-level comparison, otherwise the replacement text.
  const isHex = /^-?0x/i.test(numText)
  if (isHex) {
    const caseStyle = detectHexCase(numText)
    const dec = hexToDecStr(numText)
    const { result, isFilter } = evaluateExpr(equation, dec, index)
    if (isFilter) return result === "1"
    return decStrToHex(result, caseStyle)
  } else {
    const originalHadDot = numText.includes(".")
    const { result, usedIntKeyword, isFilter } = evaluateExpr(
      equation,
      numText,
      index,
    )
    if (isFilter) return result === "1"
    // `int` explicitly means "give me a whole number, no decimal" — it
    // always strips the .0. floor/ceil/round behave like normal arithmetic
    // and keep the .0 if the original selection had a decimal point.
    return formatResult(result, originalHadDot && !usedIntKeyword)
  }
}

// ─── Editor command ───────────────────────────────────────────────────────────

export const MATH_PROMPT = "Equation: $ = each number, i = its index ($/2, $+i, /3 floor, ($/4int)+.5, $>3 filters)"

/** The equation as typed; without a `$` one is put in front, so "/2" means "$/2". */
export const equationFrom = (raw: string): string => (raw.includes("$") ? raw : "$" + raw)

/** Throws (message for the user) when there is nothing to do. */
export function requireSelection(view: EditorView): void {
  if (view.state.selection.ranges.every((r) => r.empty)) throw new Error("Math on Selections: make a selection first")
}

export function mathOnSelections(view: EditorView, equation: string): void {
  requireSelection(view)
  const doc = view.state.doc
  interface RawMatch {
    numText: string
    from: number
    to: number
  }
  const matches: RawMatch[] = []
  const seen = new Set<number>() // overlapping selections must not process a number twice
  for (const range of view.state.selection.ranges) {
    const text = doc.sliceString(range.from, range.to)
    NUMBER_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = NUMBER_RE.exec(text)) !== null) {
      const from = range.from + m.index
      if (seen.has(from)) continue
      seen.add(from)
      matches.push({ numText: m[0], from, to: from + m[0].length })
    }
  }
  if (matches.length === 0) throw new Error("Math on Selections: no numbers found in the selection(s)")
  // `i` is the number's index in document order.
  matches.sort((a, b) => a.from - b.from)

  const edits: { from: number; to: number; insert: string }[] = []
  const kept: SelectionRange[] = []
  let isFilter = false
  matches.forEach(({ numText, from, to }, i) => {
    let out: string | boolean
    try {
      out = processNumber(numText, equation, i)
    } catch (err) {
      throw new Error(`Math on Selections: error processing "${numText}": ${err instanceof Error ? err.message : err}`)
    }
    if (typeof out === "boolean") {
      isFilter = true
      if (out) kept.push(EditorSelection.range(from, to))
    } else edits.push({ from, to, insert: out })
  })

  if (isFilter) {
    if (kept.length === 0) throw new Error("Math on Selections: no numbers matched the condition")
    view.dispatch({ selection: EditorSelection.create(kept), scrollIntoView: true })
    return
  }
  // Select the new numbers: their positions are shifted by the length changes of the edits before them.
  let delta = 0
  const after = edits.map((e) => {
    const r = EditorSelection.range(e.from + delta, e.from + delta + e.insert.length)
    delta += e.insert.length - (e.to - e.from)
    return r
  })
  view.dispatch({ changes: edits, selection: EditorSelection.create(after), userEvent: "input", scrollIntoView: true })
}
