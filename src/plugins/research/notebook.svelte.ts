import type { Status } from './conclusions'
import type { App } from '../../api'
import type { Passage, Side } from './extract'

export const tabs = ['Обзор', 'Факты', 'Упоминания', 'Аргументы', 'Хронология', 'Детали', 'По смыслу', 'Ролики'] as const
export type Tab = typeof tabs[number]
export interface Card extends Passage { manualStatus?: Status; counterpart?: Passage; used?: boolean; argument?: Side; saved?: boolean; scene?: string }
export const same = (a: Passage, b: Passage) => a.file === b.file && a.text === b.text

/** Author decisions belong to a script, even when two scripts use the same source. */
export class Notebook {
  tab = $state<Tab>('Обзор')
  query = $state('')
  pinned = $state('')
  local = $state(false)
  detailReset = $state(0)
  cursor = $state.raw({ file: '', text: '' })
  folders = $state('Done')
  get semantic() { return this.tab === 'По смыслу' || this.tab === 'Ролики' }

  fromNote(tab: 'Факты' | 'Детали' | 'По смыслу' | 'Ролики') {
    const { active, activeEditor } = this.app.workspace
    if (!active?.path.endsWith('.md') || !activeEditor) return this.app.notice('Откройте заметку')
    const question = activeEditor.state.doc.toString().match(/^> +(.+)$/m)?.[1]?.trim()
    const local = tab === 'Факты' || tab === 'Детали'
    if (!local && !question) return this.app.notice('Напишите вопрос отдельной строкой со знаком > в начале')
    this.pinned = ''
    this.local = local
    if (tab === 'Детали') this.detailReset++
    this.show(tab, this.local ? '' : question!.slice(0, 700))
  }

  capture() {
    const { active, activeEditor } = this.app.workspace
    if (!activeEditor || !active?.path.endsWith('.md') || (this.pinned && this.pinned !== active.path)) return
    const { doc, selection } = activeEditor.state
    const { from, to } = selection.main
    const line = doc.lineAt(from)
    const start = from === to ? Math.max(line.from, from - 350) : from
    const end = Math.min(start + 700, from === to ? line.to : to)
    this.cursor = { file: active.path, text: doc.sliceString(start, end).trim() }
  }
  cards = $state.raw<Record<string, Card[]>>({})
  constructor(private app: App) {
    this.cards = app.state.get('research-cards', {})
  }

  update(script: string, row: Card, patch: Partial<Card>) {
    const list = this.cards[script] ?? []
    const before = list.find(item => same(item, row))
    const card = { ...row, ...before, ...patch }
    const next = list.filter(item => !same(item, row))
    if (card.manualStatus || card.saved || card.argument || card.used !== undefined || card.scene !== undefined) next.push(card)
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
    this.local = false
    this.detailReset++
    this.show('Детали')
  }

  searchSelection() {
    const state = this.app.workspace.activeEditor?.state
    if (!state || state.selection.main.empty) return this.app.notice('Выделите имя или фразу в редакторе')
    const { from, to } = state.selection.main
    this.show(this.semantic ? this.tab : 'Упоминания', state.sliceDoc(from, Math.min(to, from + (this.semantic ? 700 : 100))).replace(/\s+/g,' ').trim())
  }

  show(tab: Tab, query?: string) {
    if (tab === 'Упоминания') this.local = false
    this.tab = tab
    if (this.semantic) this.capture()
    if (query !== undefined) this.query = query
    this.app.panels.reveal('research')
  }
}
