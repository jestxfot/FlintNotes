import { mount, unmount } from 'svelte'
import { errorMessage, Events, moment, path, Plugin, whenQuiet, type App, type Moment } from '../../api'
import InboxView from './Inbox.svelte'
import { captureLine, cleanTag, findItems, hasTag, insertUnder, lineText, linkedLine, taskLine, withoutTag, type InboxItem } from './model'
import './style.css'

const VIEW = 'inbox'

/** What the objects plugin answers, when it is on: where a thought can go and what has no place yet. */
interface ObjectsService {
  targets?(): { note: string; type: string; icon: string; color: string }[]
  unplaced?(): string[]
  place?(note: string): void
  makeNote?(name: string, text: string): Promise<string>
  look?(note: string): { icon: string; color: string } | undefined
}
interface DailyNotes {
  find(date: Moment): string | null
  ensure(date: Moment): Promise<string | null>
  dateOf(path: string): Moment | null
}
interface DayPlanner {
  add(text: string, day?: Moment): Promise<string | null>
}

/** The lines of the vault that carry the inbox tag, read again when notes change. */
export class InboxStore extends Events<{ change: [] }> {
  items: InboxItem[] = []
  ready = false
  private run = 0

  constructor(
    private app: App,
    private tag: () => string,
  ) {
    super()
  }

