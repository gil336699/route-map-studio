import { describe, expect, it } from 'vitest'
import { followLine, routeFrom, streetsFrom } from './follow'
import { StreetsAsker, type WorkerLike } from './ask'
import { findLace, lengthOf, spaced, type Pt } from './see'
import { routeLine } from '../map/route'

const W = 240
const H = 180
/** A seeded random, so every run draws the same pictures. */
function random(seed: number) {
  let s = seed
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
}
interface Look { table: number[]; lace: number[] | null; thick?: number; grain?: number; paper?: boolean; wood?: boolean; planks?: boolean; shade?: number; seed?: number }
/** A photograph of a lace on a table, as far as the finder can tell: grain, uneven light, a sheet of paper, wood. */
function photo(line: Pt[], { table, lace, thick = 5, grain = 8, paper, wood, planks, shade = 50, seed = 1 }: Look): Uint8ClampedArray {
  const r = random(seed)
  const out = new Uint8ClampedArray(W * H * 4)
  const dots = spaced(line, 700)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let c = table.slice()
    if (wood) c = c.map((v) => v + 9 * Math.sin(y * 0.9 + 3 * Math.sin(x * 0.03)))
    if (planks && y % 44 < 2) c = [70, 46, 30]
    if (paper && x > 150 && y < 120) c = [236, 234, 228]
    if (lace) {
      let d = Infinity
      for (const q of dots) d = Math.min(d, Math.hypot(q[0] - x, q[1] - y))
      const k = Math.min(1, Math.max(0, thick / 2 + 0.5 - d))
      c = c.map((v, i) => v + k * ((lace[i] as number) - v))
    }
    for (let i = 0; i < 3; i++) out[(y * W + x) * 4 + i] = (c[i] as number) - (shade * x) / W + (r() - 0.5) * 2 * grain
    out[(y * W + x) * 4 + 3] = 255
  }
  return out
}
/** Evenly spaced: the formula itself crowds its points at the two tips. */
const heart: Pt[] = spaced(Array.from({ length: 400 }, (_, i): Pt => {
  const t = (i / 399) * 2 * Math.PI
  return [120 + 4 * 16 * Math.sin(t) ** 3, 82 - 4 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))]
}), 200)
const wave: Pt[] = Array.from({ length: 100 }, (_, i) => [25 + i * 1.9, 90 + 45 * Math.sin(i / 14)])
const off = (a: Pt[], b: Pt[]) => a.reduce((s, p) => s + Math.min(...b.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))), 0) / a.length

describe('finding the lace', () => {
  const tables: [string, Look][] = [
    ['a white lace on a dark table', { table: [60, 52, 48], lace: [240, 240, 238] }],
    ['a black lace on a light table', { table: [214, 206, 196], lace: [30, 30, 34] }],
    ['a white lace on wood with grain', { table: [150, 104, 66], lace: [244, 242, 240], wood: true }],
    ['a red lace on a grey table of the same brightness', { table: [110, 112, 114], lace: [200, 60, 70] }],
    ['a dark lace with a sheet of paper in the picture', { table: [170, 150, 130], lace: [25, 25, 25], paper: true }],
    ['a white lace on planks with dark gaps', { table: [168, 124, 84], lace: [240, 238, 232], planks: true }],
    ['a thin lace in poor light', { table: [70, 66, 62], lace: [150, 148, 144], thick: 3, grain: 14, shade: 30 }],
  ]
  for (const [name, look] of tables) {
    it(`${name}: a heart, closed`, () => {
      const got = findLace(photo(heart, look), W, H)
      expect(got?.loop).toBe(true)
      expect(off(got?.line ?? [], heart)).toBeLessThan(2)
      expect(off(heart, got?.line ?? [])).toBeLessThan(2.5)
      // No part of it is skipped. Only in the last bit of the dip at the top, where the two strands touch, may it cut the corner.
      expect(Math.max(...heart.map((p) => off([p], got?.line ?? [])))).toBeLessThan(17)
    })
    it(`${name}: a wave, open`, () => {
      const got = findLace(photo(wave, look), W, H)
      expect(got?.loop).toBe(false)
      expect(off(got?.line ?? [], wave)).toBeLessThan(2)
      expect(lengthOf(got?.line ?? []) / lengthOf(wave)).toBeGreaterThan(0.9)
    })
  }
  it('says so when the lace crosses itself, and not when it only comes near', () => {
    const eight: Pt[] = Array.from({ length: 200 }, (_, i) => [120 + 85 * Math.sin((i / 199) * 2 * Math.PI), 90 + 55 * Math.sin((i / 199) * 4 * Math.PI)])
    const look: Look = { table: [60, 52, 48], lace: [240, 240, 238] }
    expect(findLace(photo(eight, look), W, H)?.crossed).toBe(true)
    expect(findLace(photo(heart, look), W, H)?.crossed).toBe(false)
    expect(findLace(photo(wave, look), W, H)?.crossed).toBe(false)
  })
  it('says there is none on an empty table, on wood, and with only a sheet of paper', () => {
    for (const look of [{ table: [60, 52, 48] }, { table: [150, 104, 66], wood: true }, { table: [170, 150, 130], paper: true }, { table: [120, 120, 120], grain: 20 }, { table: [168, 124, 84], planks: true }]) {
      expect(findLace(photo(wave, { ...look, lace: null }), W, H)).toBeNull()
    }
  })
})

