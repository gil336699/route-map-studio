// Route Map Studio: the workspace. The print fills the window and the controls float in glass around it,
// in the order a designer works: place, route, look, text, export. The map engine runs in a worker.
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType } from 'react'
import { ConfirmDialog, HelpDialog, QuickStart, type ConfirmState } from './components/Dialogs'
import { Dock, type Status } from './components/Dock'
import { ExportPanel } from './components/panels/ExportPanel'
import { LookPanel } from './components/panels/LookPanel'
import { PlacePanel } from './components/panels/PlacePanel'
import { RoutePanel, type RouteOps } from './components/panels/RoutePanel'
import { TextPanel } from './components/panels/TextPanel'
import { PrintCheckCard } from './components/PrintCheckCard'
import { Tabs } from './components/Tabs'
import { TooltipLayer } from './components/Tooltip'
import { TopBar } from './components/TopBar'
import { Viewport, type Tool } from './components/Viewport'
import { BackSteps } from './lib/back'
import { applyLook, downloadBox, fitFrame, fitsPage, isCovered, lookIdOf, MAX_KM, newDoc, nextRoute, setBuildings, uid, type Doc } from './lib/doc'
import { emptyHistory, record, stepBack, stepForward, type Change, type History } from './lib/history'
import { openFile, saveFile, svgToPng } from './lib/files'
import type { PlaceResult } from './lib/nominatim'
import { LOOKS, type Look } from './lib/presets'
import { parseProject, serializeProject } from './lib/project'
import { isTyping } from './lib/typing'
import { useEngine } from './lib/useEngine'
import { waitingCard } from './lib/waiting'
import { PLACE_ICON } from './map/places'
import { emptyRoute, isClosed, routeFromTrack, type RouteEdit } from './map/route'
import { parseRouteFile } from './map/routefile'
import { makeProjection } from './map/geo'
import { formatDistance, mapFrame } from './map/scene'
import type { Feature, LonLat, Pin, Place, Route, RouteItem } from './map/types'
import type { EngineResponse } from './worker/messages'
import type FootView from './foot/FootView'
import type { Walk } from './foot/walk'
import type LaceView from './lace/LaceView'

type Tab = 'place' | 'route' | 'look' | 'text' | 'export'
type SceneRes = Extract<EngineResponse, { type: 'scene' }>
type FootViewProps = ComponentProps<typeof FootView>
const NO_PLACES: Place[] = []
type LoadedRes = Extract<EngineResponse, { type: 'loaded' }>

const TABS: { id: Tab; label: string; tip: string }[] = [
  { id: 'place', label: 'Place', tip: 'Find the area and download its map.' },
  { id: 'route', label: 'Route', tip: 'Draw or import routes, and pick landmarks along them.' },
  { id: 'look', label: 'Look', tip: 'Colours, inks, shirt, layers and line weights.' },
  { id: 'text', label: 'Text', tip: 'Club name, distance and the key.' },
  { id: 'export', label: 'Export', tip: 'Print size and files for Illustrator.' },
]

const QUICKSTART_KEY = 'route-map-studio.quickstart.v1'

// The example: down the Parkway, across to the Schuylkill Banks and back up the river trail.
const EXAMPLE: LonLat[] = [
  [-75.1785, 39.9645], [-75.17423, 39.96099], [-75.16986, 39.95807], [-75.18349, 39.94897],
  [-75.18211, 39.95], [-75.17938, 39.95501], [-75.17924, 39.96013], [-75.18285, 39.96503],
]

/** A run with two fingers that is on: the runner, the ground, and the view, which is loaded when it is first opened. */
interface Run {
  id: string
  walk: Walk
  features: Feature[]
  View: ComponentType<FootViewProps>
}

/** Laying a route with a shoelace: the streets, flat, and the view, which is loaded when it is first opened. */
interface Laying {
  nodes: Float64Array
  links: Int32Array
  View: ComponentType<ComponentProps<typeof LaceView>>
}

const PART_MISSING = 'That part of the app could not be loaded. Check your connection, save your project, then reload the page.'
const TOO_WIDE = `Not everything fits: the map is at most ${MAX_KM} km wide, so part of a route is off the page.`

const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'route-map'

function seenQuickStart(): boolean {
  try {
    return localStorage.getItem(QUICKSTART_KEY) === '1'
  } catch {
    return true
  }
}

