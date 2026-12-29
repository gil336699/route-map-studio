// Running a route instead of drawing it: a runner on the street network, moved one step at a time. Left, right,
// left, right goes forward. The same foot twice leans that way, and the next corner on that side is taken.
// Plain maths with no page, so it is tested without one. The runner stands on a street between two of its
// nodes and never changes the network, so running leaves nothing behind in the engine.
import { kindsOf, SAME_M } from '../map/route'
import type { LonLat, Route, XY } from '../map/types'

/** How far one tap goes, in metres. */
export const STEP_M = 12

/** The street network, flat, as the engine sends it. */
export interface Net {
  /** lon, lat, lon, lat… */
  nodes: Float64Array
  /** a, b, a, b…: each street segment once. */
  links: Int32Array
}
/** Where the run starts: a spot on the segment a–b. */
export interface Spot {
  a: number
  b: number
  q: LonLat
}
export type Foot = 'left' | 'right'
/** The side the runner leans to: -1 left, 0 straight on, 1 right. */
export type Lean = -1 | 0 | 1
export type StepResult = 'moved' | 'leaned' | 'turned' | 'end'

interface At {
  from: number
  to: number
  /** Metres from `from` towards `to`. */
  d: number
}
interface Snapshot extends At {
  path: number
  corners: number
  metres: number
  steps: number
  lean: Lean
  last: Foot | null
  arrived: boolean
}

const DEG = 180 / Math.PI
/** An angle from -180 to 180. */
export const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180

export class Walk {
  /** Node positions in metres east and north of the start. */
  private readonly x: Float64Array
  private readonly y: Float64Array
  private readonly adj: number[][]
  private readonly net: Net
  private readonly origin: LonLat
  private readonly kx: number
  private readonly ky = 110574
  private at: At
  /** The way run so far, from the start: the spots passed, without the one the runner is at now. */
  private readonly path: LonLat[]
  /** Places in `path` where the runner took a corner. They become the route's points. */
  private readonly corners: number[] = []
  private readonly past: Snapshot[] = []
  /** Whether the runner stands on node `to`, which is then the last spot of `path`. */
  private arrived = false
  private last: Foot | null = null
  lean: Lean = 0
  metres = 0
  steps = 0

  /** `heading`: the way to face, in degrees from north. The runner takes the nearest way along the street. */
  constructor(net: Net, start: Spot, heading = 0) {
    this.net = net
    this.origin = start.q
    this.kx = 111320 * Math.cos((start.q[1] * Math.PI) / 180)
    const count = net.nodes.length / 2
    this.x = new Float64Array(count)
    this.y = new Float64Array(count)
    this.adj = Array.from({ length: count }, () => [])
    for (let i = 0; i < count; i++) {
      const [x, y] = this.toXY(this.node(i))
      this.x[i] = x
      this.y[i] = y
    }
    for (let i = 0; i < net.links.length; i += 2) {
      const a = net.links[i] as number
      const b = net.links[i + 1] as number
      this.adj[a]?.push(b)
      this.adj[b]?.push(a)
    }
    const { a, b } = start
    const off = (i: number) => Math.hypot(this.x[i] as number, this.y[i] as number)
    const turn = (from: number, to: number) => Math.abs(wrap(this.bearing(from, to) - heading))
    const node = off(a) < 0.05 ? a : off(b) < 0.05 ? b : -1
    if (node >= 0) {
      // On a corner every street that meets there is a way to go, so take the one that bends the least.
      const ways = (this.adj[node] ?? []).filter((w) => off(w) >= 0.05)
      const to = ways.reduce((m, w) => (turn(node, w) < turn(node, m) ? w : m), ways[0] ?? (node === a ? b : a))
      this.at = { from: node, to, d: 0 }
    } else {
      const from = turn(a, b) <= 90 ? a : b
      this.at = { from, to: from === a ? b : a, d: off(from) }
      this.at.d = Math.min(this.at.d, this.len(this.at))
    }
    this.path = [start.q]
  }

