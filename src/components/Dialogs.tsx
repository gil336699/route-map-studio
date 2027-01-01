// The quick start, the help dialog and the confirm dialog.
import { Modal } from './Modal'

export function QuickStart({ onExample, onClose }: { onExample: () => void; onClose: () => void }) {
  return (
    <Modal title="Route Map Studio" onClose={onClose}>
      <p className="lead">Turn a running route into a print-ready map for a shirt, layered for Illustrator.</p>
      <ol className="steps">
        <li><b>Find the place.</b> Search in the Place tab. The map downloads from OpenStreetMap.</li>
        <li><b>Draw the route.</b> Press D and click along it, or import a GPX from Strava. Tick the cafés and landmarks along the way.</li>
        <li><b>Pick a look and export.</b> Hold it to 1–3 inks if it will be screen printed, then export the SVG.</li>
      </ol>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>Start from scratch</button>
        <button type="button" className="btn primary" data-autofocus onClick={onExample}>Show me an example</button>
      </div>
    </Modal>
  )
}

const SHORTCUTS: [string, string][] = [
  ['D', 'Draw: click to add route points, drag a point or the line to edit'],
  ['P', 'Pin: click to drop a pin'],
  ['M', 'Move: drag the map'],
  ['[  ]', 'Draw: pick the previous or next point'],
  ['Delete', 'Draw: remove the picked point'],
  ['Esc', 'Let a picked point go, back to Move, or close a dialog'],
  ['F', 'Fit the map to the routes'],
  ['⌘Z', 'Undo the last change to a route or pin'],
  ['⇧⌘Z', 'Redo'],
  ['⌘S', 'Save the project'],
  ['⌘O', 'Open a project'],
  ['⌘E', 'Export SVG'],
  ['?', 'This help'],
]

export function HelpDialog({ onClose, onQuickStart }: { onClose: () => void; onQuickStart: () => void }) {
  return (
    <Modal title="Help" onClose={onClose} wide>
      <div className="help-grid">
        <section>
          <h3>Keyboard shortcuts</h3>
          <table className="keys"><tbody>
            {SHORTCUTS.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}
          </tbody></table>
          <p className="hint">Scroll or pinch on the print to zoom. With two fingers on a touch screen, pinch and drag.</p>
        </section>
        <section>
          <h3>Tips</h3>
          <ul className="notes">
            <li>Ask the club for a GPX of each route. In Strava on the web, open the run, then the ⋯ menu, then Export GPX.</li>
            <li>To change a drawn route, press D. Drag a point to move it, drag the line or a + to add a detour, and click a point, then Remove point, to take it out. Only the stretches beside the point are drawn again.</li>
            <li>If drawing along roads takes a long way round, the app’s map may be missing a path there. Undo, switch to Straight, and click again.</li>
            <li>To feel how long a route is, try Run it with two fingers in the Route tab: tap left, right, left, right (or ← and →) and you run along the streets, 12 m a step. The run becomes part of the route.</li>
            <li>To find a route by its shape, try Draw it with a shoelace, just below: the streets answer the lace on your table. The camera’s pictures stay on this device.</li>
            <li>Turn on a scale bar, a compass and the coordinates in the Text tab, then pick a corner of the map or the text band for them. The scale bar is always true to the map, and picks a new round length as you zoom.</li>
            <li>Many screen printers ask for lines of at least 1 pt, 2 pt for light ink on a dark shirt, and text of at least 8 pt. Some want more, so ask yours. The print check watches for both.</li>
            <li>Map data © OpenStreetMap contributors, under the Open Database License. A shirt should carry the credit and the address <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">openstreetmap.org/copyright</a>, on the print or its tag, and so should any packaging and the page that sells it.</li>
          </ul>
        </section>
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onQuickStart}>Show the quick start</button>
        <button type="button" className="btn primary" data-autofocus onClick={onClose}>Done</button>
      </div>
    </Modal>
  )
}

export interface ConfirmState {
  title: string
  body: string
  confirm: string
  danger?: boolean
  onConfirm: () => void
}

export function ConfirmDialog({ state, onClose }: { state: ConfirmState; onClose: () => void }) {
  return (
    <Modal title={state.title} onClose={onClose}>
      <p>{state.body}</p>
      <div className="modal-actions">
        <button type="button" className="btn" data-autofocus onClick={onClose}>Cancel</button>
        <button type="button" className={state.danger ? 'btn danger' : 'btn primary'} onClick={() => { onClose(); state.onConfirm() }}>{state.confirm}</button>
      </div>
    </Modal>
  )
}
