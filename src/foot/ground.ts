// Draws the ground the runner sees: the streets, water and parks of the map in the print's own colours, turned
// so the way ahead is up, with the footprints and the route so far. The camera follows in small steps, and
// nothing is drawn while nothing moves.
import { applyInks } from '../map/inks'
import { LAYER_ORDER, type Feature, type LonLat, type Place, type RouteItem, type Style, type XY } from '../map/types'
import { wrap, type Foot, type Walk } from './walk'

interface Shape {
  layer: Feature['layer']
  area: boolean
  parts: XY[][]
  box: [number, number, number, number]
}
interface Print {
  at: XY
  heading: number
  foot: Foot
}

/** How much ground the shorter side of the window shows, in metres. */
const ACROSS_M = 300
/** How close a landmark has to be to be named, in metres. */
export const NEAR_M = 70

export class Ground {
  private readonly shapes: Shape[]
  private readonly routes: { color: string; line: XY[] }[]
  private readonly places: { name: string; at: XY }[]
  private readonly style: Style
  private readonly color: string
  private readonly paper: string
  private readonly canvas: HTMLCanvasElement
  private readonly walk: Walk
  private readonly still: boolean
  readonly prints: Print[] = []
  private cam: { x: number; y: number; turn: number }
  private raf = 0
  private then = 0