  async refresh(): Promise<void> {
    const run = ++this.run
    const tag = this.tag()
    const wanted = tag.toLowerCase()
    const files = new Set<string>()
    for (const one of this.app.metadata.tags()) if (one.tag.replace(/^#/, '').toLowerCase() === wanted) for (const file of one.files) files.add(file)
    const texts = await this.app.metadata.readMany([...files])
    if (run !== this.run) return
    const items: InboxItem[] = []
    for (const [file, text] of texts) items.push(...findItems(file, text, tag))
    // The newest notes first (today's thoughts on top), lines in their order within a note.
    const mtime = (file: string) => this.app.vault.get(file)?.mtime ?? 0
    items.sort((a, b) => (a.path === b.path ? a.line - b.line : mtime(b.path) - mtime(a.path)))
    this.items = items
    this.ready = true
    this.trigger('change')
  }
}

/**
 * The inbox of ICOR's «capture now, sort later»: a thought is written in a second, on the phone too, as a line of
 * today's note with the inbox tag, and sorted later at the desk: linked to a project, put into today's plan, made a
 * note of its own, or just kept. Sorting takes the tag off; nothing is stored anywhere but in the notes.
 */
export default class Inbox extends Plugin {
  store = new InboxStore(this.app, () => this.tag())

  tag(): string {
    return cleanTag(this.getSetting<string>('tag') ?? 'inbox')
  }

  private objects = () => this.app.services.get<ObjectsService>('objects')
  private daily = () => this.app.services.get<DailyNotes>('daily-notes')

  onload() {
    const { app, store } = this
    this.addSettings([
      { key: 'tag', name: 'Метка входящих', desc: 'Строка с этой меткой ждёт разбора, в любой заметке. Разобранная строка теряет метку', type: 'text', default: 'inbox' },
      { key: 'heading', name: 'Заголовок в заметке дня', desc: 'Под ним в заметке дня собираются записанные мысли', type: 'text', default: 'Входящие' },
      { key: 'level', name: 'Уровень заголовка', desc: 'Сколько знаков # у заголовка: 1 — «#», 2 — «##»', type: 'number', default: 2, min: 1, max: 6 },
      { key: 'file', name: 'Заметка, если нет заметок дня', desc: 'Куда писать мысли, когда плагин «Ежедневные заметки» выключен', type: 'text', default: 'Входящие.md' },
      { key: 'button', name: 'Кнопка в полосе вкладок', desc: 'Кнопка «Записать во входящие» (на телефоне — в «Ещё» → «Кнопки»)', type: 'toggle', default: true },
    ])

    const soon = whenQuiet(() => void store.refresh(), 300)
    this.register(soon.cancel)
    this.register(app.metadata.on('resolved', () => soon()))
    this.register(app.metadata.on('changed', () => soon()))
    void app.metadata.ready.then(() => store.refresh())

    let button: (() => void) | null = null
    const placeButton = () => {
      button?.()
      button = null
      if (this.getSetting<boolean>('button') === false) return
      button = this.addToolbarButton('tab-bar', { id: 'inbox:capture', icon: 'inbox', title: 'Записать во входящие', hint: 'Alt+I', onClick: () => app.commands.run('inbox:capture') })
    }
    placeButton()
    this.register(() => button?.())
    this.onSettingChange((key) => {
      if (key === 'button') placeButton()
      else soon()
    })

    this.registerView(
      VIEW,
      ({ containerEl }) => {
        const view = mount(InboxView, {
          target: containerEl,
          props: {
            app,
            store,
            capture: (text: string) => this.capture(text),
            act: (action: Action, item: InboxItem) => void this.act(action, item),
            unplaced: () => this.objects()?.unplaced?.() ?? [],
            place: (note: string) => this.objects()?.place?.(note),
            look: (note: string) => this.objects()?.look?.(note),
            when: (item: InboxItem) => this.when(item.path),
          },
        })
        return { destroy: () => void unmount(view) }
      },
      [],
    )

    this.addCommand({ id: 'open', name: 'Входящие: открыть', icon: 'inbox', scope: 'vault', callback: () => app.workspace.openView(VIEW, 'Входящие') })
    this.addCommand({ id: 'capture', name: 'Входящие: записать мысль', icon: 'inbox', hotkey: 'Alt+I', scope: 'vault', callback: () => this.askThought() })
    this.addCommand({ id: 'mark', name: 'Входящие: отправить строку во входящие', icon: 'inbox', scope: 'note', callback: () => this.markLine() })
    const onLine = (action: Action) => () => {
      const item = this.itemAtCursor()
      if (item) void this.act(action, item)
    }
    this.addCommand({ id: 'to-project', name: 'Входящие: строку — к проекту…', icon: 'folder-kanban', scope: 'note', callback: onLine('project') })
    this.addCommand({ id: 'to-plan', name: 'Входящие: строку — в план на сегодня', icon: 'calendar-plus', scope: 'note', callback: onLine('plan') })
    this.addCommand({ id: 'to-note', name: 'Входящие: строку — в отдельную заметку', icon: 'file-plus', scope: 'note', callback: onLine('note') })
    this.addCommand({ id: 'done', name: 'Входящие: строка разобрана (снять метку)', icon: 'check', scope: 'note', callback: onLine('done') })
    this.addCommand({
      id: 'next',
      name: 'Входящие: перейти к следующей строке',
      icon: 'arrow-down',
      callback: () => {
        const first = store.items[0]
        if (first) app.workspace.openFile(first.path, { line: first.line })
        else app.notice('Во входящих пусто')
      },
    })

    this.provide('inbox', { items: () => store.items, on: (name: 'change', fn: () => void) => store.on(name, fn), capture: (text: string) => this.capture(text) })
  }

  /** «Today», «yesterday» or the date of a daily note; the note's name for any other. */
  private when(file: string): string {
    const date = this.daily()?.dateOf(file)
    if (!date?.isValid()) return path.stripExt(path.basename(file))
    const days = moment().startOf('day').diff(date.clone().startOf('day'), 'days')
    return days === 0 ? 'сегодня' : days === 1 ? 'вчера' : date.format(date.year() === moment().year() ? 'D MMMM' : 'D MMMM YYYY')
  }

  private askThought(): void {
    this.app.suggest<never>({
      placeholder: 'Что пришло в голову? Enter — записать',
      items: () => [],
      label: () => '',
      onChoose: () => {},
      onCreate: (text) => void this.capture(text),
      createLabel: (text) => `Записать во входящие: «${text}»`,
    })
  }

  /** The note thoughts go to: today's, or the inbox note when there are no daily notes. */
  private async target(): Promise<string> {
    const today = await this.daily()?.ensure(moment())
    if (today) return today
    const file = path.normalize((this.getSetting<string>('file') || 'Входящие.md').replace(/(\.md)?$/, '.md'))
    if (!this.app.vault.get(file)) await this.app.vault.create(file, '')
    return file
  }

  /** Writes a thought into the inbox; resolves with the note it went to. */
  async capture(text: string): Promise<string | null> {
    const clean = text.replace(/\s+/g, ' ').trim()
    if (!clean) return null
    try {
      const file = await this.target()
      await this.app.workspace.flushAll()
      const before = await this.app.vault.read(file)
      const heading = (this.getSetting<string>('heading') || 'Входящие').trim()
      const { lines } = insertUnder(before.split(/\r?\n/), heading, this.getSetting<number>('level') ?? 2, captureLine(clean, this.tag()))
      await this.app.vault.write(file, lines.join(before.includes('\r\n') ? '\r\n' : '\n'))
      this.app.notice(`Записано во входящие: ${clean.length > 50 ? `${clean.slice(0, 50)}…` : clean}`)
      void this.store.refresh()
      return file
    } catch (err) {
      this.app.notice(`Не удалось записать: ${errorMessage(err)}`)
      return null
    }
  }

  /** The inbox line under the cursor, or a notice why there is none. */
  private itemAtCursor(): InboxItem | null {
    const editor = this.app.workspace.activeEditor
    const file = this.app.workspace.active?.path
    if (!editor || !file) {
      this.app.notice('Откройте заметку и поставьте курсор на строку')
      return null
    }
    const line = editor.state.doc.lineAt(editor.state.selection.main.head)
    if (!hasTag(line.text, this.tag())) {
      this.app.notice(`В этой строке нет метки #${this.tag()}`)
      return null
    }
    return { path: file, line: line.number - 1, raw: line.text, text: lineText(line.text, this.tag()), task: /^\s*(?:[-*+]|\d+[.)])\s+\[ \]/.test(line.text) }
  }

  /** Puts the tag on the line under the cursor: a line of the journal becomes something to sort. */
  private markLine(): void {
    const editor = this.app.workspace.activeEditor
    if (!editor) return this.app.notice('Откройте заметку')
    const line = editor.state.doc.lineAt(editor.state.selection.main.head)
    if (!line.text.trim()) return this.app.notice('Строка пустая')
    if (hasTag(line.text, this.tag())) return this.app.notice('Строка уже во входящих')
    editor.dispatch({ changes: { from: line.to, insert: `${/\s$/.test(line.text) ? '' : ' '}#${this.tag()}` } })
  }

  /** Rewrites an item's line in its note: `change` gives the lines to put in its place (none removes it). */
  private async rewrite(item: InboxItem, change: (raw: string) => string[]): Promise<boolean> {
    const { app } = this
    await app.workspace.flushAll()
    const text = await app.vault.read(item.path)
    const lines = text.split(/\r?\n/)
    // The note may have changed since the list was drawn; the line is found again by its text.
    const at = lines[item.line] === item.raw ? item.line : lines.indexOf(item.raw)
    if (at < 0) {
      app.notice('Строка изменилась в заметке, список сейчас обновится')
      void this.store.refresh()
      return false
    }
    lines.splice(at, 1, ...change(lines[at]))
    await app.vault.write(item.path, lines.join(text.includes('\r\n') ? '\r\n' : '\n'))
    void this.store.refresh()
    return true
  }

  /** Asks which object (a project first) a thought belongs to. */
  private pickPlace(item: InboxItem): Promise<string | null> {
    const { app } = this
    const targets = this.objects()?.targets?.()
    const all = targets?.length ? targets : app.metadata.notes().filter((note) => note !== item.path).map((note) => ({ note, type: '', icon: '', color: '' }))
    return new Promise((resolve) =>
      app.suggest<(typeof all)[number]>({
        placeholder: `Куда относится «${item.text.slice(0, 60)}»?`,
        items: (query) => {
          const wanted = query.trim().toLowerCase()
          return (wanted ? all.filter((one) => path.basename(one.note).toLowerCase().includes(wanted)) : all).slice(0, 200)
        },
        label: (one) => path.stripExt(path.basename(one.note)),
        detail: (one) => one.type || path.dirname(one.note) || undefined,
        icon: (one) => (one.icon ? { icon: one.icon, color: one.color } : undefined),
        onChoose: (one) => resolve(one.note),
        onCancel: () => resolve(null),
      }),
    )
  }

  async act(action: Action, item: InboxItem): Promise<void> {
    const { app } = this
    const tag = this.tag()
    try {
      if (action === 'done') {
        await this.rewrite(item, (raw) => [withoutTag(raw, tag)])
      } else if (action === 'remove') {
        if (!confirm(`Удалить строку «${item.text.slice(0, 80)}»?`)) return
        await this.rewrite(item, () => [])
      } else if (action === 'project') {
        const target = await this.pickPlace(item)
        if (!target) return
        const link = `[[${app.metadata.linkText(target, item.path)}]]`
        if (await this.rewrite(item, (raw) => [linkedLine(raw, tag, link)])) app.notice(`Связано с «${path.stripExt(path.basename(target))}»`)
      } else if (action === 'plan') {
        const planner = app.services.get<DayPlanner>('day-planner')
        if (planner?.add) {
          // Into today's plan first, then out of the inbox: a failure leaves it twice rather than nowhere.
          const plan = await planner.add(lineText(item.raw, tag))
          if (!plan) return
          await this.rewrite(item, () => [])
        } else {
          await this.rewrite(item, (raw) => [`${taskLine(raw, tag)} ⏳ ${moment().format('YYYY-MM-DD')}`])
        }
        app.notice('В плане на сегодня')
      } else if (action === 'note') {
        const text = item.text
        const name = (text.length > 60 ? `${text.slice(0, 60).replace(/\s+\S*$/, '')}…` : text).replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim()
        if (!name) return app.notice('Строка пустая')
        const made = (await this.objects()?.makeNote?.(name, text)) ?? (await this.plainNote(name, text))
        const link = `[[${app.metadata.linkText(made, item.path)}]]`
        const prefix = /^(\s*(?:[-*+]|\d+[.)])\s+)?/.exec(item.raw)?.[1] ?? ''
        await this.rewrite(item, () => [`${prefix}${link}`])
        app.notice(`Заметка «${path.stripExt(path.basename(made))}» создана`)
      }
    } catch (err) {
      app.notice(`Входящие: ${errorMessage(err)}`)
    }
  }

  /** A note of its own for a thought when the objects plugin is off: next to the inbox note. */
  private async plainNote(name: string, text: string): Promise<string> {
    const file = this.app.vault.uniquePath('', name, 'md')
    await this.app.vault.create(file, name === text ? '' : `${text}\n`)
    return file
  }
}

export type Action = 'project' | 'plan' | 'note' | 'done' | 'remove'
