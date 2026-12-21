<script lang="ts">
  import { onMount } from 'svelte'
  import { moment, path, renderInline, type App } from '../../api'
  import type Focus from './index'
  import { clock, type Candidate } from './model'

  let { app, focus }: { app: App; focus: Focus } = $props()

  // Drawn again when tasks, notes or the choice change, and as the clock moves.
  let tick = $state(0)
  const bump = () => tick++
  onMount(() => {
    let offTasks = focus.tasks()?.on('change', bump)
    const inbox = () => app.services.get<{ on(name: 'change', fn: () => void): () => void }>('inbox')
    let offInbox = inbox()?.on('change', bump)
    const offs = [focus.events.on('change', bump), app.metadata.on('resolved', bump), app.commands.on('change', bump)]
    const timer = setInterval(() => {
      // The tasks and the inbox may be switched on after this tab was opened.
      offTasks ??= focus.tasks()?.on('change', bump)
      offInbox ??= inbox()?.on('change', bump)
      bump()
    }, 30_000)
    return () => {
      clearInterval(timer)
      offTasks?.()
      offInbox?.()
      offs.forEach((off) => off())
    }
  })

  const view = $derived.by(() => {
    void tick
    const list = focus.list()
    const current = focus.current(list)
    const now = moment().hour() * 60 + moment().minute()
    return { list, current, rest: list.filter((one) => one !== current).slice(0, 6), now, hasTasks: !!focus.tasks() }
  })
  const inboxCount = $derived.by(() => {
    void tick
    return app.services.get<{ items(): unknown[] }>('inbox')?.items().length ?? null
  })
  const has = (id: string) => {
    void tick
    return !!app.commands.get(id)
  }

  // How long the task has been in front.
  let since = $state(Date.now())
  let shownKey = ''
  $effect(() => {
    const key = view.current?.key ?? ''
    if (key !== shownKey) {
      shownKey = key
      since = Date.now()
    }
  })
  const minutesIn = $derived.by(() => {
    void tick
    return Math.max(0, Math.floor((Date.now() - since) / 60_000))
  })

  const date = (day?: string) => (day ? moment(day, 'YYYY-MM-DD').format('D MMMM') : '')
  function why(one: Candidate, now: number): string {
    if (one.why === 'now') return `Сейчас по плану · до ${clock(one.end!)} · осталось ${one.end! - now} мин`
    if (one.why === 'next') return `Дальше по плану · в ${clock(one.start!)} · через ${one.start! - now} мин`
    if (one.why === 'plan') return 'В плане на сегодня'
    if (one.why === 'missed') return `Пропущено · было в ${clock(one.start!)}`
    if (one.why === 'overdue') return `Просрочено · срок ${date(one.task.due ?? one.task.scheduled)}`
    return one.task.due ? 'Срок сегодня' : 'На сегодня'
  }

  /** What the task belongs to: the notes its line links to, and its own note when that is not today's. */
  function context(one: Candidate): { note: string; look?: { icon: string; color: string } }[] {
    void tick
    const meta = app.metadata.get(one.task.path)
    const targets = (meta?.links ?? []).filter((link) => link.line === one.task.line && !link.embed).map((link) => app.metadata.resolve(link.target, one.task.path))
    const daily = app.services.get<{ dateOf(p: string): { isValid(): boolean } | null }>('daily-notes')?.dateOf(one.task.path)
    if (!daily?.isValid()) targets.push(one.task.path)
    const objects = app.services.get<{ look?(note: string): { icon: string; color: string } | undefined }>('objects')
    return [...new Set(targets.filter((t): t is string => !!t))].map((note) => ({ note, look: objects?.look?.(note) }))
  }

  const name = (note: string) => path.stripExt(path.basename(note))
  const icon = (node: HTMLElement, l: { icon: string; color?: string }) => {
    const draw = (one: { icon: string; color?: string }) => node.replaceChildren(app.icons.draw(one.icon, one.color))
    draw(l)
    return { update: draw }
  }
  const inline = (node: HTMLElement, one: { text: string; path: string }) => {
    const draw = (o: { text: string; path: string }) => node.replaceChildren(renderInline(app, o.text || '…', o.path))
    draw(one)
    return { update: draw }
  }
  const run = (id: string) => app.commands.run(id)
</script>

<div class="focus">
  <nav class="focus-nav" aria-label="Виды">
    {#if has('inbox:open')}<button type="button" onclick={() => run('inbox:open')}><span use:icon={{ icon: 'inbox' }}></span>Входящие{#if inboxCount}<span class="focus-count">{inboxCount}</span>{/if}</button>{/if}
    {#if has('core:panel-tab:day-planner')}<button type="button" onclick={() => run('core:panel-tab:day-planner')}><span use:icon={{ icon: 'calendar-clock' }}></span>Весь план</button>{/if}
    {#if has('objects:my-life')}<button type="button" onclick={() => run('objects:my-life')}><span use:icon={{ icon: 'map' }}></span>Моя жизнь</button>{/if}
  </nav>

  {#if !view.hasTasks}
    <div class="focus-empty"><p>Фокус берёт задачи из плагина «Задачи» — включите его в настройках.</p></div>
  {:else if !view.current}
    <div class="focus-empty">
      <p class="focus-big">На сегодня всё сделано</p>
      <p>Новых задач на сегодня нет: ни в плане дня, ни со сроком.</p>
      <div class="focus-buttons">
        {#if has('inbox:capture')}<button type="button" onclick={() => run('inbox:capture')}>Записать мысль</button>{/if}
        {#if has('day-planner:add-block')}<button type="button" onclick={() => run('day-planner:add-block')}>Добавить в план</button>{/if}
      </div>
    </div>
  {:else}
    {@const one = view.current}
    <section class="focus-card" data-why={one.why}>
      <p class="focus-why">{why(one, view.now)}</p>
      <h1 class="focus-task"><span use:inline={{ text: one.text, path: one.task.path }}></span></h1>
      {#if context(one).length}
        <div class="focus-context">
          {#each context(one) as c (c.note)}
            <button type="button" class="focus-chip" onclick={() => app.workspace.openFile(c.note)}>{#if c.look}<span use:icon={c.look}></span>{/if}{name(c.note)}</button>
          {/each}
        </div>
      {/if}
      <div class="focus-buttons">
        <button type="button" class="focus-done" onclick={() => run('focus:done')}><span use:icon={{ icon: 'check' }}></span>Готово</button>
        <button type="button" onclick={() => run('focus:skip')}><span use:icon={{ icon: 'skip-forward' }}></span>Другая</button>
        <button type="button" onclick={() => run('focus:later')}><span use:icon={{ icon: 'calendar-arrow-up' }}></span>Завтра</button>
        <button type="button" onclick={() => run('focus:show')}><span use:icon={{ icon: 'file-text' }}></span>В заметке</button>
      </div>
      <p class="focus-since">В фокусе {minutesIn} мин</p>
    </section>

    {#if view.rest.length}
      <section class="focus-next">
        <h2>Дальше <span class="focus-count">{view.list.length - 1}</span></h2>
        <ul>
          {#each view.rest as other (other.key)}
            <li><button type="button" title="Заняться этой" onclick={() => focus.choose(other.key)}>
              {#if other.start !== undefined}<span class="focus-time">{clock(other.start)}</span>{/if}<span use:inline={{ text: other.text, path: other.task.path }}></span>
            </button></li>
          {/each}
        </ul>
      </section>
    {/if}
  {/if}
</div>