export default function App() {
  const call = useEngine()
  const [doc, setDocState] = useState<Doc>(newDoc)
  const [version, setVersion] = useState(0)
  const [savedVersion, setSavedVersion] = useState(0)
  const dirty = version !== savedVersion
  // The newest document, updated the moment an edit is made rather than on the next render, so edits
  // that run one after another (fast clicks, undo) each start from the one before.
  const docRef = useRef(doc)
  const setDoc = useCallback((next: Doc) => {
    docRef.current = next
    setDocState(next)
  }, [])
  const edit = useCallback((fn: (d: Doc) => Doc) => {
    setDoc(fn(docRef.current))
    setVersion((v) => v + 1)
  }, [setDoc])

  // Undo and redo for routes and pins. The ref is the truth; the state is for the buttons.
  const historyRef = useRef<History>(emptyHistory())
  const [history, setHistoryState] = useState<History>(emptyHistory)
  const setHistory = useCallback((h: History) => {
    historyRef.current = h
    setHistoryState(h)
  }, [])
  /** Make a change that undo can take back. */
  const change = useCallback((c: Change, fn: (d: Doc) => Doc) => {
    edit(fn)
    setHistory(record(historyRef.current, c))
  }, [edit, setHistory])

  const [tab, setTab] = useState<Tab>('place')
  const [tool, setToolState] = useState<Tool>('move')
  const [follow, setFollow] = useState(true)
  const [selectedId, setSelectedId] = useState('')
  const [scene, setScene] = useState<SceneRes | null>(null)
  const [loaded, setLoaded] = useState<LoadedRes | null>(null)
  const loadedRef = useRef(loaded)
  useEffect(() => {
    loadedRef.current = loaded
  })
  const [loadingSince, setLoadingSince] = useState<number | null>(null)
  const [loadingText, setLoadingText] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [status, setStatus] = useState<Status | null>(null)
  const [view, setView] = useState<'print' | 'shirt'>('print')
  const [dialog, setDialog] = useState<null | 'help' | 'quickstart'>(() => (seenQuickStart() ? null : 'quickstart'))
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [exporting, setExportingState] = useState<string | undefined>(undefined)
  const exportingRef = useRef<string | undefined>(undefined)
  const setExporting = (v: string | undefined) => {
    exportingRef.current = v
    setExportingState(v)
  }

  const statusId = useRef(0)
  const say = useCallback((text: string, kind: Status['kind'] = 'info') => {
    statusId.current += 1
    setStatus({ text, kind, id: statusId.current })
  }, [])
  // Routine messages fade; warnings stay until something else happens.
  useEffect(() => {
    if (!status || status.kind !== 'info') return
    const id = status.id
    const t = window.setTimeout(() => setStatus((s) => (s && s.id === id ? null : s)), 6000)
    return () => window.clearTimeout(t)
  }, [status])

  useEffect(() => {
    if (loadingSince === null) return
    const t = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(t)
  }, [loadingSince])
  const loadingSeconds = loadingSince === null ? null : Math.max(0, Math.round((now - loadingSince) / 1000))

  const selected = doc.routes.find((r) => r.id === selectedId) ?? doc.routes[0]
  // The point picked on the map for removing, in the Draw tool.
  const [picked, setPicked] = useState<{ id: string; index: number } | null>(null)
  const pickedIndex = tool === 'draw' && picked && selected && picked.id === selected.id && picked.index < selected.route.points.length ? picked.index : null
  const setTool = useCallback((t: Tool) => {
    setToolState(t)
    setView('print')
  }, [])

  // While the example works out its route, the print's card stays up until the picture with the route
  // arrives, so the print never shows blank or half done in between. `holdFor` is that route's id.
  const [preparing, setPreparing] = useState<string | null>(null)
  const holdFor = useRef<string | null>(null)
  const release = useCallback(() => {
    holdFor.current = null
    setPreparing(null)
  }, [])

  // Drawing: the newest request wins, and only one is with the worker at a time.
  const sceneReq = useMemo(
    () => ({ frame: doc.frame, style: doc.style, detail: doc.detail, routes: doc.routes, pins: doc.pins }),
    [doc.frame, doc.style, doc.detail, doc.routes, doc.pins],
  )
  const pendingScene = useRef<typeof sceneReq | null>(null)
  const sceneBusy = useRef(false)
  useEffect(() => {
    pendingScene.current = sceneReq
    if (sceneBusy.current) return
    sceneBusy.current = true
    void (async () => {
      while (pendingScene.current) {
        const req = pendingScene.current
        pendingScene.current = null
        const res = await call({ type: 'scene', ...req })
        if (res.type === 'scene') {
          setScene(res)
          if (req.routes.some((r) => r.id === holdFor.current && r.route.points.length > 0)) release()
        } else if (res.type === 'error') {
          release()
          say(`The print could not be drawn: ${res.message}`, 'warn')
        }
      }
      sceneBusy.current = false
    })()
  }, [sceneReq, loaded, call, say, release])

  // Downloading. A newer download replaces an older one: the older one ends 'replaced'.
  const loadSeq = useRef(0)
  const download = useCallback(async (d: Doc, fresh = false): Promise<'ok' | 'failed' | 'stopped' | 'replaced'> => {
    const seq = ++loadSeq.current
    setLoadingSince(Date.now())
    setNow(Date.now())
    setLoadingText('Downloading the map from OpenStreetMap…')
    const res = await call({ type: 'load', bbox: downloadBox(d.frame, d.style), buildings: d.buildings, fresh }, (text) => {
      if (seq === loadSeq.current) setLoadingText(text)
    })
    if (seq !== loadSeq.current) return 'replaced'
    setLoadingSince(null)
    if (res.type === 'loaded') {
      setLoaded(res)
      const lines = res.counts.minor + res.counts.major + res.counts.paths
      const houses = res.buildings ? `${res.counts.buildings.toLocaleString()} buildings, ` : ''
      if (res.cachedAt) {
        const days = Math.floor((Date.now() - res.cachedAt) / 86_400_000)
        say(`Map opened from this browser’s copy, saved ${days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`}. For the newest data, press Download again in the Place tab.`)
      } else {
        say(`Map downloaded in ${(res.ms / 1000).toFixed(1)} s: ${lines.toLocaleString()} streets and paths, ${houses}${res.places.length} landmarks.`)
      }
      return 'ok'
    }
    if (res.type === 'error') say(res.message, 'warn')
    if (res.type === 'cancelled') say(loadedRef.current ? 'Download stopped. The map you had is still here.' : 'Download stopped.')
    return res.type === 'cancelled' ? 'stopped' : 'failed'
  }, [call, say])

  // Buildings on: when the map in view came without them, download it again with them. If that download
  // fails or is stopped, buildings go back off, so the switch never shows on over a map without them.
  const onBuildings = (on: boolean) => {
    const next = setBuildings(docRef.current, on)
    edit((d) => setBuildings(d, on))
    const map = loadedRef.current
    if (!on || !map || map.buildings) return
    void download(next).then((r) => {
      if (r !== 'failed' && r !== 'stopped') return
      edit((d) => setBuildings(d, false))
      setStatus((st) => (st ? { ...st, text: `${st.text} Buildings are off again.` } : st))
    })
  }
  const cancelDownload = useCallback(() => {
    void call({ type: 'cancel' })
  }, [call])

  // Route edits run one after another, each on the result of the one before, so fast clicks never
  // lose a point.
  const chain = useRef<Promise<void>>(Promise.resolve())
  const queue = useCallback((op: () => Promise<void>) => {
    chain.current = chain.current.then(op).catch(() => undefined)
  }, [])
  const routeOf = (id: string): Route => docRef.current.routes.find((r) => r.id === id)?.route ?? emptyRoute()
  /** A new shape for a route, which undo can take back. `what` names it: "Undid adding a point." */
  const setRoute = useCallback((id: string, route: Route, what: string) => {
    const before = docRef.current.routes.find((r) => r.id === id)?.route
    if (!before || before === route) return
    change({ kind: 'route', id, before, after: route, what }, (d) => ({ ...d, routes: d.routes.map((r) => (r.id === id ? { ...r, route } : r)) }))
  }, [change])

  /** Remove, move or insert a point of a route, then say anything the user should know. */
  const editPoint = useCallback((id: string, op: RouteEdit, what: string, then?: (index?: number) => void) => {
    queue(async () => {
      const res = await call({ type: 'edit-route', route: routeOf(id), op })
      if (res.type === 'route') {
        setRoute(id, res.route, what)
        if (res.note) say(res.note, 'warn')
        then?.(res.index)
      } else if (res.type === 'error') say(res.message, 'warn')
    })
  // routeOf reads the ref, so it needs no dependency.
  }, [queue, call, setRoute, say])

  const undo = () => queue(async () => {
    const back = stepBack(docRef.current, historyRef.current)
    if (!back) return say('Nothing to undo.')
    edit(() => back.doc)
    setHistory(back.history)
    say(`Undid ${back.change.what}.`)
  })
  const redo = () => queue(async () => {
    const again = stepForward(docRef.current, historyRef.current)
    if (!again) return say('Nothing to redo.')
    edit(() => again.doc)
    setHistory(again.history)
    say(`Redid ${again.change.what}.`)
  })

  /** A run with two fingers that is on, or loading. */
  const running = useRef<{ end: () => void } | null>(null)
  const onPick = (p: LonLat) => {
    // A run is on its way: a click meant for the map as it was would end up under it.
    if (running.current) return
    if (tool === 'pin') {
      const pin: Pin = { id: uid('p'), at: p, label: '', icon: 'star' }
      const index = docRef.current.pins.length
      change({ kind: 'pin', id: pin.id, before: null, after: pin, index, what: 'dropping a pin' }, (d) => ({ ...d, pins: [...d.pins, pin] }))
      setTab('route')
      requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`pin-label-${pin.id}`)?.focus()))
      say('Pin dropped. Type its label and pick its icon in the Route tab.')
      return
    }
    const id = selected?.id
    if (!id) return
    const roads = follow && !!loaded
    if (follow && !loaded && !routeOf(id).points.length) say('No map yet, so points join with straight lines. Download a map to follow roads.')
    queue(async () => {
      const res = await call({ type: 'add-point', route: routeOf(id), p, follow: roads })
      if (res.type === 'route') {
        setRoute(id, res.route, 'adding a point')
        if (res.note) say(res.note, 'warn')
      } else if (res.type === 'error') say(res.message, 'warn')
    })
  }

  // Editing the selected route on the map.
  const editWhat: Record<RouteEdit['kind'], string> = { move: 'moving a point', insert: 'the detour', split: 'adding a point on the line', remove: 'removing a point' }
  // A new point is not picked: its handle is there to drag, and a bubble after every detour would only
  // need closing before the next click could add a point.
  const onEditRoute = (op: RouteEdit) => {
    const id = selected?.id
    if (id && !running.current) editPoint(id, op, editWhat[op.kind])
  }
  const onPreviewEdit = async (op: RouteEdit): Promise<Route | null> => {
    const id = selected?.id
    if (!id) return null
    const res = await call({ type: 'edit-route', route: routeOf(id), op, preview: true })
    return res.type === 'route' ? res.route : null
  }
  const removePicked = (i: number) => {
    const id = selected?.id
    if (!id) return
    setPicked(null)
    editPoint(id, { kind: 'remove', index: i, mode: follow && !!loaded ? 'roads' : 'straight' }, 'removing a point')
  }
  /** Pick the next or previous point, for editing by keyboard. The map follows to a point out of view. */
  const stepPoint = (by: 1 | -1) => {
    const r = selected?.route
    if (!r || !r.points.length || !selected) return
    const n = r.points.length
    const at = pickedIndex === null ? (by > 0 ? 0 : n - 1) : (pickedIndex + by + n) % n
    setPicked({ id: selected.id, index: at })
    const p = r.points[at] as LonLat
    const d = docRef.current
    const m = mapFrame(d.frame, d.style)
    const [x, y] = makeProjection(m).toMm(p)
    const edge = Math.min(m.widthMm, m.heightMm) * 0.12
    if (x < edge || x > m.widthMm - edge || y < edge || y > m.heightMm - edge) {
      edit((x0) => ({ ...x0, frame: { ...x0.frame, centerLon: p[0], centerLat: p[1] } }))
    }
  }

  const onView = (next: { centerLon: number; centerLat: number; widthKm: number }) => {
    edit((d) => ({ ...d, frame: { ...d.frame, ...next } }))
  }

  const fit = () => {
    const f = fitFrame(docRef.current.frame, docRef.current.style, docRef.current.routes)
    if (!f) return say('Draw or import a route first, then fit the map to it.')
    edit((d) => ({ ...d, frame: { ...d.frame, centerLon: f.centerLon, centerLat: f.centerLat, widthKm: f.widthKm } }))
    if (!fitsPage(f, docRef.current.style, docRef.current.routes)) say(TOO_WIDE, 'warn')
  }


  const importRoute = async () => {
    const file = await openFile('.gpx,.geojson,.json,application/gpx+xml,application/geo+json')
    if (!file) return
    let track: LonLat[]
    try {
      track = parseRouteFile(file.name, await file.text())
    } catch (e) {
      return say(e instanceof Error ? e.message : 'That file could not be read.', 'warn')
    }
    const route = routeFromTrack(track)
    const into = selected?.id
    queue(async () => {
      const d = docRef.current
      const target = into && !routeOf(into).points.length ? into : null
      let routes: RouteItem[]
      let id: string
      if (target) {
        id = target
        routes = d.routes.map((r) => (r.id === id ? { ...r, route } : r))
      } else {
        const r = nextRoute(d, lookIdOf(d.style, LOOKS) || 'vintage')
        const name = file.name.replace(/\.[^.]+$/, '').slice(0, 40)
        id = r.id
        routes = [...d.routes, { ...r, name: name || r.name, route }]
      }
      // Fit the page to every route, the new one included.
      const f = fitFrame(d.frame, d.style, routes)
      const frame = f ? { ...d.frame, centerLon: f.centerLon, centerLat: f.centerLat, widthKm: f.widthKm } : d.frame
      const added = routes.find((r) => r.id === id) as RouteItem
      const what = `importing ${file.name}`
      const c: Change = target
        ? { kind: 'route', id, before: routeOf(id), after: route, what }
        : { kind: 'add-route', item: added, index: d.routes.length, what }
      change(c, (x) => ({
        ...x,
        frame,
        routes: x.routes.some((r) => r.id === id) ? x.routes.map((r) => (r.id === id ? { ...r, route } : r)) : [...x.routes, added],
      }))
      setSelectedId(id)
      say(`Imported ${track.length.toLocaleString()} points from ${file.name}${target ? '' : ' into a new route'}.`)
      const wide = !fitsPage(frame, d.style, routes)
      if (wide) say(TOO_WIDE, 'warn')
      // The download has news of its own, so the warning is said again after it.
      if (!isCovered(loadedRef.current?.bbox ?? null, frame, d.style)) void download({ ...d, routes, frame }).then((r) => { if (wide && r === 'ok') say(TOO_WIDE, 'warn') })
    })
  }

  // Running a stretch of the route with two fingers. It goes on from the end of the selected route, or starts
  // at the middle of the map, and what was run is one change for undo. It holds the line of route edits from
  // the press on the button until the run is over, so nothing can change the route under the runner.
  const [run, setRun] = useState<Run | null>(null)
  /** The shoelace view is loading. Only one of the two opens. */
  const openingLace = useRef(false)
  const startRun = () => {
    const id = selected?.id
    if (!id || running.current || openingLace.current) return
    const over = new Promise<void>((end) => { running.current = { end } })
    queue(async () => {
      try {
        const route = routeOf(id)
        const last = route.points[route.points.length - 1]
        const { centerLon, centerLat } = docRef.current.frame
        const parts = await Promise.all([import('./foot/FootView'), import('./foot/walk')]).catch(() => null)
        if (!parts) return say(PART_MISSING, 'warn')
        const g = await call({ type: 'ground', p: last ?? [centerLon, centerLat], on: !!last })
        if (g.type !== 'ground') return
        if (!g.start) return say(`No street is within 200 m of the ${last ? 'end of this route' : 'middle of the map'}, so there is nowhere to run from.`, 'warn')
        const [{ default: View }, { Walk, endHeading }] = parts
        const walk = new Walk(g, g.start, endHeading(route))
        setPicked(null)
        setRun({ id, walk, features: g.features, View })
        await over
        const next = walk.addTo(route)
        if (!next) return
        setRoute(id, next, 'the stretch you ran')
        // On a phone the print is above the panel, so bring back into view what the run made.
        document.querySelector('.stage')?.scrollIntoView({ block: 'start' })
        const off = !fitsPage(docRef.current.frame, docRef.current.style, docRef.current.routes)
        say(`You ran ${formatDistance(walk.metres / 1000, docRef.current.style.distance.units).toLowerCase()} in ${walk.steps} steps. ${isClosed(route) ? 'It goes on from the end of the closed loop' : 'It is part of the route now'}, and Undo takes it off.${off ? ' Press Fit to see all of it.' : ''}`)
      } finally {
        running.current = null
      }
    })
  }
  const endRun = () => {
    if (!run) return
    setRun(null)
    running.current?.end()
  }

  // Laying a route with a shoelace. Nothing changes until the route it found is used.
  const [laying, setLaying] = useState<Laying | null>(null)
  const openLace = async () => {
    if (openingLace.current || running.current) return
    openingLace.current = true
    try {
      const part = await import('./lace/LaceView').catch(() => null)
      if (!part) return say(PART_MISSING, 'warn')
      const { centerLon, centerLat } = docRef.current.frame
      const g = await call({ type: 'ground', p: [centerLon, centerLat], on: false })
      if (g.type !== 'ground') return
      if (!g.links.length) return say('This map has no streets to run on. Download another area first.', 'warn')
      setPicked(null)
      setView('print')
      setLaying({ nodes: g.nodes, links: g.links, View: part.default })
    } finally {
      openingLace.current = false
    }
  }
  const closeLace = () => setLaying(null)
  const laceRoute = (d: Doc) => {
    const into = d.routes.find((r) => r.id === selected?.id)
    return into && !into.route.points.length ? { into, item: into } : { into: null, item: nextRoute(d, lookIdOf(d.style, LOOKS) || 'vintage') }
  }
  const putLace = (route: Route, metres: number) => {
    setLaying(null)
    queue(async () => {
      const d = docRef.current
      const { into, item } = laceRoute(d)
      if (into) setRoute(item.id, route, 'the route from the lace')
      else change({ kind: 'add-route', item: { ...item, route }, index: d.routes.length, what: 'the route from the lace' }, (x) => ({ ...x, routes: [...x.routes, { ...item, route }] }))
      setSelectedId(item.id)
      document.querySelector('.stage')?.scrollIntoView({ block: 'start' })
      say(`${into ? 'Your lace is' : `${item.name} is your lace:`} ${formatDistance(metres / 1000, d.style.distance.units).toLowerCase()} along the streets. Press D to drag its points, or Undo to take it off.`)
    })
  }

  const ops: RouteOps = {
    run: startRun,
    lace: () => void openLace(),
    addRoute: () => {
      const d = docRef.current
      const r = nextRoute(d, lookIdOf(d.style, LOOKS) || 'vintage')
      change({ kind: 'add-route', item: r, index: d.routes.length, what: `adding ${r.name}` }, (x) => ({ ...x, routes: [...x.routes, r] }))
      setSelectedId(r.id)
      setTool('draw')
      say(`${r.name} added. Click the map to draw it.`)
    },
    deleteRoute: (id) => {
      const r = docRef.current.routes.find((x) => x.id === id)
      if (!r || docRef.current.routes.length < 2) return
      const go = () => {
        const now = docRef.current.routes
        const item = now.find((x) => x.id === id)
        if (!item) return
        change({ kind: 'delete-route', item, index: now.indexOf(item), what: `deleting ${item.name || 'the route'}` }, (d) => ({ ...d, routes: d.routes.filter((x) => x.id !== id) }))
      }
      if (!routeOf(id).points.length) return go()
      setConfirm({ title: `Delete ${r.name}?`, body: `Its ${routeOf(id).points.length} points will be lost.`, confirm: 'Delete', danger: true, onConfirm: go })
    },
    renameRoute: (id, name) => edit((d) => ({ ...d, routes: d.routes.map((r) => (r.id === id ? { ...r, name } : r)) })),
    recolorRoute: (id, color) => edit((d) => ({ ...d, routes: d.routes.map((r) => (r.id === id ? { ...r, color } : r)) })),
    setDashed: (id, dashed) => edit((d) => ({ ...d, routes: d.routes.map((r) => (r.id === id ? { ...r, dashed } : r)) })),
    undo,
    redo,
    closeLoop: () => {
      const id = selected?.id
      if (!id) return
      queue(async () => {
        const res = await call({ type: 'close-loop', route: routeOf(id), follow: follow && !!loaded })
        if (res.type === 'route') {
          setRoute(id, res.route, 'closing the loop')
          if (res.note) say(res.note, 'warn')
        }
      })
    },
    clear: () => {
      const id = selected?.id
      if (!id) return
      setConfirm({
        title: `Clear ${selected.name}?`, body: `All ${routeOf(id).points.length} points of this route will be removed.`, confirm: 'Clear', danger: true,
        onConfirm: () => queue(async () => setRoute(id, emptyRoute(), `clearing ${selected.name || 'the route'}`)),
      })
    },
    importRoute: () => void importRoute(),
    fit,
    togglePlace: (p: Place) => {
      const pins = docRef.current.pins
      const had = pins.find((x) => x.id === p.id)
      if (had) {
        change({ kind: 'pin', id: p.id, before: had, after: null, index: pins.indexOf(had), what: `removing ${p.name}` }, (d) => ({ ...d, pins: d.pins.filter((x) => x.id !== p.id) }))
      } else {
        const pin: Pin = { id: p.id, at: p.at, label: p.name, icon: PLACE_ICON[p.kind] }
        change({ kind: 'pin', id: p.id, before: null, after: pin, index: pins.length, what: `adding ${p.name}` }, (d) => ({ ...d, pins: [...d.pins, pin] }))
      }
    },
    updatePin: (id, patch) => {
      const pins = docRef.current.pins
      const was = pins.find((p) => p.id === id)
      if (!was) return
      const now = { ...was, ...patch }
      const apply = (d: Doc) => ({ ...d, pins: d.pins.map((p) => (p.id === id ? { ...p, ...patch } : p)) })
      // A new icon can be undone; typing a label is undone in the text field itself.
      if (patch.icon !== undefined && patch.icon !== was.icon) change({ kind: 'pin', id, before: was, after: now, index: pins.indexOf(was), what: `the icon of ${was.label || 'a pin'}` }, apply)
      else edit(apply)
    },
    deletePin: (id) => {
      const pins = docRef.current.pins
      const was = pins.find((p) => p.id === id)
      if (!was) return
      change({ kind: 'pin', id, before: was, after: null, index: pins.indexOf(was), what: `removing ${was.label || 'a pin'}` }, (d) => ({ ...d, pins: d.pins.filter((p) => p.id !== id) }))
    },
  }

  const onApplyLook = (look: Look) => {
    const before = docRef.current
    edit((d) => applyLook(d, look))
    const now = docRef.current
    // A circle, or words over the map, can hide part of a route that showed whole before.
    const cut = fitsPage(before.frame, before.style, before.routes) && !fitsPage(now.frame, now.style, now.routes)
    say(`${look.label} look applied. Your words, routes and pins stay as they were.${cut ? ' Part of a route is hidden in this look. Press F or Fit to see all of it.' : ''}`)
  }

  const onPickPlace = (r: PlaceResult) => {
    const next = { ...docRef.current, frame: { ...docRef.current.frame, centerLon: r.lon, centerLat: r.lat, widthKm: r.widthKm } }
    edit((d) => ({ ...d, frame: next.frame }))
    void download(next)
  }

  // Exports draw a fresh picture of exactly what is set now.
  const fresh = async (): Promise<SceneRes | null> => {
    const d = docRef.current
    const res = await call({ type: 'scene', frame: d.frame, style: d.style, detail: d.detail, routes: d.routes, pins: d.pins })
    return res.type === 'scene' ? res : null
  }
  const baseName = () => slug(docRef.current.style.text.title || 'route map')
  const exportSvg = async () => {
    if (exportingRef.current) return
    setExporting('Exporting…')
    try {
      const s = await fresh()
      if (!s) return say('The print could not be drawn for export.', 'warn')
      const name = `${baseName()}.svg`
      const r = await saveFile(new Blob([s.svg], { type: 'image/svg+xml' }), name, 'SVG image', { 'image/svg+xml': ['.svg'] })
      if (r !== 'cancelled') say(`${r === 'saved' ? 'Saved' : 'Downloaded'} ${name}: ${(s.stats.bytes / 1024).toFixed(0)} KB, ${s.check.inks.length} ink${s.check.inks.length === 1 ? '' : 's'}.`)
    } finally {
      setExporting(undefined)
    }
  }
  const exportPng = async (dpi: number) => {
    if (exportingRef.current) return
    setExporting('Making the PNG…')
    say('Making the PNG…', 'busy')
    try {
      const s = await fresh()
      if (!s) return say('The print could not be drawn for export.', 'warn')
      const png = await svgToPng(s.svg, s.frame.widthMm, s.frame.heightMm, dpi)
      const name = `${baseName()}-${png.dpi}dpi.png`
      const r = await saveFile(png.blob, name, 'PNG image', { 'image/png': ['.png'] })
      if (r !== 'cancelled') say(`${r === 'saved' ? 'Saved' : 'Downloaded'} ${name}${png.dpi < dpi ? ` (lowered to ${png.dpi} dpi to fit in memory)` : ''}.`)
      else setStatus(null)
    } catch (e) {
      say(e instanceof Error ? e.message : 'The PNG could not be made.', 'warn')
    } finally {
      setExporting(undefined)
    }
  }
  const saveProject = async () => {
    const v = version
    const d = docRef.current
    const name = `${baseName()}.route-map.json`
    const r = await saveFile(new Blob([serializeProject(d)], { type: 'application/json' }), name, 'Route Map Studio project', { 'application/json': ['.json'] })
    if (r === 'cancelled') return
    setSavedVersion(v)
    say(`${r === 'saved' ? 'Saved' : 'Downloaded'} ${name}.`)
  }
  const openProjectNow = async () => {
    const file = await openFile('.json,application/json')
    if (!file) return
    try {
      const state = parseProject(await file.text())
      if (!state.routes.length) state.routes = [nextRoute(state, lookIdOf(state.style, LOOKS) || 'vintage')]
      release()
      setHistory(emptyHistory())
      setDoc(state)
      setVersion((v) => {
        setSavedVersion(v + 1)
        return v + 1
      })
      setSelectedId(state.routes[0]?.id ?? '')
      say(`Opened ${file.name}. Downloading its map…`)
      void download(state)
    } catch (e) {
      say(e instanceof Error ? e.message : 'That file could not be opened.', 'warn')
    }
  }
  const openProject = () => {
    if (!dirty) return void openProjectNow()
    setConfirm({ title: 'Open another project?', body: 'This one has unsaved changes. They will be lost.', confirm: 'Open', onConfirm: () => void openProjectNow() })
  }

  const runExample = async () => {
    release()
    const fresh = newDoc()
    setHistory(emptyHistory())
    setDoc(fresh)
    setVersion((v) => {
      setSavedVersion(v + 1)
      return v + 1
    })
    setSelectedId(fresh.routes[0]?.id ?? '')
    if ((await download(fresh)) !== 'ok') return
    const id = fresh.routes[0]?.id
    if (!id) return
    holdFor.current = id
    setPreparing('Drawing the example route…')
    const res = await call({ type: 'route-from-points', points: EXAMPLE, follow: true, loop: true })
    if (res.type !== 'route' || !res.route.points.length) {
      release()
      if (res.type === 'error') say(`The example route could not be drawn: ${res.message}`, 'warn')
      return
    }
    edit((x) => {
      const routes = x.routes.map((r) => (r.id === id ? { ...r, name: 'Banks loop', route: res.route } : r))
      const f = fitFrame(x.frame, x.style, routes)
      return {
        ...x, routes,
        frame: f ? { ...x.frame, centerLon: f.centerLon, centerLat: f.centerLat, widthKm: f.widthKm } : x.frame,
        style: { ...x.style, text: { ...x.style.text, title: 'SCHUYLKILL BANKS LOOP', subtitle: 'Philadelphia' } },
      }
    })
    setTab('route')
    say('Here is a loop along the Schuylkill. Try another look, tick a café, then export.')
  }
  const showExample = () => {
    try {
      localStorage.setItem(QUICKSTART_KEY, '1')
    } catch {
      // Private browsing: the quick start shows again next time, which is fine.
    }
    setDialog(null)
    const d = docRef.current
    const hasWork = dirty || d.pins.length > 0 || d.routes.some((r) => r.route.points.length > 0)
    if (!hasWork) return void runExample()
    setConfirm({
      title: 'Replace this project with the example?',
      body: 'The example starts a new project in Philadelphia. Your routes, pins and words here will be lost unless you save first.',
      confirm: 'Show the example',
      danger: true,
      onConfirm: () => void runExample(),
    })
  }
  const closeQuickStart = () => {
    try {
      localStorage.setItem(QUICKSTART_KEY, '1')
    } catch {
      // See above.
    }
    setDialog(null)
  }

  // Keyboard shortcuts. The handlers change every render, so the listener reads them from a ref.
  const letGoPoint = () => setPicked(null)
  const keys = useRef({ undo, redo, fit, saveProject, openProject, exportSvg, setTool, pickedIndex, removePicked, stepPoint, letGoPoint, endRun, closeLace, closeQuickStart })
  useEffect(() => {
    keys.current = { undo, redo, fit, saveProject, openProject, exportSvg, setTool, pickedIndex, removePicked, stepPoint, letGoPoint, endRun, closeLace, closeQuickStart }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[aria-modal="true"]')) return
      const el = e.target as HTMLElement | null
      const typing = isTyping(el)
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      const h = keys.current
      if (mod && k === 's') { e.preventDefault(); void h.saveProject(); return }
      if (mod && k === 'o') { e.preventDefault(); h.openProject(); return }
      if (mod && k === 'e') { e.preventDefault(); void h.exportSvg(); return }
      if (typing) return
      if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); h.undo(); return }
      if ((mod && k === 'z' && e.shiftKey) || (e.ctrlKey && k === 'y')) { e.preventDefault(); h.redo(); return }
      if (mod || e.altKey) return
      // A picked point: Delete removes it, Esc lets it go.
      if (h.pickedIndex !== null && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); h.removePicked(h.pickedIndex); return }
      if (h.pickedIndex !== null && e.key === 'Escape') { h.letGoPoint(); return }
      if (e.key === ']') { h.stepPoint(1); return }
      if (e.key === '[') { h.stepPoint(-1); return }
      if (k === 'd') h.setTool('draw')
      else if (k === 'p') h.setTool('pin')
      else if (k === 'm' || e.key === 'Escape') h.setTool('move')
      else if (k === 'f') h.fit()
      else if (e.key === '?') setDialog('help')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Back closes what is open, one thing at a time, before it leaves the app.
  const layers = useMemo(() => [...(dialog ? [dialog] : []), ...(confirm ? ['confirm'] : []), ...(run ? ['run'] : []), ...(laying ? ['lace'] : [])], [dialog, confirm, run, laying])
  const backSteps = useRef<BackSteps | null>(null)
  useEffect(() => {
    const steps = new BackSteps(window.history, (left) => {
      if (!left.includes('run')) keys.current.endRun()
      if (!left.includes('lace')) keys.current.closeLace()
      if (!left.includes('confirm')) setConfirm(null)
      if (!left.includes('help') && !left.includes('quickstart')) keys.current.closeQuickStart()
    })
    const moved = (e: PopStateEvent) => steps.moved(e.state)
    backSteps.current = steps
    // Closing something steps back in the history, and the browser would scroll to where it was opened.
    window.history.scrollRestoration = 'manual'
    window.addEventListener('popstate', moved)
    return () => {
      window.removeEventListener('popstate', moved)
      steps.stop()
      backSteps.current = null
    }
  }, [])
  useEffect(() => {
    backSteps.current?.now(layers)
  }, [layers])

  // Ask before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty && !run) return
    const onLeave = (e: BeforeUnloadEvent) => {
      if (dirty || (run && run.walk.metres > 0)) e.preventDefault()
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [dirty, run])

  const covered = isCovered(loaded?.bbox ?? null, doc.frame, doc.style)
  const limited = doc.style.inkLimit > 0
  const paper = doc.style.transparent || limited ? doc.style.shirt : doc.style.background
  const shownFrame = scene?.frame ?? doc.frame
  const viewMap = mapFrame(doc.frame, doc.style)
  const shownMap = scene?.mapFrame ?? viewMap
  const hasPoints = doc.routes.some((r) => r.route.points.length > 0)
  const exportReason = !scene ? 'The print is still being drawn.' : exporting
  const waiting = waitingCard({
    downloading: loadingSince !== null, preparing, loadedMapId: loaded?.mapId ?? null,
    shown: scene ? { mapId: scene.mapId, byLayer: scene.stats.byLayer } : null,
  })

  return (
    <div className="app">
      <Viewport
        svg={scene?.svg ?? ''}
        picFrame={shownFrame}
        picMap={shownMap}
        viewMap={viewMap}
        tool={tool}
        route={selected?.route ?? null}
        selectedPoint={pickedIndex}
        onSelectPoint={(i) => setPicked(i === null || !selected ? null : { id: selected.id, index: i })}
        onEdit={onEditRoute}
        onPreview={onPreviewEdit}
        onRemovePoint={removePicked}
        paper={paper}
        busy={waiting}
        empty={!loaded && !hasPoints}
        view={view}
        onPick={onPick}
        onView={onView}
      />

      <aside className="glass panel" aria-label="Settings">
        <header className="brand">
          <strong>Route Map Studio</strong>
          <span className="version">v{__APP_VERSION__}</span>
        </header>
        <Tabs tabs={TABS} value={tab} onChange={setTab} label="Steps" />
        {/* Keyed by tab, so each tab opens at its top instead of as far down as the last tab was scrolled. */}
        <div key={tab} className="panel-body" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
          {tab === 'place' ? (
            <PlacePanel doc={doc} edit={edit} covered={covered} loading={loadingSince !== null} onDownload={() => void download(docRef.current, !!loaded)} onPickPlace={onPickPlace} onBuildings={onBuildings}
              loaded={loaded ? { counts: loaded.counts, places: loaded.places.length, ms: loaded.ms } : null} />
          ) : tab === 'route' ? (
            <RoutePanel doc={doc} selectedId={selected?.id ?? ''} onSelect={setSelectedId} follow={follow} setFollow={setFollow} hasMap={!!loaded}
              routeKm={scene?.stats.routeKm ?? []} places={loaded?.places ?? []} ops={ops}
              undoWhat={history.undo[history.undo.length - 1]?.what ?? null} redoWhat={history.redo[history.redo.length - 1]?.what ?? null} />
          ) : tab === 'look' ? (
            <LookPanel doc={doc} edit={edit} onApplyLook={onApplyLook} onBuildings={onBuildings} />
          ) : tab === 'text' ? (
            <TextPanel doc={doc} edit={edit} firstKm={(scene?.stats.routeKm ?? []).find((k) => k > 0) ?? 0} />
          ) : (
            <ExportPanel doc={doc} edit={edit} ready={!scene ? 'The print is still being drawn.' : undefined} busy={exporting}
              onExportSvg={() => void exportSvg()} onExportPng={(dpi) => void exportPng(dpi)} onSave={() => void saveProject()} onOpen={openProject} />
          )}
        </div>
      </aside>

      <TopBar dirty={dirty} exportReason={exportReason} onOpen={openProject} onSave={() => void saveProject()} onExport={() => void exportSvg()} onHelp={() => setDialog('help')} />
      <PrintCheckCard check={scene?.check ?? null} stats={scene?.stats ?? null} widthMm={doc.frame.widthMm} heightMm={doc.frame.heightMm} shirt={doc.style.shirt}
        inkLimit={doc.style.inkLimit} setInkLimit={(n) => edit((d) => ({ ...d, style: { ...d.style, inkLimit: n } }))} />
      <Dock tool={tool} setTool={setTool} status={status} loadingSeconds={loadingSeconds} loadingText={loadingText} onCancel={cancelDownload}
        showDownload={!!loaded && !covered && loadingSince === null} onDownload={() => void download(docRef.current)} view={view} setView={setView} />

      {dialog === 'quickstart' ? <QuickStart onExample={showExample} onClose={closeQuickStart} /> : null}
      {dialog === 'help' ? <HelpDialog onClose={() => setDialog(null)} onQuickStart={() => setDialog('quickstart')} /> : null}
      {confirm ? <ConfirmDialog state={confirm} onClose={() => setConfirm(null)} /> : null}
      {run ? <run.View walk={run.walk} features={run.features} places={loaded?.places ?? NO_PLACES} style={doc.style} routes={doc.routes} index={doc.routes.findIndex((r) => r.id === run.id)} onDone={endRun} /> : null}
      {laying && scene ? <laying.View nodes={laying.nodes} links={laying.links} svg={scene.svg} frame={scene.frame} map={scene.mapFrame} style={doc.style} paper={paper} color={laceRoute(doc).item.color} onUse={putLace} onClose={closeLace} /> : null}
      <TooltipLayer />
    </div>
  )
}
