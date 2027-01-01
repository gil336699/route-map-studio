// Finds a shoelace in a picture: the longest thin line that stands out from what it lies on, light or dark. No DOM
// here, so it is tested with made-up pictures. Everything happens on this device.

export type Pt = [number, number]
export interface Lace {
  /** The lace from one end to the other, in pixels of the picture. */
  line: Pt[]
  /** Its two ends meet, or nearly: a loop. The line then ends where it starts. */
  loop: boolean
  /** A good part of it is not on the line: it crosses itself, or something else lies on it. */
  crossed: boolean
}

/** The smallest value within `r` pixels along the rows, turned on its side, so that twice over is a square. */
function least(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const out = new Float32Array(src.length)
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 0; x < w; x++) {
      let v = src[row + x] as number
      const end = row + Math.min(w - 1, x + r)
      for (let k = row + Math.max(0, x - r); k <= end; k++) {
        const q = src[k] as number
        if (q < v) v = q
      }
      out[x * h + y] = v
    }
  }
  return out
}

/** The smallest, or the largest, value within `r` pixels each way. */
function spread(src: Float32Array, w: number, h: number, r: number, max: boolean): Float32Array {
  const s = max ? src.map((v) => -v) : src
  const out = least(least(s, w, h, r), h, w, r)
  if (max) for (let i = 0; i < out.length; i++) out[i] = -(out[i] as number)
  return out
}

/** The mean of the 3 × 3 pixels round each one, which takes the camera's grain out. */
function soften(src: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(src.length)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = 0
    let n = 0
    for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) {
      s += src[j * w + i] as number
      n++
    }
    out[y * w + x] = s / n
  }
  return out
}

/**
 * How much each pixel stands out as part of something thinner than the brush: a "top hat". Shadows, a slow change of
 * light and the edge of a sheet of paper are wider than the brush, so they give nothing.
 */
function thinness(rgba: ArrayLike<number>, w: number, h: number, brush: number): [light: Float32Array, dark: Float32Array] {
  const light = new Float32Array(w * h)
  const dark = new Float32Array(w * h)
  for (let c = 0; c < 3; c++) {
    const raw = new Float32Array(w * h)
    for (let i = 0; i < raw.length; i++) raw[i] = rgba[i * 4 + c] as number
    const ch = soften(raw, w, h)
    const open = spread(spread(ch, w, h, brush, false), w, h, brush, true)
    const close = spread(spread(ch, w, h, brush, true), w, h, brush, false)
    for (let i = 0; i < ch.length; i++) {
      light[i] = Math.max(light[i] as number, (ch[i] as number) - (open[i] as number))
      dark[i] = Math.max(dark[i] as number, (close[i] as number) - (ch[i] as number))
    }
  }
  return [light, dark]
}

/** Shortest way over the pixels of one piece, keeping to its middle. Returns how far each pixel is, and the way back. */
function walkOver(cells: Set<number>, cost: (i: number) => number, from: number, w: number, size: number) {
  const dist = new Float32Array(size).fill(Infinity)
  const prev = new Int32Array(size).fill(-1)
  const done = new Uint8Array(size)
  dist[from] = 0
  const heap: [number, number][] = [[0, from]]
  const swap = (a: number, b: number) => { const t = heap[a] as [number, number]; heap[a] = heap[b] as [number, number]; heap[b] = t }
  const at = (k: number) => (heap[k] as [number, number])[0]
  let last = from
  while (heap.length) {
    const [d, i] = heap[0] as [number, number]
    const end = heap.pop() as [number, number]
    if (heap.length) {
      heap[0] = end
      for (let k = 0; ;) {
        let m = k
        for (const c of [2 * k + 1, 2 * k + 2]) if (c < heap.length && at(c) < at(m)) m = c
        if (m === k) break
        swap(m, k)
        k = m
      }
    }
    if (done[i]) continue
    done[i] = 1
    last = i
    const x = i % w
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if ((!dx && !dy) || x + dx < 0 || x + dx >= w) continue
      const j = i + dy * w + dx
      if (done[j] || !cells.has(j)) continue
      const nd = d + Math.hypot(dx, dy) * cost(j)
      if (nd < (dist[j] as number)) {
        dist[j] = nd
        prev[j] = i
        heap.push([nd, j])
        for (let k = heap.length - 1; k > 0 && at(k) < at((k - 1) >> 1); k = (k - 1) >> 1) swap(k, (k - 1) >> 1)
      }
    }
  }
  const back = (to: number): number[] => {
    const out = [to]
    for (let i = prev[to] as number; i >= 0; i = prev[i] as number) out.push(i)
    return out.reverse()
  }
  return { last, dist, back }
}

