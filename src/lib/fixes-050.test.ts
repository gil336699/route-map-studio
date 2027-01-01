// Tests for the problems the QA of 0.4.0 found (1 Jan 2027).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyLook, fitFrame, fitsPage, newDoc, type Doc } from './doc'
import { indexedDbCache } from './mapcache'
import { LOOKS, type Look } from './presets'
import { routeFromTrack } from '../map/route'
import { buildScene, clearArea, mapFrame, placeLabel } from '../map/scene'
import { makeProjection } from '../map/geo'
import type { LonLat } from '../map/types'

afterEach(() => vi.unstubAllGlobals())

/** A loop round central Philadelphia, `w` and `h` degrees from the middle to its edge. */
const loop = (w: number, h: number): LonLat[] => Array.from({ length: 120 }, (_, i) => {
  const a = (i / 119) * 2 * Math.PI
  return [-75.17 + w * Math.cos(a), 39.95 + h * Math.sin(a)]
})
/** A route round a square block: its corners reach farther from the middle than a round one. */
const BLOCK: LonLat[] = [[-75.18, 39.9423], [-75.16, 39.9423], [-75.16, 39.9577], [-75.18, 39.9577], [-75.18, 39.9423]]
function fitted(lookId: string, widthMm: number, heightMm: number, track: LonLat[]): Doc {
  const d = applyLook(newDoc(), LOOKS.find((l) => l.id === lookId) as Look)
  d.frame = { ...d.frame, widthMm, heightMm }
  ;(d.routes[0] as Doc['routes'][number]).route = routeFromTrack(track)
  return { ...d, frame: fitFrame(d.frame, d.style, d.routes) ?? d.frame }
}

describe('fixed: Fit hid part of a route', () => {
  for (const [look, what] of [['emblem', 'inside the circle'], ['marathon', 'above the words over the map'], ['vintage', 'on a plain page']] as const) {
    it(`keeps every point ${what}, for wide, tall and round loops on every page`, () => {
      for (const [w, h] of [[304.8, 355.6], [101.6, 101.6], [300, 300]] as const) for (const track of [loop(0.03, 0.004), loop(0.004, 0.03), loop(0.012, 0.009), BLOCK]) {
        const d = fitted(look, w, h, track)
        const { toMm } = makeProjection(mapFrame(d.frame, d.style))
        for (const p of track) {
          const [x, y] = toMm(p)
          if (look === 'marathon') expect(y).toBeLessThan(h * 0.8)
          if (look === 'emblem') expect(Math.hypot(x - w / 2, y - (h * 0.8) / 2)).toBeLessThan((Math.min(w, h * 0.8) / 2) * 0.94)
          expect(x > 0 && x < w && y > 0).toBe(true)
        }
        expect(fitsPage(d.frame, d.style, d.routes)).toBe(true)
      }
    })
  }
  it('says so when the circle cuts a route that fits the page', () => {
    const d = fitted('vintage', 101.6, 101.6, loop(0.012, 0.004))
    expect(fitsPage(d.frame, d.style, d.routes)).toBe(true)
    expect(fitsPage(d.frame, { ...d.style, shape: 'circle' }, d.routes)).toBe(false)
  })
  it('leaves a plain page as it was: the route takes 80 % of it, in the middle', () => {
    const d = fitted('vintage', 304.8, 355.6, loop(0.012, 0.004))
    expect(d.frame.widthKm).toBeCloseTo(0.024 * 111.32 * Math.cos((39.95 * Math.PI) / 180) * 1.25, 2)
    expect(d.frame.centerLat).toBeCloseTo(39.95, 6)
    expect(clearArea(d.frame, d.style).round).toBe(false)
  })
})

describe('fixed: words cut off or on top of each other', () => {
  it('a label by the edge of a circle goes where it shows whole', () => {
    const rect = { w: 100, h: 100 }
    expect(placeLabel('RESTROOMS', 78, 30, 1.5, 3, rect, []).anchor).toBe('start')
    expect(placeLabel('RESTROOMS', 78, 30, 1.5, 3, { ...rect, circle: 47 }, []).anchor).toBe('end')
  })
  it('a label too long for the circle goes where most of it shows, never outside', () => {
    const rect = { w: 80, h: 80, circle: 37.6 }
    // To the right it would start at the edge of the circle; to the left it crosses the middle.
    expect(placeLabel('SCHUYLKILL RIVER BOATHOUSE', 62, 68, 2, 2.82, rect, []).anchor).toBe('end')
  })
  it('the key of a pocket print with a big number is not on top of the subtitle', () => {
    const key = (w: number, h: number) => {
      const d = fitted('marathon', w, h, loop(0.012, 0.009))
      d.pins = [{ id: 'a', at: [-75.17, 39.95], label: 'Park', icon: 'park' }, { id: 'b', at: [-75.171, 39.951], label: 'Steps', icon: 'star' }]
      const svg = buildScene({ features: [], ...d }).svg
      const subtitle = Number(/id="subtitle" x="[\d.]+" y="([\d.]+)"/.exec(svg)?.[1])
      const unit = Number(/id="hero-unit" x="[\d.]+" y="([\d.]+)"/.exec(svg)?.[1])
      const row = /<g id="legend".*?<circle cx="[\d.]+" cy="([\d.]+)" r="([\d.]+)".*?<text x="[\d.]+" y="([\d.]+)"/s.exec(svg) ?? []
      return { gap: Number(row[1]) - Number(row[2]) - subtitle, beside: Number(row[3]) === unit }
    }
    expect(key(101.6, 101.6).gap).toBeGreaterThan(0.5)
    expect(key(101.6, 101.6).beside).toBe(true)
    // A shirt back has room, and keeps the key where it was.
    expect(key(304.8, 355.6).beside).toBe(false)
  })
  it('the scale bar and compass stay clear of the credit on a pocket print', () => {
    const d = fitted('vintage', 101.6, 101.6, loop(0.012, 0.009))
    d.style.furniture = { ...d.style.furniture, scale: true, compass: true, scaleStyle: 'bracket' }
    const svg = buildScene({ features: [], ...d }).svg
    const bar = /<g id="scale-bar".*?<\/g>/s.exec(svg)?.[0] ?? ''
    const right = Math.max(...[...bar.matchAll(/[MLH]([\d.]+)/g)].map((m) => Number(m[1])))
    const creditLeft = 101.6 * 0.982 - 2.82 * 0.74
    expect(right).toBeGreaterThan(50)
    expect(creditLeft - right).toBeGreaterThan(1)
  })
})

describe('fixed: with the disk full, a download never ended', () => {
  it('saving the copy gives up when the browser aborts it', async () => {
    const tx = { objectStore: () => ({ put: () => undefined }), error: new DOMException('full', 'QuotaExceededError') } as unknown as IDBTransaction
    const db = { transaction: () => { setTimeout(() => tx.onabort?.(new Event('abort')), 5); return tx } }
    vi.stubGlobal('indexedDB', { open: () => { const r = { result: db } as unknown as IDBOpenDBRequest; setTimeout(() => r.onsuccess?.(new Event('success')), 1); return r } })
    const end = await Promise.race([
      indexedDbCache().put({ west: 0, south: 0, east: 1, north: 1 }, false, { features: [], places: [], droppedRings: 0 }).then(() => 'done'),
      new Promise((r) => setTimeout(() => r('still waiting'), 500)),
    ])
    expect(end).toBe('done')
  })
})
