import { cm, embedDepth, filePath, path, staticPreview, type App } from '../../api'
import { glyphs, lineOf, years, type Hint } from './hints'
import type { Library } from './library'
import { plain, sentences } from './words'

type View = InstanceType<typeof cm.view.EditorView>
const { StateField, StateEffect, Prec } = cm.state
const { EditorView, Decoration, WidgetType, ViewPlugin, keymap } = cm.view

/**
 * «Продолжи»: the local model offers the next paragraph as grey text under the cursor.
 * Typed `…` (or `...`) alone on a line and a pause ask for it; so does Alt+. anywhere.
 * Nothing is written until Tab; Esc throws it away. The model is told to use only the numbered
 * claims found for the paragraph and to cite them; a year or a name that none of them has is marked.
 */
export interface Draft {
  /** Where the text goes: the trigger line, or the end of the paragraph. */
  from: number
  to: number
  text: string
  sources: Hint[]
  done: boolean
  error?: string
  started: number
  /** The script before the place, for checking years and names. */
  context: string
}
const setDraft = StateEffect.define<Draft | null>()
const TRIGGER = /^\s*(?:…|\.\.\.)\s*$/

const SYSTEM = [
  'Ты помогаешь автору YouTube-роликов о теориях Five Nights at Freddy\'s писать сценарий на русском языке.',
  'Продолжи текст одним следующим абзацем (2–5 предложений) в том же голосе, ритме и обращении к зрителю, что и написанный текст.',
  'Используй только факты из пронумерованного списка опор и из уже написанного текста. Не придумывай даты, имена, цитаты, номера страниц и источники.',
  'После предложения, которое опирается на опору, ставь её номер в квадратных скобках, например [2].',
  'Гипотезу подавай как гипотезу, оговорки не превращай в факты. Если опор мало, напиши короткий переход или вопрос к зрителю без новых фактов.',
  'Ответь только текстом абзаца, без заголовков, кавычек и пояснений.',
].join(' ')