export const lengthOf = (line: Pt[]) => line.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - (line[i - 1] as Pt)[0], p[1] - (line[i - 1] as Pt)[1]) : 0), 0)

/** `n` spots along a line, the same way apart. */
export function spaced(line: Pt[], n: number): Pt[] {
  const total = lengthOf(line)
  const out: Pt[] = []
  let walked = 0
  let i = 1
  for (let k = 0; k < n; k++) {
    const want = (total * k) / (n - 1)
    while (i < line.length - 1 && walked + lengthOf([line[i - 1] as Pt, line[i] as Pt]) < want) walked += lengthOf([line[i - 1] as Pt, line[i++] as Pt])
    const a = line[i - 1] as Pt
    const b = line[i] as Pt
    const seg = lengthOf([a, b])
    const t = seg ? Math.min(1, Math.max(0, (want - walked) / seg)) : 0
    out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
  }
  return out
}

/** Each spot moved to the middle of its neighbours, so the steps of the pixels go. The ends of an open line stay. */
function smooth(line: Pt[], reach: number, loop: boolean): Pt[] {
  const n = line.length
  return line.map((p, i) => {
    const r = loop ? reach : Math.min(reach, i, n - 1 - i)
    if (!r) return p
    let x = 0
    let y = 0
    for (let k = -r; k <= r; k++) {
      const q = line[loop ? (i + k + 2 * (n - 1)) % (n - 1) : i + k] as Pt
      x += q[0]
      y += q[1]
    }
    return [x / (2 * r + 1), y / (2 * r + 1)]
  })
}

const SPOTS = 160

