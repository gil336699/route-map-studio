// Finds the way through the streets that looks most like a line. A walk over the network keeps count of how far along
// the line it is, so it has to go the whole way round and cannot cut across. Streets near the line are cheap, and
// streets away from it dear. The same aim as in Waschk and Krüger, "Automatic route planning for GPS art generation" (2019).
import { localDistanceM, pathLengthKm } from '../map/geo'
import type { LegKind, LonLat, Route } from '../map/types'
import { lengthOf, spaced, type Pt } from './see'

export interface Streets {
  nodes: LonLat[]
  /** Metres east and south of the first node. */
  xy: Pt[]
  next: { to: number; m: number }[][]
  /** Whether the node is on the connected streets, not on a stray piece. */
  main: boolean[]
}

/** The engine's flat copy of the network, ready to walk on. */
export function streetsFrom(flat: ArrayLike<number>, links: ArrayLike<number>): Streets {
  const nodes: LonLat[] = []
  for (let i = 0; i + 1 < flat.length; i += 2) nodes.push([flat[i] as number, flat[i + 1] as number])
  const o = nodes[0] ?? [0, 0]
  const kx = 111320 * Math.cos((o[1] * Math.PI) / 180)
  const xy = nodes.map((p): Pt => [(p[0] - o[0]) * kx, (o[1] - p[1]) * 110574])
  const next: Streets['next'] = nodes.map(() => [])
  for (let i = 0; i + 1 < links.length; i += 2) {
    const a = links[i] as number
    const b = links[i + 1] as number
    const m = localDistanceM(nodes[a] as LonLat, nodes[b] as LonLat)
    next[a]?.push({ to: b, m })
    next[b]?.push({ to: a, m })
  }
  // The biggest connected piece.
  const piece = new Int32Array(nodes.length).fill(-1)
  let big = -1
  let most = 0
  for (let s = 0; s < nodes.length; s++) {
    if (piece[s] !== -1) continue
    const stack = [s]
    piece[s] = s
    let n = 0
    while (stack.length) {
      const i = stack.pop() as number
      n++
      for (const e of next[i] as { to: number }[]) if (piece[e.to] === -1) {
        piece[e.to] = s
        stack.push(e.to)
      }
    }
    if (n > most) {
      most = n
      big = s
    }
  }
  return { nodes, xy, next, main: nodes.map((_, i) => piece[i] === big) }
}

export interface Followed {
  /** The nodes the way goes through. */
  way: number[]
  metres: number
  /** How far the way is from the line, on average, in metres. */
  off: number
  /** It strays: the streets only come near the shape. */
  loose: boolean
}

/** What a metre of the line that is left counts for: a little more than a metre on the line costs. */
const LEFT = 1.2
/** And when that takes too many steps, on a big map with many streets: in a hurry, so the first good way will do. */
const HURRY = 3
/** The most steps the search takes before it gives up, so a huge map cannot hold up the page. */
const MOST = 300_000