/** A town of square blocks, `s` metres wide, with one stray path joined to nothing. */
function town(nx = 21, ny = 21, s = 100) {
  const kx = 111320 * Math.cos((40 * Math.PI) / 180)
  const flat: number[] = []
  const links: number[] = []
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    flat.push(-75 + (x * s) / kx, 40 - (y * s) / 110574)
    if (x) links.push(y * nx + x - 1, y * nx + x)
    if (y) links.push((y - 1) * nx + x, y * nx + x)
  }
  flat.push(-75 + 510 / kx, 40 - 510 / 110574, -75 + 540 / kx, 40 - 540 / 110574)
  links.push(nx * ny, nx * ny + 1)
  return streetsFrom(flat, links)
}

describe('the streets answer', () => {
  const streets = town()
  it('a square runs round the blocks, closed, at the length of its sides', () => {
    const sq: Pt[] = [[510, 490], [1490, 510], [1510, 1490], [490, 1510], [510, 490]]
    const got = followLine(streets, sq, true)
    expect(got?.way[0]).toBe(got?.way[(got?.way.length ?? 0) - 1])
    // The app measures along the globe, the town was laid out flat: 0.2 % apart.
    expect(Math.abs((got?.metres ?? 0) - 4000)).toBeLessThan(12)
    expect(got?.off).toBeLessThan(20)
    const route = routeFrom(streets, got?.way ?? [])
    // Its corners are points to drag, and the start too when that is not a corner.
    expect(route.points.length).toBeLessThanOrEqual(6)
    expect(route.legs).toHaveLength(route.points.length - 1)
    expect(route.kinds?.every((k) => k === 'roads')).toBe(true)
    expect(routeLine(route)).toHaveLength(41)
  })
  it('goes all the way round and never cuts across: a U stays a U', () => {
    const u: Pt[] = [[500, 300], [500, 1500], [700, 1500], [700, 300]]
    const got = followLine(streets, u, false)
    expect(got?.metres).toBeCloseTo(2600, -2)
  })
  it('a loop that runs close to itself keeps its order', () => {
    const got = followLine(streets, [[200, 200], [1800, 200], [1800, 400], [400, 400], [400, 1600], [200, 1600], [200, 200]], true)
    expect(got?.metres).toBeCloseTo(6000, -2)
  })
  it('a loop that starts at a dead end, or where no street is, still finds its way round', () => {
    // A road of one block hangs off the corner the lace starts at.
    const kx = 111320 * Math.cos((40 * Math.PI) / 180)
    const at = (x: number, y: number) => [-75 + x / kx, 40 - y / 110574]
    const flat = [...[[0, 0], [1000, 0], [1000, 1000], [0, 1000], [500, 0], [500, -60]].flatMap(([x, y]) => at(x as number, y as number))]
    const ring = streetsFrom(flat, [0, 4, 4, 1, 1, 2, 2, 3, 3, 0, 4, 5])
    const got = followLine(ring, [[500, -50], [1000, 0], [1000, 1000], [0, 1000], [0, 0], [500, -50]], true)
    expect(got?.way).toHaveLength(6)
    expect(got?.metres).toBeCloseTo(4000, -2)
  })
  it('never uses the path that is joined to nothing, and says so when nothing is near', () => {
    const got = followLine(streets, [[505, 505], [900, 505]], false)
    expect(got?.way.every((i) => i < 441)).toBe(true)
    expect(followLine(streets, [[9000, 9000], [9900, 9000]], false)).toBeNull()
    expect(followLine(streetsFrom([], []), [[0, 0], [500, 0]], false)).toBeNull()
  })
  it('every step of a round shape is a real street, and the route has at most 30 points', () => {
    const ring: Pt[] = Array.from({ length: 100 }, (_, i) => [1000 + 800 * Math.cos((i / 99) * 2 * Math.PI), 1000 + 800 * Math.sin((i / 99) * 2 * Math.PI)])
    const way = followLine(streets, ring, true)?.way ?? []
    expect(way.length).toBeGreaterThan(20)
    for (let i = 1; i < way.length; i++) expect(streets.next[way[i - 1] as number]?.some((e) => e.to === way[i])).toBe(true)
    const r = routeFrom(streets, way)
    expect(r.points.length).toBeLessThanOrEqual(30)
    expect(routeLine(r)).toHaveLength(way.length)
  })
})

describe('asking the streets', () => {
  it('asks one at a time, skips to the newest, and drops answers to the picture before', () => {
    const sent: { type: string; id?: number }[] = []
    const w: WorkerLike = { postMessage: (m: { type: string; id?: number }) => sent.push(m), terminate: () => undefined, onmessage: null, onerror: null }
    const got: number[] = []
    const a = new StreetsAsker(w, new Float64Array(), new Int32Array(), (f) => got.push(f?.metres ?? -1), () => undefined)
    const answer = (id: number) => w.onmessage?.call(w as unknown as Worker, { data: { id, found: { metres: id } } } as MessageEvent)
    a.ask([[0, 0], [1, 1]], false)
    a.ask([[0, 0], [1, 2]], false)
    a.ask([[0, 0], [1, 3]], false)
    expect(sent.map((m) => m.id)).toEqual([undefined, 1])
    answer(1)
    expect(sent.map((m) => m.id)).toEqual([undefined, 1, 3])
    a.forget()
    answer(3)
    expect(got).toEqual([1])
    a.ask([[0, 0], [1, 4]], true)
    answer(4)
    expect(got).toEqual([1, 4])
  })
})
