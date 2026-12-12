import type { App } from '../../api'
import type { Passage, Side } from './extract'

export const tabs = ['Факты', 'Упоминания', 'Аргументы', 'Хронология', 'Детали'] as const
export type Tab = typeof tabs[number]
export interface Card extends Passage { used?: boolean; argument?: Side; saved?: boolean }
export const same = (a: Passage, b: Passage) => a.file === b.file && a.text === b.text

/** Author decisions belong to a script, even when two scripts use the same source. */
export class Notebook {
  tab = $state<Tab>('Факты')
  query = $state('')
  pinned = $state('')
  cards = $state.raw<Record<string, Card[]>>({})
  constructor(private app: App) {
    this.cards = app.state.get('research-cards', {})
  }

  update(script: string, row: Card, patch: Partial<Card>) {
    const list = this.cards[script] ?? []
    const before = list.find(item => same(item, row))
    const card = { ...row, ...before, ...patch }
    const next = list.filter(item => !same(item, row))
    if (card.saved || card.argument || card.used !== undefined) next.push(card)
    this.cards = { ...this.cards, [script]: next }
    this.app.state.set('research-cards', this.cards)
  }

  rename(from: string, to: string) {
    const moved = (file: string) => file === from || file.startsWith(from + '/') ? to + file.slice(from.length) : file
    this.pinned = moved(this.pinned)
    this.cards = Object.fromEntries(Object.entries(this.cards).map(([script, list]) =>
      [moved(script), list.map(card => ({ ...card, file: moved(card.file) }))]))
    this.app.state.set('research-cards', this.cards)
  }

  togglePin() {
    const file = this.app.workspace.active?.path
    if (this.pinned) this.pinned = ''
    else if (file?.endsWith('.md')) this.pinned = file
    else return this.app.notice('Откройте заметку для исследования')
    this.app.panels.reveal('research')
  }

  saveSelection() {
    const { workspace } = this.app
    const state = workspace.activeEditor?.state
    const file = workspace.active?.path
    if (!state || !file?.endsWith('.md') || state.selection.main.empty) return this.app.notice('Выделите фрагмент заметки')
    const { from, to } = state.selection.main
    const text = state.sliceDoc(from, to).trim()
    if (!text) return
    this.update(this.pinned || file, { file, text, line: state.doc.lineAt(from).number - 1 }, { saved: true })
    this.show('Детали')
  }

  searchSelection() {
    const state = this.app.workspace.activeEditor?.state
    if (!state || state.selection.main.empty) return this.app.notice('Выделите имя или фразу в редакторе')
    const { from, to } = state.selection.main
    this.show('Упоминания', state.sliceDoc(from, Math.min(to, from + 100)).split('\n')[0].trim())
  }

  show(tab: Tab, query?: string) {
    this.tab = tab
    if (query !== undefined) this.query = query
    this.app.panels.reveal('research')
  }
}