/** The lace in one mask, or null. */
function lineIn(mask: Uint8Array, t: Float32Array, w: number, h: number): { lace: Lace; score: number } | null {
  const seen = new Uint8Array(mask.length)
  const side = Math.min(w, h)
  const pieces: { s: number; cells: Set<number> }[] = []
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue
    const cells = new Set<number>([s])
    const stack = [s]
    seen[s] = 1
    while (stack.length) {
      const i = stack.pop() as number
      const x = i % w
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const j = i + dy * w + dx
        if (x + dx < 0 || x + dx >= w || j < 0 || j >= mask.length || !mask[j] || seen[j]) continue
        seen[j] = 1
        cells.add(j)
        stack.push(j)
      }
    }
    if (cells.size >= side * 0.45) pieces.push({ s, cells })
  }
  // The lace is one of the biggest pieces. A patterned carpet has hundreds, and looking at them all would take too long.
  pieces.sort((p, q) => q.cells.size - p.cells.size)
  let best: { lace: Lace; score: number } | null = null
  for (const { s, cells } of pieces.slice(0, 5)) {
    // How many of the 8 neighbours are part of it: the middle of the lace is the cheap way.
    const inner = (i: number) => {
      let n = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (cells.has(i + dy * w + dx)) n++
      return 1 + (9 - n) * 0.25
    }
    const one = walkOver(cells, inner, s, w, mask.length).last
    const first = walkOver(cells, inner, one, w, mask.length)
    const two = first.last
    const way = first.back(two)
    const pt = (i: number): Pt => [i % w, Math.floor(i / w)]
    const line = way.map(pt)
    let length = lengthOf(line)
    if (length < side * 0.45) continue
    const thick = cells.size / length
    let whole = line
    let loop = false
    // A closed lace has a second way between the two farthest spots. Take the middle of the first away and look for it.
    const gone = Math.max(2, Math.ceil(thick))
    const rest = new Set(cells)
    for (let k = Math.round(way.length * 0.12); k < way.length * 0.88; k++) {
      const [x, y] = pt(way[k] as number)
      for (let dy = -gone; dy <= gone; dy++) for (let dx = -gone; dx <= gone; dx++) if (x + dx >= 0 && x + dx < w) rest.delete((y + dy) * w + x + dx)
    }
    const second = walkOver(rest, inner, one, w, mask.length)
    if ((second.dist[two] as number) < Infinity) {
      const other = second.back(two).map(pt)
      if (lengthOf(other) > length * 0.5) {
        whole = [...line, ...other.reverse().slice(1)]
        loop = true
      }
    }
    length = lengthOf(whole)
    // Wider than a lace for its length: a hand, a cup or a pattern.
    if (cells.size / length > side * 0.06) continue
    const ends = lengthOf([whole[0] as Pt, whole[whole.length - 1] as Pt])
    if (!loop && ends < length * 0.1) {
      loop = true
      whole = [...whole, whole[0] as Pt]
    }
    // A gap between two planks or tiles: dead straight, and from one edge of the picture to another.
    const edge = ([x, y]: Pt) => x < 3 || y < 3 || x > w - 4 || y > h - 4
    const a = whole[0] as Pt
    const z = whole[whole.length - 1] as Pt
    const bend = Math.max(...whole.map((p) => Math.abs((z[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (z[1] - a[1])) / Math.max(1, ends)))
    if (!loop && bend < side * 0.02 && edge(a) && edge(z)) continue
    // The longest wins, and how much it stands out counts as well.
    const strength = way.reduce((s, i) => s + (t[i] as number), 0) / way.length
    const score = length * Math.sqrt(strength)
    if (best && best.score >= score) continue
    const near = new Uint8Array(mask.length)
    const hide = Math.ceil(thick) + 1
    for (const [px, py] of whole) for (let y = Math.max(0, py - hide); y <= Math.min(h - 1, py + hide); y++) for (let x = Math.max(0, px - hide); x <= Math.min(w - 1, px + hide); x++) near[y * w + x] = 1
    let missed = 0
    for (const i of cells) if (!near[i]) missed++
    const even = spaced(whole, SPOTS)
    best = { score, lace: { line: smooth(even, Math.max(1, Math.round(((thick + 2) / length) * SPOTS)), loop), loop, crossed: missed > cells.size * 0.15 } }
  }
  return best
}

/** Find the lace in a picture of `w` by `h` pixels (about 240 on the long side is plenty), or null when there is none. */
export function findLace(rgba: ArrayLike<number>, w: number, h: number): Lace | null {
  const brush = Math.max(3, Math.round(Math.min(w, h) * 0.03))
  let best: { lace: Lace; score: number } | null = null
  for (const t of thinness(rgba, w, h, brush)) {
    const top = Float32Array.from(t).sort()
    // Half as strong as the strongest thin things here, and never as weak as the grain of a table.
    const limit = Math.max(20, (top[Math.floor(top.length * 0.99)] as number) * 0.5)
    const on = Float32Array.from(t, (v) => (v >= limit ? 1 : 0))
    // Grow and shrink by a pixel, which closes small breaks.
    const mask = Uint8Array.from(spread(spread(on, w, h, 1, true), w, h, 1, false))
    const got = lineIn(mask, t, w, h)
    if (got && (!best || got.score > best.score)) best = got
  }
  return best?.lace ?? null
}
