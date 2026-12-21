import { mount, unmount } from 'svelte'
import { errorMessage, Events, moment, path, Plugin, type Moment } from '../../api'
import FocusView from './Focus.svelte'
import { candidates, currentOf, type Candidate, type FocusTask } from './model'
import './style.css'

const VIEW = 'focus'

/** What the Tasks plugin answers: every task, ticking one, changing its fields. */
export interface TasksService {
  all(): FocusTask[]
  toggle(task: FocusTask): Promise<void>
  update?(task: FocusTask, fields: Record<string, unknown>): Promise<void>
  on(name: 'change', fn: () => void): () => void
}
interface DailyNotes {
  find(date: Moment): string | null
}

/**
 * ICOR's Focus: of today's plan, only the task in front of you, with what it belongs to. Done moves on to the next;
 * the whole plan is a button away. The task in front is worked out from the notes (the plan's block that runs now,
 * else the next of today); a task chosen by hand stays in front until it is done, kept in the plugin's settings.
 */
export type Leave = 'done' | 'skip' | 'later'

export default class Focus extends Plugin {
  /** Tells the view to draw again (the chosen task changed), and that the task in front is about to leave (to animate it). */
  events = new Events<{ change: []; leave: [kind: Leave] }>()
  /** How many focus tabs are open: with none, nothing waits for an animation. */
  viewers = 0

  tasks = () => this.app.services.get<TasksService>('tasks')

  onload() {
    const { app } = this
    this.addSettings([
      { key: 'duration', name: 'Длительность блока без конца, минут', desc: 'Сколько длится задача плана, у которой указано только начало («10:00 …»)', type: 'number', default: 30, min: 5, max: 480, step: 5 },
    ])
    this.registerView(
      VIEW,
      ({ containerEl }) => {
        const view = mount(FocusView, { target: containerEl, props: { app, focus: this } })
        return { destroy: () => void unmount(view) }
      },
      [],
    )
    this.onSettingChange(() => this.events.trigger('change'))
    // Other plugins (and buttons) can ask what is in front and what comes after.
    this.provide('focus', { list: () => this.list(), current: () => this.current(), on: (name: 'change', fn: () => void) => this.events.on(name, fn) })

    this.addCommand({ id: 'open', name: 'Фокус: открыть', icon: 'crosshair', scope: 'vault', hotkey: 'Alt+F', callback: () => app.workspace.openView(VIEW, 'Фокус') })
    this.addCommand({ id: 'done', name: 'Фокус: текущая задача выполнена', icon: 'check', callback: () => void this.done() })
    this.addCommand({ id: 'skip', name: 'Фокус: следующая задача', icon: 'skip-forward', callback: () => void this.skip() })
    this.addCommand({ id: 'later', name: 'Фокус: отложить текущую задачу на завтра', icon: 'calendar-arrow-up', callback: () => void this.later() })
    this.addCommand({ id: 'pick', name: 'Фокус: выбрать задачу…', icon: 'list-checks', callback: () => this.pick() })
    this.addCommand({ id: 'show', name: 'Фокус: открыть текущую задачу в заметке', icon: 'file-text', callback: () => this.show() })
  }

  /** Today's tasks in the order they come up. */
  list(): Candidate[] {
    const tasks = this.tasks()
    if (!tasks) return []
    const now = moment()
    return candidates(tasks.all(), {
      today: now.format('YYYY-MM-DD'),
      now: now.hour() * 60 + now.minute(),
      todayNote: this.app.services.get<DailyNotes>('daily-notes')?.find(now) ?? null,
      duration: this.getSetting<number>('duration') ?? 30,
    })
  }

  current(list = this.list()): Candidate | null {
    return currentOf(list, this.getSetting<string>('current') ?? '')
  }

  /** Puts a task in front. */
  choose(key: string): void {
    this.setSetting('current', key)
    this.events.trigger('change')
  }

  /** Lets an open tab show the task leaving (ticked, skipped, put off) before it is gone. */
  private async leave(kind: Leave): Promise<void> {
    if (!this.viewers) return
    this.events.trigger('leave', kind)
    await new Promise((resolve) => setTimeout(resolve, 420))
  }

  /** How today goes: tasks ticked today, and how many are still in the list. */
  today(list = this.list()): { done: number; left: number } {
    const day = moment().format('YYYY-MM-DD')
    const done = (this.tasks()?.all() ?? []).filter((task) => (task.status === 'x' || task.status === 'X') && task.done === day).length
    return { done, left: list.length }
  }

  private need(): Candidate | null {
    const current = this.current()
    if (!current) this.app.notice(this.tasks() ? 'На сегодня задач нет' : 'Включите плагин «Задачи»')
    return current
  }

  async done(): Promise<void> {
    const current = this.need()
    if (!current) return
    const after = this.list().find((one) => one.key !== current.key)
    await this.leave('done')
    try {
      await this.tasks()!.toggle(current.task)
      this.choose(after?.key ?? '')
    } catch (err) {
      this.events.trigger('change')
      this.app.notice(`Не удалось отметить: ${errorMessage(err)}`)
    }
  }

  async skip(): Promise<void> {
    const list = this.list()
    const current = this.current(list)
    if (!current) return void this.need()
    const at = list.findIndex((one) => one.key === current.key)
    const next = list[(at + 1) % list.length]
    if (next.key === current.key) return this.app.notice('Других задач на сегодня нет')
    await this.leave('skip')
    this.choose(next.key)
  }

  /** Puts the task off to tomorrow: it gets ⏳ tomorrow and leaves today's list. */
  async later(): Promise<void> {
    const current = this.need()
    if (!current) return
    const update = this.tasks()?.update
    if (!update) return this.app.notice('Обновите плагин «Задачи»')
    const after = this.list().find((one) => one.key !== current.key)
    await this.leave('later')
    try {
      await update(current.task, { scheduled: moment().add(1, 'day').format('YYYY-MM-DD') })
      this.choose(after?.key ?? '')
      this.app.notice('Отложено на завтра')
    } catch (err) {
      this.events.trigger('change')
      this.app.notice(`Не удалось отложить: ${errorMessage(err)}`)
    }
  }

  pick(): void {
    const list = this.list()
    if (!list.length) return void this.need()
    this.app.suggest<Candidate>({
      placeholder: 'Какой задачей заняться?',
      items: (query) => {
        const wanted = query.trim().toLowerCase()
        return wanted ? list.filter((one) => one.text.toLowerCase().includes(wanted)) : list
      },
      label: (one) => one.text,
      detail: (one) => path.stripExt(path.basename(one.task.path)),
      onChoose: (one) => this.choose(one.key),
    })
  }

  show(): void {
    const current = this.need()
    if (current) this.app.workspace.openFile(current.task.path, { line: current.task.line })
  }
}
