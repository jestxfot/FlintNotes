import { filePath, type App } from '../../api'
import { parse, type Mark } from './grammar'
import type { LlmRequest } from '../../../shared/protocol'

type View = NonNullable<App['workspace']['activeEditor']>

/**
 * «Предложить разметку»: the local model reads the claim-like lines of the open note and proposes the marks the
 * plugin understands: a class of evidence, a latin `^id`, and a whole-line strike where the note itself says a line is
 * outdated. The model returns only labels; the edits are made here, so the words of a line never change.
 * Nothing is applied until the author ticks it; all ticked edits are one undo step.
 */
export interface Proposal {
  line: number
  /** The line as it was read, to refuse an edit after the line has changed. */
  text: string
  mark?: Mark
  id?: string
  old?: boolean
}

const SYSTEM = [
  'Ты размечаешь исследовательские заметки автора теорий Five Nights at Freddy\'s. Классы доказательности:',
  'К — канон основной игровой линии (показано или сказано в играх);',
  'П — полуофициальное: Survival Logbook, The Freddy Files, Ultimate Guide и другие сопутствующие книги и материалы Скотта;',
  'М — межканон: романы, Fazbear Frights, Tales from the Pizzaplex, Into the Pit, фильм;',
  'Т — рабочая теория автора: выбранное чтение, вывод, предположение;',
  'Ц — Скотт намеренно скрыл ответ (размытое, вырезанное, XX вместо даты).',
  'Для каждой пронумерованной строки дай: class — одну букву К, П, М, Т или Ц, или null, если строка не утверждение или класс неясен;',
  'id — короткий адрес на латинице из 2–4 слов через дефис по смыслу строки (например elizabeth-before-charlie), или null для неважной строки;',
  'old — true только если сама заметка прямо говорит, что эта позиция устарела или от неё отказались, иначе false.',
  'Не угадывай: при сомнении ставь null. Ответь JSON-объектом {"items":[{"n":1,"class":"Т","id":"...","old":false}]}.',
].join(' ')

const PREFIX = /^(\s*(?:[-+*>]\s+|\d+[.)]\s+|\[[ xX]\]\s+)*)/
const OUTDATED = /устарел|отказал|больше не (?:счита|дума|верю)|уже не (?:счита|дума)|опроверг|неверн(?:о|ая версия)|ошибал/i

/** The lines worth marking: claims without a class or an address, not struck, not in a table. */
export function candidates(file: string, text: string) {
  const lines = text.split('\n')
  const seen = new Set<number>()
  const out: { line: number; text: string }[] = []
  for (const c of parse(file, text)) {
    if (seen.has(c.line) || c.mark || c.id || c.state === 'old' || c.kind === 'question') continue
    const raw = lines[c.line]
    if (!raw || raw.trim().length < 40 || /^\s*\|/.test(raw) || /~~/.test(raw) || /\s\^[\w-]+\s*$/.test(raw)) continue
    seen.add(c.line)
    out.push({ line: c.line, text: raw })
  }
  return out
}

/** Checks one answer of the model against the lines it was given. */
export function accepted(answer: unknown, batch: { line: number; text: string }[], ids: Set<string>, lines: string[]): Proposal[] {
  const items = (answer as { items?: unknown })?.items
  if (!Array.isArray(items)) return []
  const out: Proposal[] = []
  for (const item of items as Record<string, unknown>[]) {
    const source = batch[Number(item?.n) - 1]
    if (!source) continue
    const p: Proposal = { line: source.line, text: source.text }
    const mark = typeof item.class === 'string' ? item.class.trim().toUpperCase() : ''
    if (/^[КПМТЦ]$/.test(mark)) p.mark = mark as Mark
    const id = typeof item.id === 'string' ? item.id.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') : ''
    if (/^[a-z][a-z0-9-]{2,39}$/.test(id) && !ids.has(id)) { p.id = id; ids.add(id) }
    // The line itself must say so: a neighbour's «устарело» is about the neighbour.
    if (item.old === true && OUTDATED.test(source.text)) p.old = true
    if (p.mark || p.id || p.old) out.push(p)
  }
  return out
}

/** The new line: the marks added around the unchanged words. */
export function marked(raw: string, p: Pick<Proposal, 'mark' | 'id' | 'old'>) {
  const prefix = raw.match(PREFIX)?.[1] ?? ''
  let body = raw.slice(prefix.length).trimEnd()
  if (p.old) body = '~~' + body + '~~'
  if (p.mark) body = '[' + p.mark + '] ' + body
  if (p.id) body += ' ^' + p.id
  return prefix + body
}

export async function propose(app: App, text: string, file: string, signal: AbortSignal, found: (p: Proposal[], done: number, total: number) => void) {
  const lines = text.split('\n')
  const ids = new Set([...text.matchAll(/\s\^([\w-]+)\s*$/gm)].map(m => m[1].toLowerCase()))
  const all = candidates(file, text).slice(0, 80)
  found([], 0, all.length)
  for (let i = 0; i < all.length; i += 10) {
    const batch = all.slice(i, i + 10)
    const request: LlmRequest = {
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: batch.map((c, n) => (n + 1) + '. ' + c.text.trim().slice(0, 600)).join('\n') },
      ],
      max_tokens: 700, temperature: 0.1, json: true,
    }
    const stream = await app.vault.complete(request, signal)
    if (!stream) throw new Error('Локальная модель не установлена: на сервере выполните npm run llm:install')
    let answer = ''
    const reader = stream.getReader()
    const decoder = new TextDecoder()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      answer += decoder.decode(value as Uint8Array, { stream: true })
    }
    if (answer.includes('\u0000')) throw new Error(answer.slice(answer.indexOf('\u0000') + 1).trim())
    let parsed: unknown
    try { parsed = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)) } catch { parsed = null }
    found(accepted(parsed, batch, ids, lines), Math.min(i + 10, all.length), all.length)
  }
}

