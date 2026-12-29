import { describe, expect, it } from 'vitest'
import { endHeading, STEP_M, Walk, wrap, type Net, type Spot } from './walk'
import { pathLengthKm } from '../map/geo'
import { emptyRoute, removePoint, routeFromTrack, routeLine } from '../map/route'
import { buildGraph } from '../map/graph'
import type { LonLat } from '../map/types'
import { createEngine } from '../worker/engine'
import { parseOverpass, type OverpassResult } from '../map/osm'

// A street grid: 5 × 5 crossings, 120 m apart, and a dead end 60 m north of the top right one.
const LON = -75.18
const LAT = 39.96
const KX = 111320 * Math.cos((LAT * Math.PI) / 180)
const at = (x: number, y: number): LonLat => [LON + x / KX, LAT + y / 110574]
const id = (i: number, j: number) => j * 5 + i
const nodes: number[] = []
for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) nodes.push(...at(i * 120, j * 120))
nodes.push(...at(480, 540))
const links: number[] = []
for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) {
  if (i < 4) links.push(id(i, j), id(i + 1, j))
  if (j < 4) links.push(id(i, j), id(i, j + 1))
}
links.push(id(4, 4), 25)
const net: Net = { nodes: Float64Array.from(nodes), links: Int32Array.from(links) }
/** Half way up the first block of the third street, facing north. */
const start: Spot = { a: id(2, 0), b: id(2, 1), q: at(240, 60) }
const run = (w: Walk, n: number) => { for (let i = 0; i < n; i++) w.step() }

describe('running with two fingers', () => {
  it('goes forward one step for each change of foot', () => {
    const w = new Walk(net, start)
    expect(w.foot('left')).toBe('moved')
    expect(w.foot('right')).toBe('moved')
    expect(w.foot('left')).toBe('moved')
    expect(w.metres).toBeCloseTo(3 * STEP_M, 6)
    expect(w.xy[0]).toBeCloseTo(0, 3)
    expect(w.xy[1]).toBeCloseTo(3 * STEP_M, 3)
    expect(w.steps).toBe(3)
  })
  it('turns at the next corner on the side of the foot put down twice, and goes straight on after it', () => {
    for (const [f, east] of [['left', -1], ['right', 1]] as const) {
      const w = new Walk(net, start)
      w.foot(f)
      expect(w.foot(f)).toBe('leaned')
      expect(w.ahead(400).corner?.[1]).toBeCloseTo(60, 3)
      run(w, 9)
      expect(w.lean).toBe(0)
      expect(w.xy[0]).toBeCloseTo(east * (10 * STEP_M - 60), 3)
      expect(w.xy[1]).toBeCloseTo(60, 3)
      expect(Math.abs(wrap(w.heading - east * 90))).toBeLessThan(0.01)
      run(w, 5)
      expect(w.xy[1]).toBeCloseTo(60, 3)
    }
  })
  it('straightens up when the other foot is put down twice, and more taps of one foot change nothing', () => {
    const w = new Walk(net, start)
    w.foot('left'); w.foot('left')
    expect(w.lean).toBe(-1)
    w.foot('right'); w.foot('right')
    expect(w.lean).toBe(0)
    expect(w.foot('right')).toBe('leaned')
    expect(w.foot('right')).toBe('leaned')
    expect(w.lean).toBe(1)
    expect(Math.abs(wrap(w.heading))).toBeLessThan(0.01)
    w.back()
    expect(w.lean).toBe(0)
  })
  it('stops where the street ends, and can turn round there', () => {
    const w = new Walk(net, { a: id(4, 4), b: 25, q: at(480, 500) })
    run(w, 3)
    expect(w.step()).toBe('end')
    expect(w.blocked).toBe(true)
    expect(w.metres).toBeCloseTo(40, 3)
    expect(w.foot('left')).toBe('end')
    expect(w.foot('left')).toBe('turned')
    expect(w.step()).toBe('moved')
    expect(w.metres).toBeCloseTo(52, 3)
  })
  it('steps back exactly, over corners and turns, to the start', () => {
    const w = new Walk(net, start)
    const seen: string[] = []
    const look = () => JSON.stringify([w.xy, w.heading, w.lean, w.metres, w.steps, w.trail])
    const taps = ['left', 'right', 'right', 'left', 'right', 'left', 'right', 'left', 'right', 'left', 'left', 'right', 'right', 'left'] as const
    for (const f of taps) { seen.push(look()); w.foot(f) }
    while (seen.length) { expect(w.back()).toBe(true); expect(look()).toBe(seen.pop()) }
    expect(w.back()).toBe(false)
  })
  it('shows the way ahead that it then takes', () => {
    const w = new Walk(net, start)
    w.foot('right'); w.foot('right')
    const line = w.ahead(400).line
    run(w, 7)
    const [x, y] = w.xy
    const onLine = line.slice(1).some((b, i) => {
      const a = line[i] as [number, number]
      return Math.abs(Math.hypot(x - a[0], y - a[1]) + Math.hypot(x - b[0], y - b[1]) - Math.hypot(b[0] - a[0], b[1] - a[1])) < 0.01
    })
    expect(x).toBeGreaterThan(30)
    expect(onLine).toBe(true)
  })
})

