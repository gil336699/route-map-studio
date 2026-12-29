// Run it with two fingers: the window becomes the ground, and two fingers are the runner's feet. Tapping them in
// turn runs along the real streets, and what was run becomes part of the route. Loaded only when it is opened.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Btn } from '../components/Controls'
import { tip } from '../components/tip'
import { routeLine } from '../map/route'
import { formatDistance } from '../map/scene'
import type { Feature, Place, RouteItem, Style } from '../map/types'
import { Ground } from './ground'
import type { Foot, Walk } from './walk'
import './foot.css'

interface Props {
  walk: Walk
  features: Feature[]
  places: Place[]
  style: Style
  routes: RouteItem[]
  /** Which of the routes is run. */
  index: number
  onDone: () => void
}

const HINT = 'Tap left, right, left, right to run. The same foot twice turns you at the next corner on that side.'

/** What to say about where the runner is. */
function news(walk: Walk, beside: string | null): string {
  if (walk.blocked) return 'The street ends here on this map. Step back, or turn round.'
  if (walk.lean) {
    const side = walk.lean < 0 ? 'left' : 'right'
    if (walk.ahead(400).corner) return `You take the next way ${side}.`
    return `No way ${side} close by. Run on, or tap ${side === 'left' ? 'right' : 'left'} twice to go straight.`
  }
  if (walk.steps < 6) return HINT
  return beside ? `Passing ${beside}.` : 'The same foot twice turns you at the next corner.'
}

export default function FootView({ walk, features, places, style, routes, index, onDone }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const ground = useRef<Ground | null>(null)
  const [now, setNow] = useState({ metres: 0, steps: 0, text: HINT, last: null as Foot | null })

  const show = useCallback((last: Foot | null) => {
    const g = ground.current
    g?.wake()
    setNow({ metres: walk.metres, steps: walk.steps, text: news(walk, g?.beside() ?? null), last })
  }, [walk])
  const put = useCallback((f: Foot) => {
    const before = walk.steps
    walk.foot(f)
    if (walk.steps > before) ground.current?.stamp(f)
    show(f)
  }, [walk, show])
  const back = useCallback(() => {
    walk.back()
    show(null)
  }, [walk, show])
  const turn = useCallback(() => {
    walk.turnRound()
    show(null)
  }, [walk, show])

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const g = new Ground(el, walk, features, places, style, routes, routes.map((r) => routeLine(r.route)), index, still)
    ground.current = g
    g.wake()
    const ro = new ResizeObserver(() => g.wake())
    ro.observe(el)
    return () => {
      ro.disconnect()
      g.stop()
      ground.current = null
    }
  }, [walk, features, places, style, routes, index])

  // Focus comes in when it opens and goes back when it closes. Tab stays inside.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    box.current?.focus()
    return () => previous?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const act = {
        ArrowLeft: () => { if (!e.repeat) put('left') },
        ArrowRight: () => { if (!e.repeat) put('right') },
        ArrowUp: () => put(walk.nextFoot),
        ArrowDown: back,
        Escape: onDone,
      }[e.key]
      if (act) {
        e.preventDefault()
        e.stopPropagation()
        act()
        return
      }
      if (e.key !== 'Tab') return
      const items = [...(box.current?.querySelectorAll<HTMLElement>('button') ?? [])]
      const at = items.indexOf(document.activeElement as HTMLElement)
      e.preventDefault()
      items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [walk, put, back, onDone])

  // A foot lands when the finger does, not when it lifts, so two fingers can overlap as feet do.
  const footButton = (f: Foot) => (
    <button type="button" className={`glass foot ${f}${now.last === f ? ' down' : ''}`} aria-label={f === 'left' ? 'Left foot' : 'Right foot'}
      onPointerDown={(e) => { if (e.button === 0) put(f) }} onClick={(e) => { if (e.detail === 0) put(f) }}
      {...tip(f === 'left' ? 'Left foot. Twice in a row turns left at the next corner.' : 'Right foot. Twice in a row turns right at the next corner.', f === 'left' ? '←' : '→')}>
      <svg viewBox="0 0 24 34" width="24" height="34" aria-hidden="true"><ellipse cx="12" cy="12" rx="7" ry="11" /><ellipse cx="12" cy="29" rx="5" ry="5" /></svg>
      <span>{f === 'left' ? 'Left' : 'Right'} <kbd>{f === 'left' ? '←' : '→'}</kbd></span>
    </button>
  )

  return (
    <div ref={box} className="footview" role="dialog" aria-modal="true" aria-label="Run it with two fingers" tabIndex={-1}>
      <canvas ref={canvas} aria-hidden="true" onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => { if (e.button === 0) put(e.clientX < window.innerWidth / 2 ? 'left' : 'right') }} />
      <div className="glass foot-news" role="status" aria-live="polite">{now.text}</div>
      <div className="foot-done"><Btn variant="primary" tip="Put what you ran on the route, and go back to the print. Undo takes it off again." shortcut="Esc" onClick={onDone}>Done</Btn></div>
      <div className="foot-hud">
        {footButton('left')}
        <div className="glass foot-mid">
          <strong>{formatDistance(now.metres / 1000, style.distance.units)}</strong>
          <span>{now.steps} step{now.steps === 1 ? '' : 's'}</span>
          <div className="foot-acts">
            <Btn tip="Take the last step or turn back." shortcut="↓" onClick={back} disabledReason={now.steps ? undefined : 'You are at the start.'}>Step back</Btn>
            <Btn tip="Turn round and run the other way." onClick={turn}>Turn round</Btn>
          </div>
        </div>
        {footButton('right')}
      </div>
    </div>
  )
}