  private node(i: number): LonLat {
    return [this.net.nodes[i * 2] as number, this.net.nodes[i * 2 + 1] as number]
  }
  /** A place in metres east and north of the start. */
  toXY(p: LonLat): XY {
    return [(p[0] - this.origin[0]) * this.kx, (p[1] - this.origin[1]) * this.ky]
  }
  private bearing(a: number, b: number): number {
    return Math.atan2((this.x[b] as number) - (this.x[a] as number), (this.y[b] as number) - (this.y[a] as number)) * DEG
  }
  private len(s: { from: number; to: number }): number {
    return Math.hypot((this.x[s.to] as number) - (this.x[s.from] as number), (this.y[s.to] as number) - (this.y[s.from] as number))
  }
  private spot(s: At): XY {
    const l = this.len(s)
    const t = l === 0 ? 1 : s.d / l
    const ax = this.x[s.from] as number
    const ay = this.y[s.from] as number
    return [ax + t * ((this.x[s.to] as number) - ax), ay + t * ((this.y[s.to] as number) - ay)]
  }
  private here(): LonLat {
    const l = this.len(this.at)
    const t = l === 0 ? 1 : this.at.d / l
    const a = this.node(this.at.from)
    const b = this.node(this.at.to)
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
  }

  /** Where the runner is, in metres east and north of the start. */
  get xy(): XY {
    return this.spot(this.at)
  }
  /** The way the runner faces, in degrees from north. */
  get heading(): number {
    return this.bearing(this.at.from, this.at.to)
  }
  /** The way run so far, in metres, with the runner at its end. */
  get trail(): XY[] {
    return [...this.path.map((p) => this.toXY(p)), this.xy]
  }

  /**
   * The street to take at the end of from–to, or null where the street ends. Leaning to a side takes the way
   * on that side nearest a right angle, if there is one. Otherwise it is the way that bends the least.
   */
  private next(from: number, to: number, lean: Lean): { to: number; bend: number; corner: boolean; leaned: boolean } | null {
    const came = this.bearing(from, to)
    const ways = (this.adj[to] ?? []).filter((w) => w !== from && w !== to).map((w) => ({ to: w, bend: wrap(this.bearing(to, w) - came) }))
    if (!ways.length) return null
    const near = (goal: number, of: typeof ways) => of.reduce((m, w) => (Math.abs(w.bend - goal) < Math.abs(m.bend - goal) ? w : m))
    if (lean && ways.length > 1) {
      const side = ways.filter((w) => w.bend * lean >= 30 && w.bend * lean <= 160)
      if (side.length) return { ...near(lean * 90, side), corner: true, leaned: true }
    }
    const w = near(0, ways)
    return { ...w, corner: ways.length > 1 && Math.abs(w.bend) > 40, leaned: false }
  }

  /** The way ahead with the lean there is now, for the dotted line, and the corner where the lean is used. */
  ahead(metres: number): { line: XY[]; corner: XY | null; end: boolean } {
    let s: At = { ...this.at }
    let lean = this.lean
    let left = metres
    const line: XY[] = [this.spot(s)]
    for (let i = 0; i < 2000; i++) {
      const room = this.len(s) - s.d
      if (left < room) {
        line.push(this.spot({ ...s, d: s.d + left }))
        return { line, corner: null, end: false }
      }
      left -= room
      const n: XY = [this.x[s.to] as number, this.y[s.to] as number]
      line.push(n)
      const way = this.next(s.from, s.to, lean)
      if (!way) return { line, corner: null, end: true }
      s = { from: s.to, to: way.to, d: 0 }
      if (way.leaned) {
        // A little way into the new street, so the line shows the turn.
        const into = Math.min(this.len(s), 40)
        line.push(this.spot({ ...s, d: into }))
        return { line, corner: n, end: false }
      }
      lean = this.lean
    }
    return { line, corner: null, end: false }
  }

  private save() {
    this.past.push({ ...this.at, path: this.path.length, corners: this.corners.length, metres: this.metres, steps: this.steps, lean: this.lean, last: this.last, arrived: this.arrived })
  }

  /** Put a foot down. */
  foot(f: Foot): StepResult {
    if (f !== this.last) return this.forward(f)
    const side: Lean = f === 'left' ? -1 : 1
    if (this.blocked) {
      this.turnRound()
      return 'turned'
    }
    // Tapping on in hope of a turn changes nothing: it is already asked for.
    if (this.lean === side) return 'leaned'
    this.save()
    this.lean = (this.lean + side) as Lean
    return 'leaned'
  }

  /** The foot that is next. */
  get nextFoot(): Foot {
    return this.last === 'left' ? 'right' : 'left'
  }

