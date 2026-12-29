// Whether a key press belongs to the control in focus, or is free to be a shortcut.

/** Inputs a key types into. The others (a tick box, a slider, a colour) keep the focus after a click but take no letters. */
const NOT_TYPED = new Set(['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'reset', 'file', 'image'])

/** True in a text field, a number box or a list, where letters and ⌘Z belong to the field itself. */
export function isTyping(el: { tagName: string; type?: string; isContentEditable?: boolean } | null): boolean {
  if (!el) return false
  if (el.isContentEditable) return true
  if (el.tagName === 'INPUT') return !NOT_TYPED.has((el.type ?? 'text').toLowerCase())
  return el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
}
