import { cm, embedDepth, filePath, path, staticPreview, whenQuiet } from '../../api'
import type { Verdict } from './hints'
import type { Library } from './library'
import { shorten } from './words'

type View = InstanceType<typeof cm.view.EditorView>
const { RangeSetBuilder } = cm.state
const { Decoration, ViewPlugin } = cm.view

const SKIP = /^(?:#{1,6}\s|`{3,}|~{3,}|---\s*$|\|)/
const titleOf = (file: string) => path.stripExt(path.basename(file))

/** Which lines are prose: not frontmatter, not code, not headings or tables. Worked out once per version of the text. */
const proseCache = new WeakMap<object, Uint8Array>()
export function proseLines(doc: View['state']['doc']) {
  let flags = proseCache.get(doc)
  if (flags) return flags
  flags = new Uint8Array(doc.lines + 1)
  let yaml = doc.line(1).text.trim() === '---'
  let fence = ''
  for (let n = 1; n <= doc.lines; n++) {
    const text = doc.line(n).text.trim()
    if (yaml) { if (n > 1 && /^(---|\.\.\.)$/.test(text)) yaml = false; continue }
    if (fence) { if (text.startsWith(fence)) fence = ''; continue }
    const open = text.match(/^(`{3,}|~{3,})(?!~)/)
    if (open) { fence = open[1]; continue }
    flags[n] = text && !SKIP.test(text) ? 1 : 0
  }
  proseCache.set(doc, flags)
  return flags
}

/** Sentences of a line with their offsets; remarks and struck text are the author's own and are skipped. */
export function sentencesOf(text: string) {
  const out: { from: number; to: number; text: string }[] = []
  const masked = text.replace(/%%.*?%%|~~[^~]*~~/g, m => ' '.repeat(m.length))
  const re = /[^.!?…]+[.!?…]*/g
  for (const m of masked.matchAll(re)) {
    const raw = m[0]
    const lead = raw.length - raw.trimStart().length
    const body = raw.trim()
    if (body.length < 25) continue
    out.push({ from: m.index! + lead, to: m.index! + lead + body.length, text: body })
  }
  return out
}

function describe(v: Verdict) {
  const what = v.label === 'Ролик' ? 'Уже звучало в ролике' : v.tone === 'red' ? (v.label ?? 'Отменено') : 'Есть оговорка'
  return what + ' «' + titleOf(v.claim.file) + '»: ' + shorten(v.claim.text, 220)
}

const mark = (v: Verdict) => Decoration.mark({ class: 'rs-lore rs-lore-' + v.tone, attributes: { title: describe(v) } })

/** Underlines in the visible part of the note: the lore is checked like spelling. */
export function lore(library: Library) {
  const plugin = ViewPlugin.fromClass(class {
    decorations = Decoration.none
    quiet = whenQuiet(() => void this.draw(), 400)
    round = 0
    constructor(readonly view: View) {
      this.schedule()
    }
    update(u: { docChanged: boolean; viewportChanged: boolean; changes: any }) {
      if (u.docChanged) this.decorations = this.decorations.map(u.changes)
      if (u.docChanged || u.viewportChanged) this.schedule()
    }
    schedule() {
      this.quiet()
    }
    /** The visible sentences go to the worker; a newer round or an edit makes an older answer stale. */
    async draw() {
      const round = ++this.round
      const { view } = this
      const { state } = view
      if (state.facet(embedDepth) || state.facet(staticPreview)) return
      const script = state.facet(filePath)
      if (!script.endsWith('.md')) return
      if (!library.indexed) {
        void library.ready().then(() => this.schedule())
        return
      }
      const prose = proseLines(state.doc)
      const found: { from: number; to: number; text: string }[] = []
      for (const { from, to } of view.visibleRanges) {
        for (let pos = from; pos <= to;) {
          const line = state.doc.lineAt(pos)
          pos = line.to + 1
          if (!prose[line.number]) continue
          for (const s of sentencesOf(line.text)) found.push({ from: line.from + s.from, to: line.from + s.to, text: s.text })
        }
      }
      let verdicts: (Verdict | null)[]
      try {
        verdicts = await library.verdicts(found.map(s => s.text), script)
      } catch {
        return
      }
      if (round !== this.round) return
      if (view.state.doc !== state.doc) return this.schedule()
      const builder = new RangeSetBuilder<any>()
      found.forEach((s, i) => { const v = verdicts[i]; if (v) builder.add(s.from, s.to, mark(v)) })
      this.decorations = builder.finish()
      view.dispatch({})
    }
    destroy() { this.quiet.cancel(); this.round++ }
  }, { decorations: v => v.decorations })

  /** F8: the next underlined sentence after the cursor, asked of the worker a slice of the note at a time. */
  async function next(view: View, step: 1 | -1) {
    const { state } = view
    const script = state.facet(filePath)
    await library.ready()
    const start = state.doc.lineAt(state.selection.main.head)
    const head = state.selection.main.head
    const prose = proseLines(state.doc)
    for (let n = start.number; n >= 1 && n <= state.doc.lines;) {
      const slice: { from: number; to: number; text: string }[] = []
      for (let k = 0; k < 150 && n >= 1 && n <= state.doc.lines; k++, n += step) {
        if (!prose[n]) continue
        const line = state.doc.line(n)
        for (const s of sentencesOf(line.text)) slice.push({ from: line.from + s.from, to: line.from + s.to, text: s.text })
      }
      if (step < 0) slice.reverse()
      const verdicts = await library.verdicts(slice.map(s => s.text), script)
      if (view.state.doc !== state.doc) return
      const pick = slice.find((s, i) => verdicts[i] && (step > 0 ? s.from > head : s.to < head))
      if (pick) {
        view.dispatch({ selection: { anchor: pick.from, head: pick.to }, scrollIntoView: true })
        view.focus()
        return true
      }
    }
    return false
  }
  return { extension: plugin, next }
}
