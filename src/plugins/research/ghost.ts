import { cm, embedDepth, filePath, staticPreview, path, type App } from '../../api'
import { glyphs, lineOf, type Hint } from './hints'
import type { Library } from './library'
import { shorten } from './words'

type View = InstanceType<typeof cm.view.EditorView>
type State = View['state']
const { StateField, StateEffect, Prec } = cm.state
const { EditorView, Decoration, WidgetType, ViewPlugin, keymap } = cm.view

/**
 * Hints live under the paragraph they are about, as grey lines drawn by the editor.
 * They are never part of the note: only «в ремарку» writes, and only a `%% … %%` line.
 */
export interface Shown { from: number; to: number; hints: Hint[]; open: boolean; selected: number; expanded: boolean }
export const setShown = StateEffect.define<Shown | null>()
const patch = StateEffect.define<Partial<Shown>>()

const STOP = /^(?:#{1,6}\s|`{3,}|~{3,}(?!~)|---\s*$|\|[-: |]+\|?\s*$)/

/** The paragraph at a position: lines up to a blank line or a heading. Frontmatter and code are not prose. */
export function paragraphAt(state: State, pos: number) {
  const doc = state.doc
  const line = doc.lineAt(pos)
  if (!line.text.trim() || STOP.test(line.text.trim())) return null
  if (doc.line(1).text.trim() === '---') {
    for (let n = 2; n <= Math.min(doc.lines, 300); n++) {
      if (/^(---|\.\.\.)\s*$/.test(doc.line(n).text)) { if (line.number <= n) return null; break }
    }
  }
  let first = line, last = line
  while (first.number > 1) {
    const prev = doc.line(first.number - 1)
    if (!prev.text.trim() || STOP.test(prev.text.trim()) || line.from - prev.from > 4000) break
    first = prev
  }
  while (last.number < doc.lines) {
    const next = doc.line(last.number + 1)
    if (!next.text.trim() || STOP.test(next.text.trim()) || next.to - line.to > 4000) break
    last = next
  }
  const text = doc.sliceString(first.from, last.to)
  return { from: first.from, to: last.to, text }
}

/** What is asked about: the paragraph without remarks, around the cursor when it is long. */
export function ask(text: string, at: number) {
  const clean = text.replace(/%%[\s\S]*?%%/g, ' ').replace(/\s+/g, ' ').trim()
  if (clean.length <= 700) return clean
  const start = Math.max(0, Math.min(at, clean.length) - 450)
  return clean.slice(start, start + 700)
}

const titleOf = (file: string) => path.stripExt(path.basename(file))
const safe = (s: string) => s.replace(/[\[\]|#^]/g, ' ').replace(/\s+/g, ' ').trim()

export function ghost(app: App, library: Library) {
  const field = StateField.define<Shown | null>({
    create: () => null,
    update(value, tr) {
      for (const e of tr.effects) {
        if (e.is(setShown)) value = e.value
        else if (e.is(patch) && value) value = { ...value, ...e.value }
      }
      if (value && tr.docChanged) value = { ...value, from: tr.changes.mapPos(value.from, -1), to: tr.changes.mapPos(value.to, 1) }
      return value
    },
    provide: f => EditorView.decorations.from(f, value => {
      if (!value?.hints.length) return Decoration.none
      const widget = value.open ? new Lines(value) : new Badge(value)
      return Decoration.set([Decoration.widget({ widget, block: value.open, side: 1 }).range(value.to)])
    }),
  })

  const current = (view: View) => view.state.field(field, false) ?? null
  const set = (view: View, value: Partial<Shown>) => view.dispatch({ effects: patch.of(value) })

  function open(hint: Hint) {
    if (!app.vault.get(hint.claim.file)) return app.notice('Источник больше не найден')
    app.workspace.openFile(hint.claim.file, { line: hint.claim.line, newTab: true })
  }

  /** The hint as the author's remark under the paragraph, with a link to the exact place. */
  function remark(view: View, hint: Hint) {
    const shown = current(view)
    if (!shown || view.state.readOnly) return
    const script = view.state.facet(filePath)
    const { claim } = hint
    const name = app.metadata.linkText(claim.file, script)
    const target = claim.id ? name + '#^' + claim.id : claim.section ? name + '#' + safe(claim.section) : name
    const text = '\n%% ' + glyphs[hint.tone] + ' ' + shorten(claim.text, 240) + ' — [[' + target + ']] %%'
    view.dispatch({ changes: { from: shown.to, insert: text }, effects: patch.of({ hints: shown.hints.filter(h => h !== hint) }) })
  }

  function dismiss(view: View, hint: Hint) {
    const shown = current(view)
    if (!shown) return
    library.dismiss(hint.key)
    const hints = shown.hints.filter(h => h !== hint)
    set(view, { hints, selected: Math.min(shown.selected, Math.max(0, hints.length - 1)) })
  }

  class Lines extends WidgetType {
    constructor(readonly shown: Shown) { super() }
    eq(other: Lines) { return other.shown === this.shown }
    ignoreEvent() { return true }
    toDOM(view: View) {
      const box = document.createElement('div')
      box.className = 'rs-ghost'
      box.contentEditable = 'false'
      this.shown.hints.forEach((hint, i) => {
        const row = box.appendChild(document.createElement('div'))
        const selected = i === this.shown.selected
        row.className = 'rs-hint rs-' + hint.tone + (selected ? ' rs-selected' : '')
        const head = row.appendChild(document.createElement('div'))
        head.className = 'rs-head'
        const glyph = head.appendChild(document.createElement('span'))
        glyph.className = 'rs-glyph'
        glyph.textContent = glyphs[hint.tone]
        if (hint.label) {
          const label = head.appendChild(document.createElement('span'))
          label.className = 'rs-label'
          label.textContent = hint.label
        }
        const text = head.appendChild(document.createElement('span'))
        text.className = 'rs-text'
        text.textContent = lineOf(hint)
        text.title = 'Подробнее (Alt+↓ выбирает, ещё раз — раскрывает)'
        text.onmousedown = e => { e.preventDefault(); set(view, { selected: i, expanded: !(selected && this.shown.expanded) }) }
        const source = head.appendChild(document.createElement('button'))
        source.className = 'rs-source'
        source.textContent = titleOf(hint.claim.file) + (hint.claim.section ? ' › ' + shorten(hint.claim.section, 40) : '')
        source.title = 'Открыть источник, строка ' + (hint.claim.line + 1) + ' (Alt+Enter)'
        source.onmousedown = e => { e.preventDefault(); open(hint) }
        const tools = head.appendChild(document.createElement('span'))
        tools.className = 'rs-tools'
        const add = tools.appendChild(document.createElement('button'))
        add.textContent = '+'
        add.title = 'Записать ремаркой под абзацем (Alt+Shift+Enter)'
        add.onmousedown = e => { e.preventDefault(); remark(view, hint) }
        const hide = tools.appendChild(document.createElement('button'))
        hide.textContent = '✕'
        hide.title = 'Больше не показывать в этом хранилище'
        hide.onmousedown = e => { e.preventDefault(); dismiss(view, hint) }
        if (selected && this.shown.expanded) {
          const more = row.appendChild(document.createElement('div'))
          more.className = 'rs-more'
          const whole = hint.claim.whole
          const at = whole.indexOf(hint.claim.text)
          if (at >= 0 && whole.length > hint.claim.text.length) {
            more.append(whole.slice(0, at))
            more.appendChild(document.createElement('mark')).textContent = hint.claim.text
            more.append(whole.slice(at + hint.claim.text.length))
          } else more.textContent = whole
          if (hint.claim.was) {
            const was = more.appendChild(document.createElement('div'))
            was.className = 'rs-was'
            was.textContent = 'Было: '
            was.appendChild(document.createElement('s')).textContent = hint.claim.was
          }
        }
      })
      return box
    }
  }

  class Badge extends WidgetType {
    constructor(readonly shown: Shown) { super() }
    eq(other: Badge) { return other.shown === this.shown }
    ignoreEvent() { return true }
    toDOM(view: View) {
      const badge = document.createElement('span')
      badge.className = 'rs-badge'
      const counts = new Map<string, number>()
      for (const h of this.shown.hints) counts.set(h.tone, (counts.get(h.tone) ?? 0) + 1)
      for (const tone of ['red', 'yellow', 'blue', 'green'] as const) {
        const n = counts.get(tone)
        if (!n) continue
        const part = badge.appendChild(document.createElement('span'))
        part.className = 'rs-' + tone
        part.textContent = glyphs[tone] + n
      }
      badge.title = 'Подсказки к абзацу (Alt+/)'
      badge.onmousedown = e => { e.preventDefault(); set(view, { open: true }) }
      return badge
    }
  }

  const runner = ViewPlugin.fromClass(class {
    timer?: ReturnType<typeof setTimeout>
    again?: ReturnType<typeof setTimeout>
    controller?: AbortController
    /** The author asked for the hints: whichever run answers first opens them. */
    wanted = false
    asked = ''
    constructor(readonly view: View) {}
    update(u: { docChanged: boolean; selectionSet: boolean; focusChanged: boolean }) {
      if (!u.docChanged && !u.selectionSet && !u.focusChanged) return
      const shown = current(this.view)
      const head = this.view.state.selection.main.head
      if (shown && (head < shown.from || head > shown.to)) setTimeout(() => current(this.view) === shown && this.view.dispatch({ effects: setShown.of(null) }))
      clearTimeout(this.timer)
      this.timer = setTimeout(() => void this.run(), 900)
    }
    async run(force = false) {
      const { view } = this
      const { state } = view
      if (!view.hasFocus && !force) return
      if (state.facet(embedDepth) || state.facet(staticPreview)) return
      const script = state.facet(filePath)
      if (!script.endsWith('.md')) return
      const head = state.selection.main.head
      const para = paragraphAt(state, head)
      if (!para) return
      const asked = ask(para.text, head - para.from)
      const key = script + '\n' + asked
      const shown = current(view)
      if (key === this.asked && !force) {
        if (shown && (shown.from !== para.from || shown.to !== para.to)) set(view, { from: para.from, to: para.to })
        return
      }
      this.controller?.abort()
      const controller = this.controller = new AbortController()
      let hints: Hint[], pending: boolean
      try {
        ({ hints, pending } = await library.hints(asked, script, state.doc, controller.signal))
      } catch {
        return
      }
      if (controller.signal.aborted || view.state.doc !== state.doc) return
      this.asked = key
      const asking = /\?\s*(?:%%[\s\S]*%%)?\s*$/.test(para.text.trim())
      const before = current(view)
      const open = force || this.wanted || (before?.open && before.from === para.from) || asking
      this.wanted = false
      const same = before && before.from === para.from && before.hints.length === hints.length && before.hints.every((h, i) => h.key === hints[i].key)
      if (!same) view.dispatch({ effects: setShown.of(hints.length ? { from: para.from, to: para.to, hints, open, selected: 0, expanded: false } : null) })
      // The meaning model is still reading the vault: ask once more in a while, for the same paragraph.
      clearTimeout(this.again)
      if (pending) this.again = setTimeout(() => { if (this.asked === key) { this.asked = ''; void this.run(open) } }, 2500)
    }
    destroy() { clearTimeout(this.timer); clearTimeout(this.again); this.controller?.abort() }
  })

  const move = (step: number) => (view: View) => {
    const shown = current(view)
    if (!shown?.open || !shown.hints.length) return false
    // The first Alt+Down opens the selected hint; after that the arrows walk the open list. Up past the first closes it.
    if (step > 0 && !shown.expanded) return set(view, { expanded: true }), true
    const selected = shown.selected + step
    if (selected < 0) return set(view, { expanded: false }), true
    if (selected < shown.hints.length) set(view, { selected, expanded: true })
    return true
  }
  const keys = Prec.highest(keymap.of([
    { key: 'Alt-ArrowDown', run: move(1) },
    { key: 'Alt-ArrowUp', run: move(-1) },
    { key: 'Alt-Enter', run: view => { const s = current(view); if (!s?.open) return false; open(s.hints[s.selected]); return true } },
    { key: 'Alt-Shift-Enter', run: view => { const s = current(view); if (!s?.open) return false; remark(view, s.hints[s.selected]); return true } },
    { key: 'Escape', run: view => { const s = current(view); if (!s?.open) return false; set(view, { open: false, expanded: false }); return true } },
  ]))

  /** For commands: the same actions on the editor the author is in. */
  const actions = {
    toggle(view: View) {
      const shown = current(view)
      if (shown) return set(view, { open: !shown.open, expanded: false })
      const plugin = view.plugin(runner)
      if (!plugin) return
      plugin.wanted = true
      void plugin.run(true)
    },
    next: (view: View) => move(1)(view),
    previous: (view: View) => move(-1)(view),
    open(view: View) { const s = current(view); if (s?.hints.length) open(s.hints[s.selected]) },
    remark(view: View) { const s = current(view); if (s?.hints.length) remark(view, s.hints[s.selected]) },
    dismiss(view: View) { const s = current(view); if (s?.hints.length) dismiss(view, s.hints[s.selected]) },
  }
  return { extension: [field, runner, keys], actions }
}
