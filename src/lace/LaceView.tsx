// Draw it with a shoelace: the lace on your table is the route. The camera (or a photo) finds the lace, and the streets
// under it answer with the run that looks most like it. Loaded only when it is opened. Pictures never leave the device.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Btn } from '../components/Controls'
import { makeProjection } from '../map/geo'
import { clearArea, formatDistance } from '../map/scene'
import type { Frame, Route, Style } from '../map/types'
import type { Answer } from './streets.worker'
import { StreetsAsker } from './ask'
import { findLace, lengthOf, type Lace, type Pt } from './see'
import './lace.css'

export interface LaceProps {
  /** The street network, flat: lon, lat for each node, and the two nodes of each segment. */
  nodes: Float64Array
  links: Int32Array
  /** The print as it is now, and the page and map it was drawn for. */
  svg: string
  frame: Frame
  map: Frame
  style: Style
  paper: string
  color: string
  onUse: (route: Route, metres: number) => void
  onClose: () => void
}

/** The long side of the picture the finder looks at. */
const LOOK = 240
/** How much of the page the lace may fill: as it opens, and the smallest and largest. */
const FILL = { start: 0.72, min: 0.16, max: 0.98, step: 1.1 }

const stepped = (v: number, longer: boolean) => (longer ? Math.min(FILL.max, v * FILL.step) : Math.max(FILL.min, v / FILL.step))
/** Whether the main pointer is a finger: a phone has a camera that looks down, and a laptop has not. */
const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

type From = 'camera' | 'photo' | 'drawn'

/** A heart drawn as a lace on a table, for a look at how it works without a lace at hand. */
function drawnLace(): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = 480
  c.height = 360
  const g = c.getContext('2d') as CanvasRenderingContext2D
  g.fillStyle = '#4b4640'
  g.fillRect(0, 0, 480, 360)
  g.beginPath()
  g.moveTo(240, 320)
  g.bezierCurveTo(60, 190, 60, 50, 160, 46)
  g.bezierCurveTo(200, 46, 218, 92, 240, 92)
  g.bezierCurveTo(262, 92, 280, 46, 320, 46)
  g.bezierCurveTo(420, 50, 420, 190, 246, 316)
  g.strokeStyle = '#f4f2ee'
  g.lineWidth = 9
  g.lineCap = 'round'
  g.stroke()
  return c
}

/** Where a lace lies on the page, in millimetres: turned, and `by` that much from the middle of the part of the map that shows. */
function onPage(lace: Lace, frame: Frame, style: Style, fill: number, turn: number, by: Pt): Pt[] {
  const cos = Math.cos((turn * Math.PI) / 180)
  const sin = Math.sin((turn * Math.PI) / 180)
  const line = lace.line.map(([x, y]): Pt => [x * cos - y * sin, x * sin + y * cos])
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const [x, y] of line) {
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    y0 = Math.min(y0, y)
    y1 = Math.max(y1, y)
  }
  const a = clearArea(frame, style)
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const reach = a.round
    ? Math.max(...line.map(([x, y]) => Math.hypot(x - cx, y - cy))) / a.rx
    : Math.max((x1 - x0) / 2 / a.rx, (y1 - y0) / 2 / a.ry)
  const k = fill / Math.max(reach, 1e-6)
  return line.map(([x, y]) => [a.cx + by[0] + (x - cx) * k, a.cy + by[1] + (y - cy) * k])
}

const poly = (pts: Pt[]) => pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ')

/** How far a lace has moved since the last look, as a share of its length. */
const moved = (a: Lace, b: Lace) => {
  const far = (p: Pt, line: Pt[]) => Math.min(...line.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])))
  return Math.max(...a.line.filter((_, i) => i % 8 === 0).map((p) => far(p, b.line)), ...b.line.filter((_, i) => i % 8 === 0).map((p) => far(p, a.line))) / Math.max(1, lengthOf(b.line))
}