/** Applies the ticked proposals in one transaction; a line that changed meanwhile is left alone. */
export function apply(view: View, chosen: Proposal[]) {
  const { doc } = view.state
  const changes = []
  for (const p of chosen) {
    if (p.line + 1 > doc.lines) continue
    const line = doc.line(p.line + 1)
    if (line.text !== p.text) continue
    changes.push({ from: line.from, to: line.to, insert: marked(line.text, p) })
  }
  if (changes.length) view.dispatch({ changes, userEvent: 'input.markup' })
  return changes.length
}

/** The dialog: proposals arrive batch by batch; each part of a proposal is a checkbox of its own. */
export function markupDialog(app: App, view: View) {
  const file = view.state.facet(filePath)
  const text = view.state.doc.toString()
  const controller = new AbortController()
  const dialog = document.body.appendChild(document.createElement('dialog'))
  dialog.className = 'rs-markup'
  dialog.setAttribute('aria-label', 'Разметка заметки')
  dialog.innerHTML = '<header><div><small>Разметка заметки · локальная модель</small><h2></h2></div><button class="rs-x" aria-label="Закрыть">×</button></header>'
    + '<p class="rs-status">Модель читает строки…</p><div class="rs-list"></div>'
    + '<footer><button class="rs-apply" disabled>Применить выбранное</button><button class="rs-cancel">Отмена</button></footer>'
  dialog.querySelector('h2')!.textContent = file.replace(/\.md$/, '').split('/').pop()!
  const status = dialog.querySelector<HTMLElement>('.rs-status')!
  const list = dialog.querySelector<HTMLElement>('.rs-list')!
  const applyButton = dialog.querySelector<HTMLButtonElement>('.rs-apply')!
  const rows: { p: Proposal; boxes: Record<'mark' | 'id' | 'old', HTMLInputElement | undefined> }[] = []
  const close = () => dialog.close()
  dialog.addEventListener('close', () => { controller.abort(); dialog.remove() })
  dialog.querySelector('.rs-x')!.addEventListener('click', close)
  dialog.querySelector('.rs-cancel')!.addEventListener('click', close)
  const preview = (row: (typeof rows)[number], out: HTMLElement) => {
    const b = row.boxes
    out.textContent = marked(row.p.text, { mark: b.mark?.checked ? row.p.mark : undefined, id: b.id?.checked ? row.p.id : undefined, old: b.old?.checked && row.p.old }).trim()
  }
  applyButton.addEventListener('click', () => {
    const chosen = rows.map(({ p, boxes }) => ({
      ...p, mark: boxes.mark?.checked ? p.mark : undefined, id: boxes.id?.checked ? p.id : undefined, old: !!boxes.old?.checked && p.old,
    })).filter(p => p.mark || p.id || p.old)
    const count = apply(view, chosen)
    app.notice(count ? 'Размечено строк: ' + count + ' (Ctrl+Z отменит)' : 'Нечего применить')
    close()
  })
  dialog.showModal()
  propose(app, text, file, controller.signal, (found, done, total) => {
    for (const p of found) {
      const item = list.appendChild(document.createElement('section'))
      const row = { p, boxes: {} as (typeof rows)[number]['boxes'] }
      const out = document.createElement('div')
      out.className = 'rs-line'
      const tools = item.appendChild(document.createElement('div'))
      tools.className = 'rs-choices'
      const box = (key: 'mark' | 'id' | 'old', label: string, on: boolean) => {
        const l = tools.appendChild(document.createElement('label'))
        const input = l.appendChild(document.createElement('input'))
        input.type = 'checkbox'
        input.checked = on
        input.addEventListener('change', () => preview(row, out))
        l.append(' ' + label)
        row.boxes[key] = input
      }
      if (p.mark) box('mark', '[' + p.mark + ']', true)
      if (p.id) box('id', '^' + p.id, true)
      if (p.old) box('old', 'зачеркнуть: устарело', false)
      const go = tools.appendChild(document.createElement('button'))
      go.textContent = 'строка ' + (p.line + 1)
      go.addEventListener('click', () => {
        const at = view.state.doc.line(Math.min(p.line + 1, view.state.doc.lines))
        view.dispatch({ selection: { anchor: at.from }, scrollIntoView: true })
      })
      item.appendChild(out)
      preview(row, out)
      rows.push(row)
    }
    applyButton.disabled = !rows.length
    status.textContent = total === 0 ? 'Строк без разметки не нашлось: у утверждений уже есть класс или адрес.'
      : done < total ? 'Модель читает строки: ' + done + ' из ' + total + '…'
      : 'Готово: ' + rows.length + ' предложений на ' + total + ' строк. Снимите лишние галочки.'
  }).catch(error => {
    if (!controller.signal.aborted) status.textContent = 'Не получилось: ' + (error instanceof Error ? error.message : String(error))
  })
}