const kind = (h: Hint) => h.tone === 'red' ? 'условие или отменённое' : h.tone === 'yellow' ? 'оговорка' : h.tone === 'blue' ? 'из прошлого ролика' : 'наблюдение'
const titleOf = (file: string) => path.stripExt(path.basename(file))
const safe = (s: string) => s.replace(/[\[\]|#^]/g, ' ').replace(/\s+/g, ' ').trim()

/** Words a reader can check: years and names in the middle of a sentence. Those the sources do not have are marked. */
export function unsupported(text: string, known: string) {
  const base = known.toLowerCase().replace(/ё/g, 'е')
  const flagged: string[] = []
  for (const sentence of sentences(text.replace(/\s*\[\d+\]/g, ''))) {
    const names = [...sentence.matchAll(/(?<=[\s«"(])([A-ZА-ЯЁ][\p{L}-]{2,})/gu)].map(m => m[1])
    const missing = [...years(sentence), ...names].filter(w => !base.includes(w.toLowerCase().replace(/ё/g, 'е').slice(0, Math.max(4, w.length - 2))))
    if (missing.length) flagged.push(sentence)
  }
  return flagged
}

export function continuation(app: App, library: Library) {
  const field = StateField.define<Draft | null>({
    create: () => null,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setDraft)) value = e.value
      if (value && tr.docChanged) {
        // An edit inside the place the draft is for makes it stale; elsewhere the draft just moves.
        let touched = false
        tr.changes.iterChangedRanges((a, b) => { if (b >= value!.from && a <= value!.to) touched = true })
        value = touched ? null : { ...value, from: tr.changes.mapPos(value.from), to: tr.changes.mapPos(value.to) }
      }
      return value
    },
    provide: f => EditorView.decorations.from(f, value => value
      ? Decoration.set([Decoration.widget({ widget: new Ghost(value), block: true, side: 1 }).range(value.to)])
      : Decoration.none),
  })

  class Ghost extends WidgetType {
    constructor(readonly draft: Draft) { super() }
    eq(other: Ghost) { return other.draft === this.draft }
    ignoreEvent() { return true }
    toDOM() {
      const box = document.createElement('div')
      box.className = 'rs-draft'
      const head = box.appendChild(document.createElement('div'))
      head.className = 'rs-draft-head'
      const seconds = Math.round((Date.now() - this.draft.started) / 1000)
      head.textContent = this.draft.error ? '💡 ' + this.draft.error
        : this.draft.done ? '💡 Продолжение · Tab — вставить, Esc — убрать'
        : '💡 Локальная модель пишет… ' + (seconds ? seconds + ' с · ' : '') + 'Esc — отменить'
      const body = box.appendChild(document.createElement('div'))
      body.className = 'rs-draft-body'
      const known = this.draft.sources.map(h => h.claim.whole).join(' ')
      const flagged = new Set(this.draft.done ? unsupported(this.draft.text, known + ' ' + this.draft.context) : [])
      for (const part of this.draft.text.split(/(\[\d+\])/)) {
        const cite = part.match(/^\[(\d+)\]$/)
        if (cite) {
          const hint = this.draft.sources[Number(cite[1]) - 1]
          const sup = body.appendChild(document.createElement('sup'))
          sup.className = 'rs-cite'
          sup.textContent = cite[1]
          if (hint) sup.title = glyphs[hint.tone] + ' ' + lineOf(hint) + ' — ' + titleOf(hint.claim.file)
          continue
        }
        let rest = part
        for (const sentence of flagged) {
          const at = rest.indexOf(sentence)
          if (at < 0) continue
          body.append(rest.slice(0, at))
          const mark = body.appendChild(document.createElement('span'))
          mark.className = 'rs-unsupported'
          mark.title = 'Год или имя, которых нет в опорах: проверьте перед тем, как оставить'
          mark.textContent = sentence
          rest = rest.slice(at + sentence.length)
        }
        body.append(rest)
      }
      return box
    }
  }

  const runner = ViewPlugin.fromClass(class {
    timer?: ReturnType<typeof setTimeout>
    controller?: AbortController
    constructor(readonly view: View) {}
    update(u: { docChanged: boolean; selectionSet: boolean }) {
      if (!u.docChanged) return
      clearTimeout(this.timer)
      const { state } = this.view
      const line = state.doc.lineAt(state.selection.main.head)
      if (TRIGGER.test(line.text) && !state.field(field, false)) this.timer = setTimeout(() => void this.start(), 1200)
    }
    /** From the trigger line, or after the paragraph at the cursor when asked by the command. */
    async start(at?: number) {
      const { view } = this
      const { state } = view
      if (state.facet(embedDepth) || state.facet(staticPreview) || state.readOnly) return
      const script = state.facet(filePath)
      const line = state.doc.lineAt(at ?? state.selection.main.head)
      const trigger = TRIGGER.test(line.text)
      if (!trigger && at === undefined) return
      let end = line
      if (!trigger) while (end.number < state.doc.lines && state.doc.line(end.number + 1).text.trim()) end = state.doc.line(end.number + 1)
      const before = state.sliceDoc(Math.max(0, (trigger ? line.from : end.to) - 6000), trigger ? line.from : end.to)
        .replace(/^---[\s\S]*?\n---\n/, '').replace(/%%[\s\S]*?%%/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(-2400)
      const last = before.split(/\n\s*\n/).filter(p => p.trim() && !/^#/.test(p.trim())).at(-1) ?? before.slice(-600)
      this.controller?.abort()
      const controller = this.controller = new AbortController()
      const draft: Draft = { from: trigger ? line.from : end.to, to: trigger ? line.to : end.to, text: '', sources: [], done: false, started: Date.now(), context: before }
      const show = (patch: Partial<Draft>) => {
        if (controller.signal.aborted) return
        Object.assign(draft, patch)
        view.dispatch({ effects: setDraft.of({ ...draft }) })
      }
      show({})
      const tick = setInterval(() => !draft.done && show({}), 1000)
      try {
        const { hints } = await library.hints(plain(last).slice(0, 700), script, state.doc, controller.signal)
        const sources = hints.slice(0, 8)
        const list = sources.map((h, i) => '[' + (i + 1) + '] (' + kind(h) + ', ' + titleOf(h.claim.file) + ') ' + plain(h.claim.text)).join('\n')
        show({ sources })
        const stream = await app.vault.complete({
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: 'Опоры:\n' + (list || '(нет)') + '\n\nНаписанный текст сценария:\n' + before + '\n\nСледующий абзац:' },
          ],
          max_tokens: 320, temperature: 0.7,
        }, controller.signal)
        if (!stream) return show({ done: true, error: 'Локальная модель не установлена: на сервере выполните npm run llm:install' })
        const reader = stream.getReader()
        const decoder = new TextDecoder()
        let text = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          text += decoder.decode(value as Uint8Array, { stream: true })
          const failure = text.indexOf('\u0000')
          if (failure >= 0) return show({ done: true, error: 'Модель не ответила: ' + text.slice(failure + 1).trim() })
          show({ text: text.replace(/^\s+/, '') })
        }
        show({ text: text.trim().replace(/^["«]|["»]$/g, ''), done: true })
      } catch (error) {
        if (!controller.signal.aborted) show({ done: true, error: 'Не получилось: ' + (error instanceof Error ? error.message : String(error)) })
      } finally {
        clearInterval(tick)
      }
    }
    stop() {
      this.controller?.abort()
      clearTimeout(this.timer)
    }
    destroy() { this.stop() }
  })

  function accept(view: View) {
    const draft = view.state.field(field, false)
    if (!draft?.done || draft.error || !draft.text) return false
    const text = draft.text.replace(/\s*\[\d+\]/g, '').trim()
    const script = view.state.facet(filePath)
    const used = [...new Set([...draft.text.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1]) - 1))].map(i => draft.sources[i]).filter(Boolean)
    const links = used.map(h => {
      const name = app.metadata.linkText(h.claim.file, script)
      return '[[' + (h.claim.id ? name + '#^' + h.claim.id : h.claim.section ? name + '#' + safe(h.claim.section) : name) + ']]'
    })
    const remark = links.length ? '\n%% 💡 опоры: ' + [...new Set(links)].join(' · ') + ' %%' : ''
    const trigger = TRIGGER.test(view.state.sliceDoc(draft.from, draft.to))
    const insert = trigger ? text + remark : '\n\n' + text + remark
    view.dispatch({
      changes: { from: draft.from, to: trigger ? draft.to : draft.from, insert },
      selection: { anchor: draft.from + (trigger ? 0 : 2) + text.length },
      effects: setDraft.of(null),
    })
    return true
  }
  function dismiss(view: View) {
    if (!view.state.field(field, false)) return false
    view.plugin(runner)?.stop()
    view.dispatch({ effects: setDraft.of(null) })
    return true
  }
  const keys = Prec.highest(keymap.of([
    { key: 'Tab', run: accept },
    { key: 'Escape', run: dismiss },
  ]))
  const actions = {
    start(view: View) { void view.plugin(runner)?.start(view.state.selection.main.head) },
    accept,
    dismiss,
  }
  return { extension: [field, runner, keys], actions }
}