export default function LaceView({ nodes, links, svg, frame, map, style, paper, color, onUse, onClose }: LaceProps) {
  const box = useRef<HTMLDivElement>(null)
  const seen = useRef<HTMLCanvasElement>(null)
  const video = useRef<HTMLVideoElement | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const file = useRef<HTMLInputElement>(null)
  /** Counts the pictures asked for, so a camera or a photo that comes late cannot take over from a newer one. */
  const ask = useRef(0)
  const [from, setFrom] = useState<From | null>(null)
  const [held, setHeld] = useState(false)
  const [lace, setLace] = useState<Lace | null>(null)
  const [fill, setFill] = useState(FILL.start)
  const [turn, setTurn] = useState(0)
  const [by, setBy] = useState<Pt>([0, 0])
  const [trouble, setTrouble] = useState('')
  const last = useRef<Lace | null>(null)
  /** A press on Shorter or Longer that has not changed the run yet. */
  const sizing = useRef<{ longer: boolean; was: number; left: number } | null>(null)
  const asker = useRef<StreetsAsker | null>(null)
  const [found, setFound] = useState<Answer['found']>(null)
  /** The streets have answered, if only to say there is no way. */
  const [answered, setAnswered] = useState(false)
  const [stopped, setStopped] = useState(false)

  /** Look at a picture: show it, and find the lace in it. */
  const look = useCallback((src: CanvasImageSource, w: number, h: number) => {
    const c = seen.current
    const g = c?.getContext('2d', { willReadFrequently: true })
    if (!c || !g || !w || !h) return false
    const k = LOOK / Math.max(w, h)
    c.width = Math.max(1, Math.round(w * k))
    c.height = Math.max(1, Math.round(h * k))
    // A drawing may have no background: it lies on white paper then.
    g.fillStyle = '#fff'
    g.fillRect(0, 0, c.width, c.height)
    g.drawImage(src, 0, 0, c.width, c.height)
    const found = findLace(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height)
    if (found) {
      // A hand's tremble and the camera's grain do not count, so the route stays still when the lace does.
      if (!last.current || last.current.loop !== found.loop || last.current.crossed !== found.crossed || moved(found, last.current) > 0.012) {
        last.current = found
        setLace(found)
      }
      g.beginPath()
      found.line.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
      g.lineJoin = 'round'
      g.lineWidth = 4
      g.strokeStyle = '#fff'
      g.stroke()
      g.lineWidth = 2
      g.strokeStyle = '#c8102e'
      g.stroke()
    }
    return !!found
  }, [])

  const stopCamera = useCallback(() => {
    for (const t of stream.current?.getTracks() ?? []) t.stop()
    stream.current = null
    video.current = null
  }, [])
  useEffect(() => () => {
    ask.current++
    stopCamera()
  }, [stopCamera])

  const start = (kind: From) => {
    stopCamera()
    last.current = null
    asker.current?.forget()
    sizing.current = null
    setTurn(0)
    setBy([0, 0])
    setLace(null)
    setFound(null)
    setAnswered(false)
    setTrouble('')
    setHeld(false)
    setFrom(kind)
    // The button that was pressed may go away, and the focus with it.
    box.current?.focus()
    return ++ask.current
  }

  const camera = async () => {
    const mine = start('camera')
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('none', 'NotFoundError')
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 } }, audio: false })
      if (mine !== ask.current) return s.getTracks().forEach((t) => t.stop())
      stream.current = s
      const v = document.createElement('video')
      v.muted = true
      v.playsInline = true
      v.srcObject = s
      video.current = v
      await v.play()
    } catch (e) {
      if (mine !== ask.current) return
      stopCamera()
      setFrom(null)
      const name = e instanceof DOMException ? e.name : ''
      setTrouble(name === 'NotAllowedError' ? 'The camera is not allowed here. Allow it in the browser, or choose a photo.'
        : name === 'NotFoundError' ? 'No camera was found. Choose a photo instead.' : 'The camera could not start. Choose a photo instead.')
    }
  }
  // The camera: a look, then a rest as long as the look took, so a slow phone keeps up.
  const live = from === 'camera' && !held
  useEffect(() => {
    if (!live) return
    let timer = 0
    const again = () => {
      const v = video.current
      const t0 = performance.now()
      if (v && v.readyState >= 2 && v.videoWidth) {
        const found = look(v, v.videoWidth, v.videoHeight)
        setTrouble(found ? '' : 'No lace in sight yet. Show all of it on a plain table: a light lace on a dark table, or a dark one on a light table.')
      }
      timer = window.setTimeout(again, Math.max(160, performance.now() - t0))
    }
    again()
    return () => window.clearTimeout(timer)
  }, [live, look])

  const photo = async (f: File | undefined) => {
    if (!f) return
    const mine = start('photo')
    const url = URL.createObjectURL(f)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      if (mine !== ask.current) return
      if (!look(img, img.naturalWidth, img.naturalHeight)) setTrouble('No lace was found in that photo. Take it from above: a light lace on a dark plain table, or a dark one on a light table.')
    } catch {
      if (mine !== ask.current) return
      setFrom(null)
      setTrouble('That file is not a picture this browser can open. Try a JPEG or a PNG.')
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  const drawn = () => {
    start('drawn')
    const c = drawnLace()
    look(c, c.width, c.height)
  }

  // The lace on the page, and the streets' answer to it.
  const line = useMemo(() => (lace && !lace.crossed ? onPage(lace, frame, style, fill, turn, by) : null), [lace, frame, style, fill, turn, by])
  useEffect(() => {
    const a = new StreetsAsker(new Worker(new URL('./streets.worker.ts', import.meta.url), { type: 'module' }), nodes, links, (f) => {
      // One press should change the run: when a step of the size finds the same run again, take the next step too.
      const w = sizing.current
      if (w && f && w.left > 0 && (w.longer ? f.metres < w.was + 1 : f.metres > w.was - 1)) {
        w.left--
        setFill((v) => stepped(v, w.longer))
      } else sizing.current = null
      setFound(f)
      setAnswered(true)
    }, () => setStopped(true))
    asker.current = a
    return () => {
      a.stop()
      asker.current = null
    }
  }, [nodes, links])
  useEffect(() => {
    if (!line || !lace) return
    const { toLonLat } = makeProjection(map)
    asker.current?.ask(line.map(([x, y]) => toLonLat(x, y)), lace.loop)
  }, [line, lace, map])
  const answer = line ? found : null
  const way = useMemo(() => {
    if (!answer) return null
    const { toMm } = makeProjection(map)
    return answer.line.map(toMm)
  }, [answer, map])

  const url = useMemo(() => URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), [svg])
  useEffect(() => () => URL.revokeObjectURL(url), [url])

  const size = (longer: boolean) => {
    sizing.current = answer ? { longer, was: answer.metres, left: 5 } : null
    setFill((v) => stepped(v, longer))
  }
  /** Move the shape over the page, with its middle kept on the map. */
  const shift = useCallback((dx: number, dy: number) => {
    const a = clearArea(frame, style)
    setBy(([x, y]) => [Math.max(-a.rx, Math.min(a.rx, x + dx)), Math.max(-a.ry, Math.min(a.ry, y + dy))])
  }, [frame, style])
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const onDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    const k = frame.widthMm / Math.max(1, e.currentTarget.getBoundingClientRect().width)
    shift((e.clientX - d.x) * k, (e.clientY - d.y) * k)
    d.x = e.clientX
    d.y = e.clientY
  }

  // Focus comes in when it opens and goes back when it closes. Tab stays inside.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    box.current?.focus()
    return () => previous?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
      const far = frame.widthMm * 0.02
      const way = { ArrowLeft: [-far, 0], ArrowRight: [far, 0], ArrowUp: [0, -far], ArrowDown: [0, far] }[e.key]
      if (way) {
        e.preventDefault()
        shift(way[0] as number, way[1] as number)
      }
      if (e.key !== 'Tab') return
      const items = [...(box.current?.querySelectorAll<HTMLElement>('button') ?? [])]
      const at = items.indexOf(document.activeElement as HTMLElement)
      e.preventDefault()
      items[at < 0 ? (e.shiftKey ? items.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, shift, frame.widthMm])

  const W = frame.widthMm
  const pt = W / 420
  const routeW = (style.route.widthPt * 25.4) / 72
  const say = stopped ? 'This part of the app stopped. Close it, save your project, then reload the page.' : trouble
    || (!from ? 'Lay a shoelace on the table in the shape you want to run, or draw the shape on paper with a thick pen. The streets find the run most like it.'
      : !lace ? 'Looking for the lace…'
        : lace.crossed ? 'The lace crosses itself, or something lies on it. Lay it without a crossing.'
          : !answer && !answered ? 'Looking for the streets…'
            : !answer ? 'No run fits that shape here. Press Longer or Shorter, or drag the shape on the map.'
              : answer.loose ? 'The streets only come near that shape here. Press Longer, turn it, or drag it on the map.'
                : from === 'drawn' ? 'A heart, drawn as a lace. Drag it on the map, or now try your own.'
                  : from === 'photo' ? 'Drag the shape on the map to run somewhere else.'
                    : held ? 'Held. Drag the shape on the map to place it, or go on with the lace.'
                      : lace.loop ? 'A loop, for the ends meet. Bend or turn the lace, and the run changes with it.' : 'Bend or turn the lace, and the run changes with it. Bring the ends together for a loop.')
  const none = answer ? undefined : 'There is no route yet.'

  return (
    <div ref={box} className="laceview" role="dialog" aria-modal="true" aria-label="Draw it with a shoelace" tabIndex={-1}>
      <div className="lace-print">
        <div className={line ? 'lace-sheet held' : 'lace-sheet'} style={{ '--ratio': W / frame.heightMm, background: paper } as React.CSSProperties}
          onPointerDown={(e) => {
            if (e.button !== 0 || !line || drag.current) return
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
          }}
          onPointerMove={onDrag} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}>
          <img src={url} alt="" draggable={false} />
          <svg viewBox={`0 0 ${W} ${frame.heightMm}`} role="img" aria-label={answer ? 'The print with the new route on it' : 'The print'}>
            {line ? <polyline points={poly(line)} className="lace-halo" strokeWidth={pt * 3.4} /> : null}
            {line ? <polyline points={poly(line)} className="lace-line" strokeWidth={pt * 1.6} strokeDasharray={`${pt * 4} ${pt * 3.4}`} /> : null}
            {way ? <polyline points={poly(way)} className="lace-route" stroke={paper} strokeWidth={routeW * 1.9} /> : null}
            {way ? <polyline points={poly(way)} className="lace-route" stroke={color} strokeWidth={routeW} /> : null}
          </svg>
        </div>
      </div>
      <div className="glass lace-card">
        <p className="lace-say" role="status" aria-live="polite">{say}</p>
        <div className={from ? 'lace-seen' : 'lace-seen off'}>
          <canvas ref={seen} role="img" aria-label={from === 'camera' ? 'What the camera sees, with the lace it found' : 'The picture, with the lace found in it'} />
        </div>
        {from ? (
          <div className="lace-size">
            <strong>{answer ? formatDistance(answer.metres / 1000, style.distance.units) : '—'}</strong>
            <Btn tip="A shorter run of the same shape." onClick={() => size(false)} disabledReason={!line ? 'There is no lace yet.' : fill <= FILL.min ? 'This is as short as it goes.' : undefined}>Shorter</Btn>
            <Btn tip="A longer run of the same shape." onClick={() => size(true)} disabledReason={!line ? 'There is no lace yet.' : fill >= FILL.max ? 'It fills the page. Zoom the map out for a longer run.' : undefined}>Longer</Btn>
            <Btn tip="Turn the shape a little to the right." onClick={() => setTurn((t) => (t + 15) % 360)} disabledReason={line ? undefined : 'There is no lace yet.'}>Turn</Btn>
            {from === 'camera' ? <Btn tip={held ? 'Look through the camera again.' : 'Keep this shape, so you can let go of the phone.'} onClick={() => setHeld((h) => !h)} disabledReason={lace ? undefined : 'There is no lace yet.'}>{held ? 'Go on' : 'Hold'}</Btn> : null}
          </div>
        ) : null}
        <div className="btn-row">
          {from === 'camera' ? null : <Btn variant={!from && coarse ? 'primary' : undefined} tip="Point the camera down at the lace. Your browser asks first." onClick={() => void camera()}>Use the camera</Btn>}
          <Btn variant={!from && !coarse ? 'primary' : undefined} tip="A photo of a lace from above, or of a thick line drawn on paper." onClick={() => file.current?.click()}>Choose a photo</Btn>
          {from ? null : <Btn tip="See how it works with a lace drawn for you." onClick={drawn}>Show me with a heart</Btn>}
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void photo(e.target.files?.[0]); e.target.value = '' }} />
        </div>
        <p className="hint">The pictures stay on this device. Nothing is saved or sent.</p>
      </div>
      <div className="lace-end">
        <Btn className="glass" tip="Go back to the print, and leave everything as it was." shortcut="Esc" onClick={onClose}>Close</Btn>
        <Btn variant="primary" tip="Put this run on the map. Undo takes it off again." onClick={() => { if (answer) onUse(answer.route, answer.metres) }} disabledReason={none}>Use this route</Btn>
      </div>
    </div>
  )
}
