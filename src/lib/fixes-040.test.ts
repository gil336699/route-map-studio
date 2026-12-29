// Tests for the bugs the QA of 0.3.1 found.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BackSteps, layersIn, type HistoryLike } from './back'
import { fitFrame, fitsPage, newDoc } from './doc'
import { fetchMap } from './overpass'
import { isTyping } from './typing'
import { scaleBar } from '../map/furniture'
import { ICONS } from '../map/icons'
import { PLACE_ICON } from '../map/places'
import { routeFromTrack } from '../map/route'
import { parseRouteFile } from '../map/routefile'
import type { LonLat, RouteItem } from '../map/types'

afterEach(() => vi.unstubAllGlobals())

describe('keys', () => {
  it('are shortcuts after a click on a tick box, a switch, a slider or a colour', () => {
    for (const type of ['checkbox', 'radio', 'range', 'color']) expect(isTyping({ tagName: 'INPUT', type }), type).toBe(false)
    expect(isTyping({ tagName: 'BUTTON' })).toBe(false)
    expect(isTyping(null)).toBe(false)
  })
  it('belong to a text field, a number box and a list', () => {
    expect(isTyping({ tagName: 'INPUT', type: 'text' })).toBe(true)
    expect(isTyping({ tagName: 'INPUT' })).toBe(true)
    expect(isTyping({ tagName: 'SELECT' })).toBe(true)
    expect(isTyping({ tagName: 'DIV', isContentEditable: true })).toBe(true)
  })
})

/** A made-up tab: its history, and what the page shows. */
function tab() {
  const entries: unknown[] = [null]
  let at = 0
  let steps: BackSteps | null = null
  const h: HistoryLike = {
    get state() { return entries[at] },
    pushState: (s: unknown) => { entries.splice(at + 1); entries.push(s); at++ },
    replaceState: (s: unknown) => { entries[at] = s },
    go: (d = 0) => { at = Math.max(0, Math.min(entries.length - 1, at + d)); steps?.moved(entries[at]) },
  }
  const page = { open: [] as string[] }
  steps = new BackSteps(h, (left) => { page.open = [...left]; steps?.now(page.open) })
  return { h, page, show: (l: string[]) => { page.open = l; steps?.now(l) }, get at() { return at } }
}

describe('Back', () => {
  it('closes one layer at a time, and only then leaves', () => {
    const t = tab()
    t.show(['help'])
    t.show(['help', 'confirm'])
    expect(t.at).toBe(2)
    t.h.go(-1)
    expect(t.page.open).toEqual(['help'])
    t.h.go(-1)
    expect(t.page.open).toEqual([])
    expect(t.at).toBe(0)
  })
  it('leaves no step behind when a layer is closed on the page', () => {
    const t = tab()
    t.show(['help'])
    t.show([])
    expect(t.at).toBe(0)
    expect(layersIn(t.h.state)).toEqual([])
  })
  it('does not open a closed layer again on Forward', () => {
    const t = tab()
    t.show(['help'])
    t.h.go(-1)
    t.h.go(1)
    expect(t.page.open).toEqual([])
    expect(t.at).toBe(0)
  })
})

describe('files and downloads', () => {
  it('say what to do with a file that is neither GPX nor GeoJSON', () => {
    expect(() => parseRouteFile('run.fit', '\u000e\u0010.FIT')).toThrow(/not a GPX or GeoJSON file/)
    expect(() => parseRouteFile('run.txt', '{"type":')).toThrow(/not valid JSON/)
  })
  it('do not call the servers busy when none could be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    const news: string[] = []
    const box = { west: -75.2, south: 39.9, east: -75.1, north: 40 }
    await expect(fetchMap(box, false, undefined, { onProgress: (t) => news.push(t), wait: async () => undefined })).rejects.toThrow(/Could not reach/)
    expect(news.some((t) => /busy/.test(t))).toBe(false)
    expect(news.some((t) => /No map server could be reached/.test(t))).toBe(true)
  })
  it('know when a route is too long for the widest map', () => {
    const d = newDoc()
    const route = (to: LonLat): RouteItem => ({ id: 'r', name: 'r', color: '#e4572e', route: routeFromTrack([[-75.2, 39.9], to]) })
    const near = [route([-75.0, 40.0])]
    const far = [route([-74.3, 40.2])]
    expect(fitsPage(fitFrame(d.frame, d.style, near) ?? d.frame, d.style, near)).toBe(true)
    expect(fitsPage(fitFrame(d.frame, d.style, far) ?? d.frame, d.style, far)).toBe(false)
  })
})

describe('what the print says', () => {
  it('names a scale bar of 0.025 miles exactly', () => {
    const pen = { size: 3, min: 2.8, line: 0.4 }
    const words = scaleBar({ style: 'bracket', units: 'mi', mmPerKm: 1500, mapKm: 0.2, pen }, 0, 0).marks.flatMap((m) => (m.kind === 'text' ? [m.text] : []))
    expect(words).toEqual(['0.025 MILES'])
  })
  it('does not call a bar a brewery in the key', () => {
    expect(ICONS.find((i) => i.id === PLACE_ICON.bar)?.legend).toBe('Bars and breweries')
  })
})