  /** A step with whichever foot is next. */
  step(): StepResult {
    return this.forward(this.nextFoot)
  }

  /** Whether the street ends right here. */
  get blocked(): boolean {
    return this.arrived && !this.next(this.at.from, this.at.to, 0)
  }

  private forward(f: Foot): StepResult {
    if (this.blocked) {
      this.last = f
      return 'end'
    }
    this.save()
    this.last = f
    this.steps += 1
    let left = STEP_M
    for (let i = 0; i < 2000 && left > 0; i++) {
      if (this.arrived) {
        const way = this.next(this.at.from, this.at.to, this.lean)
        if (!way) return 'end'
        if (way.corner) this.corners.push(this.path.length - 1)
        if (way.leaned) this.lean = 0
        this.at = { from: this.at.to, to: way.to, d: 0 }
        this.arrived = false
      }
      const room = this.len(this.at) - this.at.d
      const go = Math.min(left, room)
      this.at.d += go
      this.metres += go
      left -= go
      if (go === room) {
        this.path.push(this.node(this.at.to))
        this.arrived = true
      }
    }
    return this.blocked ? 'end' : 'moved'
  }

  /** Turn round on the spot. */
  turnRound() {
    this.save()
    this.reverse()
  }

  private reverse() {
    if (!this.arrived && this.metres > 0) this.path.push(this.here())
    if (this.metres > 0) this.corners.push(this.path.length - 1)
    this.at = { from: this.at.to, to: this.at.from, d: this.len(this.at) - this.at.d }
    this.arrived = false
    this.lean = 0
  }

  /** Take the last step or turn back, as if it was never made. False at the start. */
  back(): boolean {
    const s = this.past.pop()
    if (!s) return false
    this.steps = s.steps
    this.at = { from: s.from, to: s.to, d: s.d }
    this.path.length = s.path
    this.corners.length = s.corners
    this.metres = s.metres
    this.lean = s.lean
    this.last = s.last
    this.arrived = s.arrived
    return true
  }

  /** The run put on the end of a route: a point at each corner, and the streets between them. Null if nothing was run. */
  addTo(route: Route): Route | null {
    const line = this.arrived ? this.path.slice() : [...this.path, this.here()]
    if (this.metres < SAME_M || line.length < 2) return null
    const gap = (a: number, b: number) => {
      let m = 0
      for (let i = a + 1; i <= b; i++) {
        const p = this.toXY(line[i - 1] as LonLat)
        const q = this.toXY(line[i] as LonLat)
        m += Math.hypot(q[0] - p[0], q[1] - p[1])
      }
      return m
    }
    // Two corners a few metres apart, such as both sides of a wide street, are one point.
    const end = line.length - 1
    const cuts = [0]
    for (const c of this.corners) if (gap(cuts[cuts.length - 1] as number, c) >= STEP_M && gap(c, end) >= STEP_M) cuts.push(c)
    cuts.push(end)
    const legs = cuts.slice(1).map((c, i) => line.slice(cuts[i], c + 1))
    const points = cuts.map((c) => line[c] as LonLat)
    const last = route.points[route.points.length - 1]
    if (!last) return { points, legs, kinds: legs.map(() => 'roads' as const) }
    // The run starts exactly where the route ended, also when that was a few steps off the street.
    const first = legs[0] as LonLat[]
    const [lx, ly] = this.toXY(last)
    legs[0] = Math.hypot(lx, ly) < 0.5 ? [last, ...first.slice(1)] : [last, ...first]
    return {
      points: [...route.points, ...points.slice(1)],
      legs: [...route.legs, ...legs],
      kinds: [...kindsOf(route), ...legs.map(() => 'roads' as const)],
    }
  }
}

/** The way a route is going at its end, in degrees from north, or 0 for a route with no line yet. */
export function endHeading(route: Route): number {
  const leg = route.legs[route.legs.length - 1]
  const b = leg?.[leg.length - 1]
  if (!leg || !b) return 0
  for (let i = leg.length - 2; i >= 0; i--) {
    const a = leg[i] as LonLat
    const dx = (b[0] - a[0]) * 111320 * Math.cos((b[1] * Math.PI) / 180)
    const dy = (b[1] - a[1]) * 110574
    if (Math.hypot(dx, dy) > 1) return Math.atan2(dx, dy) * DEG
  }
  return 0
}