/** The way through the streets most like `line`, which is in the metres of `streets.xy`. Null when there is none near it. */
export function followLine(streets: Streets, line: Pt[], loop: boolean): Followed | null {
  const length = lengthOf(line)
  if (!(length > 50) || !streets.nodes.length) return null
  const step = Math.min(60, Math.max(8, length / 220))
  const n = Math.max(8, Math.round(length / step)) + 1
  let c = spaced(line, n)
  const gap = length / (n - 1)
  const wide = Math.min(120, Math.max(25, length * 0.015))
  const far = (p: Pt, j: number) => Math.hypot(p[0] - (c[j] as Pt)[0], p[1] - (c[j] as Pt)[1])

  /** The nodes nearest a spot, nearest first, as [distance, node]. */
  const nearest = (q: Pt, ways: number): [number, number][] => {
    const out: [number, number][] = []
    for (let i = 0; i < streets.xy.length; i++) {
      const p = streets.xy[i] as Pt
      const dx = p[0] - q[0]
      if (dx > wide * 6 || dx < -wide * 6 || !streets.main[i] || (streets.next[i] as unknown[]).length < ways) continue
      const d = Math.hypot(dx, p[1] - q[1])
      if (d < wide * 6) out.push([d, i])
    }
    return out.sort((a, b) => a[0] - b[0])
  }
  let best: { way: number[]; cost: number } | null = null
  /** False when it gave up before it was done. */
  const search = (from: [number, number][], home: number | null, hurry: number): boolean => {
    const N = streets.nodes.length
    const cost = new Map<number, number>()
    const prev = new Map<number, number>()
    const heap: [number, number][] = []
    const push = (item: [number, number]) => {
      heap.push(item)
      for (let k = heap.length - 1; k > 0;) {
        const up = (k - 1) >> 1
        if ((heap[up] as [number, number])[0] <= (heap[k] as [number, number])[0]) break
        ;[heap[up], heap[k]] = [heap[k] as [number, number], heap[up] as [number, number]]
        k = up
      }
    }
    const pop = (): [number, number] => {
      const top = heap[0] as [number, number]
      const end = heap.pop() as [number, number]
      if (heap.length) {
        heap[0] = end
        for (let k = 0; ;) {
          let m = k
          for (const q of [2 * k + 1, 2 * k + 2]) if (q < heap.length && (heap[q] as [number, number])[0] < (heap[m] as [number, number])[0]) m = q
          if (m === k) break
          ;[heap[m], heap[k]] = [heap[k] as [number, number], heap[m] as [number, number]]
          k = m
        }
      }
      return top
    }
    // What is left of the line counts too, so the search goes along it and not out to all sides (A*).
    const left = (at: number) => (n - 1 - at) * gap * hurry
    // A state is a node and how far along the line the walk is there.
    for (const [d, i] of from) {
      cost.set(i, d * 2)
      push([d * 2 + left(0), i])
    }
    // A crossing beside the end of the line is nearest to a spot a little before the end, so the end has some length.
    const slack = Math.min(Math.floor(n / 5), 2 + Math.ceil((wide * 2 + (home === null ? 0 : (from[0] as [number, number])[0])) / gap))
    let found = -1
    let foundCost = best?.cost ?? Infinity
    let tries = 0
    for (; heap.length && tries < MOST; tries++) {
      const [whole, s] = pop()
      if (whole >= foundCost) break
      const i = s % N
      const at = Math.floor(s / N)
      const d = cost.get(s) as number
      if (whole > d + left(at) + 1e-6) continue
      if (at >= n - 1 - slack && (home === null || i === home)) {
        // An open line may stop short by what is left to its end, at a price.
        const total = d + (home === null ? far(streets.xy[i] as Pt, n - 1) * 3 : 0)
        if (total < foundCost) {
          foundCost = total
          found = s
        }
        if (home !== null) break
      }
      const before = prev.get(s)
      for (const e of streets.next[i] as { to: number; m: number }[]) {
        // Straight back the way it came is never part of a shape.
        if (before !== undefined && before % N === e.to) continue
        const p = streets.xy[e.to] as Pt
        const last = Math.min(n - 1, at + Math.ceil((e.m * 1.7) / gap) + 1)
        let j = at
        let dj = far(p, at)
        for (let k = at + 1; k <= last; k++) {
          const q = far(p, k)
          if (q < dj) {
            dj = q
            j = k
          }
        }
        if (dj > wide * 16) continue
        const a = streets.xy[i] as Pt
        const mid = far([(a[0] + p[0]) / 2, (a[1] + p[1]) / 2], (at + j) >> 1)
        const off = (dj + mid) / 2 / wide
        // Dear at once, then dearer by the metre: a river or a railway may have its next crossing far away.
        const nd = d + e.m * (1 + (off < 2 ? off * off * 3 : (off - 1) * 12))
        const t = j * N + e.to
        if (nd < (cost.get(t) ?? Infinity)) {
          cost.set(t, nd)
          prev.set(t, s)
          push([nd + left(j), t])
        }
      }
    }
    if (found < 0) return tries < MOST
    const way: number[] = []
    for (let s: number | undefined = found; s !== undefined; s = prev.get(s)) way.push(s % N)
    best = { way: way.reverse(), cost: foundCost }
    return true
  }
  const find = (from: [number, number][], home: number | null) => {
    for (const hurry of [LEFT, HURRY, HURRY * 3]) if (search(from, home, hurry)) return
  }
  if (loop) {
    // A loop can start anywhere, so it starts where a crossing is nearest: one spot may lie in a river or a dead end.
    const round = c
    const starts: { k: number; s: [number, number] }[] = []
    for (let q = 0; q < 16; q++) {
      const k = Math.floor((q * (n - 1)) / 16)
      const s = nearest(round[k] as Pt, 3)[0] ?? nearest(round[k] as Pt, 2)[0]
      if (s) starts.push({ k, s })
    }
    starts.sort((a, b) => a.s[0] - b.s[0])
    for (const { k, s } of starts.slice(0, 3)) {
      c = [...round.slice(k, -1), ...round.slice(0, k + 1)]
      find([s], s[1])
    }
  } else {
    const near = nearest(c[0] as Pt, 1).slice(0, 8)
    if (near.length) find(near, null)
  }
  const got = best as { way: number[]; cost: number } | null
  if (!got || got.way.length < 2) return null
  const walked = got.way.map((i) => streets.xy[i] as Pt)
  const spots = spaced(walked, 60)
  const off = spots.reduce((s, p) => s + Math.min(...c.map((_, j) => far(p, j))), 0) / spots.length
  return { way: got.way, metres: pathLengthKm(got.way.map((i) => streets.nodes[i] as LonLat)) * 1000, off, loose: off > length * 0.03 }
}

/** The corners of a way that matter: no spot on it is farther than `tol` metres from the line between them. */
function corners(xy: Pt[], tol: number): number[] {
  const keep = new Set([0, xy.length - 1])
  const todo: [number, number][] = [[0, xy.length - 1]]
  while (todo.length) {
    const [a, b] = todo.pop() as [number, number]
    const p = xy[a] as Pt
    const q = xy[b] as Pt
    const len = Math.hypot(q[0] - p[0], q[1] - p[1])
    let worst = tol
    let at = -1
    for (let i = a + 1; i < b; i++) {
      const r = xy[i] as Pt
      const d = len < 1 ? Math.hypot(r[0] - p[0], r[1] - p[1]) : Math.abs((q[0] - p[0]) * (p[1] - r[1]) - (p[0] - r[0]) * (q[1] - p[1])) / len
      if (d > worst) {
        worst = d
        at = i
      }
    }
    if (at > 0) {
      keep.add(at)
      todo.push([a, at], [at, b])
    }
  }
  return [...keep].sort((a, b) => a - b)
}

/** A way through the streets as a route like any other: a point at each corner that matters, at most 30 of them. */
export function routeFrom(streets: Streets, way: number[]): Route {
  const xy = way.map((i) => streets.xy[i] as Pt)
  let at = corners(xy, 30)
  for (let tol = 45; at.length > 30; tol *= 1.5) at = corners(xy, tol)
  const line = way.map((i) => streets.nodes[i] as LonLat)
  const legs = at.slice(1).map((b, k) => line.slice(at[k] as number, b + 1))
  return { points: at.map((i) => line[i] as LonLat), legs, kinds: legs.map((): LegKind => 'roads') }
}
