import type {Step} from './types'

export type DiffRow<T> = {kind: 'same' | 'changed' | 'added' | 'removed'; before?: T; after?: T; from?: number; to?: number}
export type Segment = {kind: 'same' | 'added' | 'removed'; text: string}

const words = (text: string) => text.match(/\S+\s*/g) ?? []

function overlap(a: string, b: string) {
  const left = words(a.toLowerCase()).map(w => w.trim()), right = words(b.toLowerCase()).map(w => w.trim())
  if (!left.length && !right.length) return 1
  const counts = new Map<string, number>()
  for (const word of left) counts.set(word, (counts.get(word) ?? 0) + 1)
  let shared = 0
  for (const word of right) {
    const n = counts.get(word) ?? 0
    if (n) {shared++; counts.set(word, n - 1)}
  }
  return 2 * shared / (left.length + right.length)
}

export const textLikeness = overlap
export const stepLikeness = (a: Step, b: Step) => .6 * overlap(a[0], b[0]) + .1 * overlap(a[1], b[1]) + .3 * overlap(a[2], b[2])

/** Pair rows in order so an inserted row does not make every later row look changed. */
export function alignRows<T>(before: T[], after: T[], likeness: (a: T, b: T) => number): DiffRow<T>[] {
  const n = before.length, m = after.length
  const equal = (i: number, j: number) => JSON.stringify(before[i]) === JSON.stringify(after[j])
  const gain = before.map((a, i) => after.map((b, j) => {
    if (equal(i, j)) return 2
    const score = likeness(a, b)
    return score >= .4 ? score : 0
  }))
  const best = Array.from({length: n + 1}, () => Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    best[i][j] = Math.max(best[i+1][j], best[i][j+1], gain[i][j] ? gain[i][j] + best[i+1][j+1] : 0)
  const rows: DiffRow<T>[] = []
  let i = 0, j = 0
  while (i < n || j < m) {
    if (i < n && j < m && gain[i][j] && best[i][j] === gain[i][j] + best[i+1][j+1]) {
      rows.push({kind: equal(i, j) ? 'same' : 'changed', before: before[i], after: after[j], from: i++, to: j++})
    } else if (i < n && (j >= m || best[i][j] === best[i+1][j])) rows.push({kind: 'removed', before: before[i], from: i++})
    else rows.push({kind: 'added', after: after[j], to: j++})
  }
  return rows
}

/** Word-level edits. Mostly rewritten text is returned as one removal and one addition because interleaving is unreadable. */
export function diffWords(before: string, after: string): Segment[] {
  if (before === after) return after ? [{kind: 'same', text: after}] : []
  const a = words(before), b = words(after)
  const whole: Segment[] = [{kind: 'removed' as const, text: before}, {kind: 'added' as const, text: after}].filter(s => s.text)
  if (overlap(before, after) < .5 || a.length * b.length > 250000) return whole
  const equal = (i: number, j: number) => a[i].trim() === b[j].trim()
  const best = Array.from({length: a.length + 1}, () => Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    best[i][j] = equal(i, j) ? 1 + best[i+1][j+1] : Math.max(best[i+1][j], best[i][j+1])
  const out: Segment[] = []
  const push = (kind: Segment['kind'], text: string) => {
    const last = out[out.length - 1]
    if (last?.kind === kind) last.text += text
    else out.push({kind, text})
  }
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && equal(i, j)) {push('same', b[j]); i++; j++}
    else if (i < a.length && (j >= b.length || best[i+1][j] >= best[i][j+1])) push('removed', a[i++])
    else push('added', b[j++])
  }
  return out
}
