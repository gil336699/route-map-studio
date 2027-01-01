/// <reference lib="webworker" />
// Finds the way through the streets off the page's own thread, so the camera and the buttons never wait for it.
import type { LonLat, Route } from '../map/types'
import { followLine, routeFrom, streetsFrom, type Streets } from './follow'
import type { Pt } from './see'

export type Ask =
  /** The street network, flat, as the map engine gives it. Sent once. */
  | { type: 'streets'; nodes: Float64Array; links: Int32Array }
  /** A line on the map to follow. */
  | { type: 'line'; id: number; line: LonLat[]; loop: boolean }

export interface Answer {
  id: number
  /** Null when no street is near the line. */
  found: { route: Route; line: LonLat[]; metres: number; loose: boolean } | null
}

let streets: Streets | null = null

self.onmessage = (e: MessageEvent<Ask>) => {
  const ask = e.data
  if (ask.type === 'streets') {
    streets = streetsFrom(ask.nodes, ask.links)
    return
  }
  const s = streets
  const o = s?.nodes[0]
  let found: Answer['found'] = null
  if (s && o) {
    const kx = 111320 * Math.cos((o[1] * Math.PI) / 180)
    const got = followLine(s, ask.line.map((p): Pt => [(p[0] - o[0]) * kx, (o[1] - p[1]) * 110574]), ask.loop)
    if (got) found = { route: routeFrom(s, got.way), line: got.way.map((i) => s.nodes[i] as LonLat), metres: got.metres, loose: got.loose }
  }
  self.postMessage({ id: ask.id, found } satisfies Answer)
}