describe('starting on a corner', () => {
  it('takes the street that goes on the way the route was going', () => {
    for (const [heading, x, y] of [[90, 1, 0], [-90, -1, 0], [0, 0, 1], [180, 0, -1]] as const) {
      const w = new Walk(net, { a: id(2, 1), b: id(2, 2), q: at(240, 120) }, heading)
      w.step()
      expect(w.xy[0]).toBeCloseTo(x * STEP_M, 2)
      expect(w.xy[1]).toBeCloseTo(y * STEP_M, 2)
    }
  })
  it('at a dead end faces the only way there is, and counts true steps', () => {
    const w = new Walk(net, { a: id(4, 4), b: 25, q: at(480, 540) }, 0)
    w.step()
    expect([w.steps, Math.round(w.metres)]).toEqual([1, 12])
    w.back()
    expect([w.steps, w.metres]).toEqual([0, 0])
  })
  it('knows the next foot after a step back', () => {
    const w = new Walk(net, start)
    w.foot('left'); w.foot('right'); w.back()
    expect(w.nextFoot).toBe('right')
  })
})

describe('a run as a route', () => {
  it('has a point at each corner, legs that meet, and the length that was run', () => {
    const w = new Walk(net, start)
    w.foot('right'); w.foot('right'); run(w, 16)
    w.foot(w.steps % 2 ? 'right' : 'left')
    const r = w.addTo(emptyRoute())
    expect(r?.points).toHaveLength(3)
    expect(r?.kinds).toEqual(['roads', 'roads'])
    r?.legs.forEach((leg, i) => {
      expect(leg[0]).toEqual(r.points[i])
      expect(leg[leg.length - 1]).toEqual(r.points[i + 1])
    })
    // The page counts along the round earth, the runner on the flat map: they agree within 0.5 %.
    expect(pathLengthKm(routeLine(r ?? emptyRoute())) * 1000).toBeGreaterThan(w.metres * 0.995)
    expect(pathLengthKm(routeLine(r ?? emptyRoute())) * 1000).toBeLessThan(w.metres * 1.005)
  })
  it('goes on from the end of the route there is, and keeps that route as it was', () => {
    const before = routeFromTrack([at(240, 0), at(243, 60)])
    const w = new Walk(net, start)
    run(w, 4)
    const r = w.addTo(before)
    expect(r?.points.slice(0, 2)).toEqual(before.points)
    expect(r?.legs[0]).toEqual(before.legs[0])
    expect(r?.legs[1]?.[0]).toEqual(before.points[1])
    expect(r?.kinds).toEqual(['track', 'roads'])
  })
  it('can be edited like a drawn one', () => {
    const w = new Walk(net, start)
    w.foot('right'); w.foot('right'); run(w, 16)
    const r = w.addTo(emptyRoute())
    const g = buildGraph([])
    expect(removePoint(r ?? emptyRoute(), 1, g, 'roads').route.points).toHaveLength(2)
  })
  it('is nothing when no step was made', () => {
    const w = new Walk(net, start)
    w.foot('left'); w.back()
    expect(w.addTo(emptyRoute())).toBeNull()
  })
  it('starts the way the route was going', () => {
    expect(endHeading(emptyRoute())).toBe(0)
    expect(endHeading(routeFromTrack([at(0, 0), at(50, 0)]))).toBeCloseTo(90, 1)
    const w = new Walk(net, start, 180)
    run(w, 1)
    expect(w.xy[1]).toBeCloseTo(-STEP_M, 3)
  })
})

describe('the ground the engine sends', () => {
  it('starts on the street the route ends on, even a small piece joined to nothing', async () => {
    const way = (n: number, pts: LonLat[]) => ({ type: 'way' as const, id: n, tags: { highway: 'residential' }, geometry: pts.map(([lon, lat]) => ({ lon, lat })) })
    const big = Array.from({ length: 60 }, (_, i) => at(i * 10, 0))
    const engine = createEngine(async () => parseOverpass({ elements: [way(1, big), way(2, [at(0, 90), at(80, 90)])] }))
    await engine.handle({ id: 1, type: 'load', bbox: { west: -76, east: -75, south: 39, north: 40 }, buildings: false })
    const own = await engine.handle({ id: 2, type: 'ground', p: at(40, 90), on: true })
    expect(own.type === 'ground' && own.start?.q[1]).toBeCloseTo(at(0, 90)[1], 6)
  })
  it('holds every street once and the nearest spot, and leaves the network as it was', async () => {
    const geometry = [at(0, 0), at(100, 0), at(100, 100)].map(([lon, lat]) => ({ lon, lat }))
    const map: OverpassResult = { elements: [{ type: 'way', id: 1, tags: { highway: 'residential' }, geometry }] }
    const engine = createEngine(async () => parseOverpass(map))
    await engine.handle({ id: 1, type: 'load', bbox: { west: -76, east: -75, south: 39, north: 40 }, buildings: false })
    for (let i = 0; i < 2; i++) {
      const g = await engine.handle({ id: 2, type: 'ground', p: at(50, 10), on: false })
      if (g.type !== 'ground') throw new Error(g.type)
      expect(g.nodes).toHaveLength(6)
      expect(Array.from(g.links)).toEqual([0, 1, 1, 2])
      expect(g.start?.q[0]).toBeCloseTo(at(50, 0)[0], 6)
    }
    const far = await engine.handle({ id: 3, type: 'ground', p: at(5000, 5000), on: false })
    expect(far.type === 'ground' && far.start).toBeNull()
  })
})
