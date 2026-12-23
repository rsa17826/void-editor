/** One replacement: `before.slice(from, to)` becomes `insert`. */
export interface TextChange {
  from: number
  to: number
  insert: string
}

/**
 * The changes that turn `before` into `after`, word by word (Myers' diff, linear space). A formatter touches many places,
 * and replacing everything from the first to the last of them would throw a cursor in between to the start of that block.
 */
export function textChanges(before: string, after: string): TextChange[] {
  const tokens = (s: string) => s.match(/\w+|[^\S\n]+|[^]/g) ?? [] // match gives null for the empty string
  const a = tokens(before)
  const b = tokens(after)
  const out: TextChange[] = []
  let offset = 0 // position in `before` of a[aAt]
  let aAt = 0

  /** a[a0, a1) becomes b[b0, b1); called in text order. */
  const replace = (a0: number, a1: number, b0: number, b1: number) => {
    while (aAt < a0) offset += a[aAt++].length
    const from = offset
    while (aAt < a1) offset += a[aAt++].length
    const insert = b.slice(b0, b1).join("")
    const last = out[out.length - 1]
    if (last && last.to === from) {
      last.to = offset
      last.insert += insert
    } else out.push({ from, to: offset, insert })
  }

  const walk = (a0: number, a1: number, b0: number, b1: number): void => {
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) a0++, b0++
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) a1--, b1--
    if (a0 === a1 || b0 === b1) {
      if (a0 !== a1 || b0 !== b1) replace(a0, a1, b0, b1)
      return
    }
    const snake = middleSnake(a0, a1, b0, b1)
    if (snake === null) return replace(a0, a1, b0, b1)
    walk(a0, snake[0], b0, snake[1])
    walk(snake[0], a1, snake[1], b1)
  }

  /** A point on a shortest edit path, found by searching from both ends; null when the two ranges share nothing. */
  const middleSnake = (a0: number, a1: number, b0: number, b1: number): [number, number] | null => {
    const n = a1 - a0
    const m = b1 - b0
    const max = Math.ceil((n + m) / 2)
    const delta = n - m
    const front = new Int32Array(2 * max + 2) // furthest x reached on each diagonal; 0 is the right start value
    const back = new Int32Array(2 * max + 2)
    for (let d = 0; d <= max; d++) {
      for (const [v, other, reversed] of [[front, back, false], [back, front, true]] as const) {
        for (let k = -d; k <= d; k += 2) {
          let x = k === -d || (k !== d && v[max + k - 1] < v[max + k + 1]) ? v[max + k + 1] : v[max + k - 1] + 1
          let y = x - k
          while (x < n && y < m && (reversed ? a[a1 - 1 - x] === b[b1 - 1 - y] : a[a0 + x] === b[b0 + y])) x++, y++
          v[max + k] = x
          const mirrored = delta - k
          // The forward pass can meet the backward one only for odd delta, the backward pass only for even delta.
          const meets = (delta & 1) === (reversed ? 0 : 1) && Math.abs(mirrored) <= (reversed ? d : d - 1)
          if (!meets || x + other[max + mirrored] < n || x > n || y > m || y < 0) continue
          const split: [number, number] = reversed ? [a1 - x, b1 - y] : [a0 + x, b0 + y]
          // A split in a corner would not make the problem smaller.
          if ((split[0] === a0 && split[1] === b0) || (split[0] === a1 && split[1] === b1)) return null
          return split
        }
      }
    }
    return null
  }

  walk(0, a.length, 0, b.length)
  return out
}
