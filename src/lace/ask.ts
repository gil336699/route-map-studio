// Asks the streets worker for the way along a line: one at a time, and the newest wins. Answers to a picture that was
// left behind are dropped, and the last answer stays until the next one comes.
import type { LonLat } from '../map/types'
import type { Answer, Ask } from './streets.worker'

/** The part of a Worker used here, so it is tested with a made-up one. */
export type WorkerLike = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>

export class StreetsAsker {
  private readonly worker: WorkerLike
  private id = 0
  private oldest = 0
  private busy = false
  private next: Ask | null = null

  constructor(worker: WorkerLike, nodes: Float64Array, links: Int32Array, onAnswer: (found: Answer['found']) => void, onStop: () => void) {
    this.worker = worker
    worker.postMessage({ type: 'streets', nodes, links } satisfies Ask)
    worker.onmessage = (e: MessageEvent<Answer>) => {
      this.busy = false
      if (this.next) this.send(this.next)
      if (e.data.id >= this.oldest) onAnswer(e.data.found)
    }
    worker.onerror = () => onStop()
  }

  ask(line: LonLat[], loop: boolean) {
    const ask: Ask = { type: 'line', id: ++this.id, line, loop }
    if (this.busy) this.next = ask
    else this.send(ask)
  }

  /** A new picture: whatever is still on its way belongs to the one before. */
  forget() {
    this.oldest = this.id + 1
    this.next = null
  }

  stop() {
    this.worker.terminate()
  }

  private send(ask: Ask) {
    this.next = null
    this.busy = true
    this.worker.postMessage(ask)
  }
}