  /** `index`: which route is run. `still`: the person asked for less motion, so north stays up and the camera does not glide. */
  constructor(canvas: HTMLCanvasElement, walk: Walk, features: Feature[], places: Place[], style: Style, routes: RouteItem[], lines: LonLat[][], index: number, still: boolean) {
    this.canvas = canvas
    this.walk = walk
    this.still = still
    const inked = applyInks(style, routes)
    this.style = inked.style
    this.color = inked.routes[index]?.color ?? '#e4572e'
    this.paper = inked.style.transparent ? inked.style.shirt : inked.style.background
    this.shapes = features.map((f) => {
      const parts = f.parts.map((p) => p.map((q) => walk.toXY(q)))
      const box: Shape['box'] = [Infinity, Infinity, -Infinity, -Infinity]
      for (const p of parts) for (const [x, y] of p) {
        box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y)
        box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y)
      }
      return { layer: f.layer, area: f.kind === 'area', parts, box }
    })
    this.routes = lines.map((l, i) => ({ color: inked.routes[i]?.color ?? this.color, line: l.map((p) => walk.toXY(p)) }))
    this.places = places.map((p) => ({ name: p.name, at: walk.toXY(p.at) }))
    const [x, y] = walk.xy
    this.cam = { x, y, turn: still ? 0 : walk.heading }
  }

  /** The landmark the runner is beside, or null. */
  beside(): string | null {
    const [x, y] = this.walk.xy
    let best: string | null = null
    let d = NEAR_M
    for (const p of this.places) {
      const e = Math.hypot(p.at[0] - x, p.at[1] - y)
      if (e < d) { d = e; best = p.name }
    }
    return best
  }

  /** Leave a footprint where the runner is now. */
  stamp(foot: Foot) {
    this.prints.push({ at: this.walk.xy, heading: this.walk.heading, foot })
    // Kept one for each step, so stepping back takes the last one away.
    this.prints.length = Math.min(this.prints.length, this.walk.steps)
  }

  /** Something changed: draw until the camera has caught up. */
  wake() {
    this.prints.length = Math.min(this.prints.length, this.walk.steps)
    if (this.raf) return
    this.then = performance.now()
    this.raf = requestAnimationFrame(this.frame)
  }
  stop() {
    cancelAnimationFrame(this.raf)
    this.raf = 0
  }

  private readonly frame = (now: number) => {
    const dt = Math.min(100, Math.max(0, now - this.then))
    this.then = now
    const [x, y] = this.walk.xy
    const goal = this.still ? 0 : this.walk.heading
    const k = this.still ? 1 : 1 - Math.exp(-dt / 110)
    const r = this.still ? 1 : 1 - Math.exp(-dt / 220)
    this.cam.x += (x - this.cam.x) * k
    this.cam.y += (y - this.cam.y) * k
    this.cam.turn += wrap(goal - this.cam.turn) * r
    this.draw()
    const settled = Math.hypot(x - this.cam.x, y - this.cam.y) < 0.05 && Math.abs(wrap(goal - this.cam.turn)) < 0.1
    this.raf = settled ? 0 : requestAnimationFrame(this.frame)
  }

  private draw() {
    const { canvas, cam } = this
    const c = canvas.getContext('2d')
    if (!c) return
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    const s = Math.min(w, h) / ACROSS_M
    const t = (cam.turn * Math.PI) / 180
    const cos = Math.cos(t)
    const sin = Math.sin(t)
    // The runner stands a little below the middle, so there is more to see ahead.
    const cx = w / 2
    const cy = h * 0.56
    /** Metres on the ground to pixels on the page. */
    const px = (p: XY): XY => {
      const dx = p[0] - cam.x
      const dy = p[1] - cam.y
      return [cx + (dx * cos - dy * sin) * s, cy - (dx * sin + dy * cos) * s]
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0)
    c.fillStyle = this.paper
    c.fillRect(0, 0, w, h)
    c.lineCap = 'round'
    c.lineJoin = 'round'
    const reach = Math.hypot(w, h) / s
    const path = (parts: XY[][]) => {
      c.beginPath()
      for (const part of parts) part.forEach((p, i) => { const [x, y] = px(p); if (i) c.lineTo(x, y); else c.moveTo(x, y) })
    }
    const seen = this.shapes.filter((f) => f.box[2] > cam.x - reach && f.box[0] < cam.x + reach && f.box[3] > cam.y - reach && f.box[1] < cam.y + reach)
    for (const id of LAYER_ORDER) {
      const ls = this.style.layers[id]
      // Streets show here even when the print leaves them out: the runner needs them.
      const street = id === 'paths' || id === 'minor' || id === 'major'
      if (!ls.show && !street) continue
      c.strokeStyle = c.fillStyle = ls.color
      c.lineWidth = street ? { paths: 3, minor: 6, major: 9 }[id] : 2
      for (const f of seen) {
        if (f.layer !== id) continue
        path(f.parts)
        if (f.area && !ls.outline) c.fill('evenodd')
        else c.stroke()
      }
    }
    // The routes there are, then the run so far.
    const line = (l: XY[], color: string, width: number, dash: number[] = []) => {
      if (l.length < 2) return
      c.setLineDash(dash)
      path([l])
      c.strokeStyle = this.paper
      c.lineWidth = width + 4
      if (!dash.length) c.stroke()
      c.strokeStyle = color
      c.lineWidth = width
      c.stroke()
      c.setLineDash([])
    }
    for (const r of this.routes) line(r.line, r.color, 5)
    line(this.walk.trail, this.color, 7)
    // The way ahead, dotted, up to the corner a turn waits for.
    const ahead = this.walk.ahead(this.walk.lean ? 400 : 110)
    line(ahead.line, this.paper, 9)
    line(ahead.line, this.color, 5, [0.1, 12])

    // A ring round the corner the runner will take.
    if (ahead.corner) {
      const [x, y] = px(ahead.corner)
      c.beginPath()
      c.arc(x, y, 17, 0, Math.PI * 2)
      c.strokeStyle = this.paper
      c.lineWidth = 9
      c.stroke()
      c.strokeStyle = this.color
      c.lineWidth = 4
      c.stroke()
    }

    const ink = this.style.text.color
    for (const p of this.prints.slice(-60)) this.shoe(c, px(p.at), wrap(p.heading - cam.turn), p.foot, this.paper, this.color, 0.8)
    // The runner: both feet, the one that landed last in front.
    const [rx, ry] = px(this.walk.xy)
    c.beginPath()
    c.arc(rx, ry, 25, 0, Math.PI * 2)
    c.fillStyle = this.color
    c.fill()
    c.lineWidth = 3
    c.strokeStyle = this.paper
    c.stroke()
    const face = wrap(this.walk.heading - cam.turn)
    const front = this.prints[this.prints.length - 1]?.foot ?? 'right'
    for (const f of ['left', 'right'] as const) this.shoe(c, [rx, ry], face, f, this.color, this.paper, 1.15, f === front ? 5 : -5)

    // Landmarks close by, named upright.
    c.font = '600 13px -apple-system, "Helvetica Neue", Helvetica, Arial, sans-serif'
    c.textAlign = 'center'
    const taken: [number, number, number, number][] = [[rx - 28, ry - 28, rx + 28, ry + 28]]
    const [wx, wy] = this.walk.xy
    const near = this.places.map((p) => ({ p, d: Math.hypot(p.at[0] - wx, p.at[1] - wy) })).filter((o) => o.d < ACROSS_M * 0.6).sort((a, b) => a.d - b.d).slice(0, 12)
    for (const { p } of near) {
      const [x, y] = px(p.at)
      const half = c.measureText(p.name).width / 2 + 4
      const box: [number, number, number, number] = [x - half, y - 24, x + half, y + 6]
      if (taken.some((b) => box[0] < b[2] && b[0] < box[2] && box[1] < b[3] && b[1] < box[3])) continue
      taken.push(box)
      c.beginPath()
      c.arc(x, y, 4.5, 0, Math.PI * 2)
      c.fillStyle = this.style.pinColor
      c.fill()
      c.lineWidth = 4
      c.strokeStyle = this.paper
      c.strokeText(p.name, x, y - 10)
      c.fillStyle = ink
      c.fillText(p.name, x, y - 10)
    }
  }

  /** A shoe print: the sole and the heel, beside the line the runner takes. */
  private shoe(c: CanvasRenderingContext2D, at: XY, turn: number, foot: Foot, edge: string, fill: string, size: number, ahead = 0) {
    c.save()
    c.translate(at[0], at[1])
    c.rotate((turn * Math.PI) / 180)
    c.scale(size, size)
    c.translate(foot === 'left' ? -7 : 7, -ahead)
    c.beginPath()
    c.ellipse(0, -4, 4, 6.5, 0, 0, Math.PI * 2)
    c.ellipse(0, 7, 3, 3.6, 0, 0, Math.PI * 2)
    c.lineWidth = 2.5
    c.strokeStyle = edge
    c.stroke()
    c.fillStyle = fill
    c.fill()
    c.restore()
  }
}
