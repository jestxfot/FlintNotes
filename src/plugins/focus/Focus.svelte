<script lang="ts">
  import { onMount } from 'svelte'
  import { moment, path, renderInline, type App } from '../../api'
  import type Focus from './index'
  import type { Leave } from './index'
  import { clock, type Candidate } from './model'

  let { app, focus }: { app: App; focus: Focus } = $props()

  // Drawn again when tasks, notes or the choice change, and as the clock moves.
  let tick = $state(0)
  const bump = () => tick++
  /** The task in front is leaving: ticked, skipped or put off; its card plays that before the next comes in. */
  let leaving = $state<Leave | null>(null)
  onMount(() => {
    focus.viewers++
    let offTasks = focus.tasks()?.on('change', bump)
    const inbox = () => app.services.get<{ on(name: 'change', fn: () => void): () => void }>('inbox')
    let offInbox = inbox()?.on('change', bump)
    const offs = [
      focus.events.on('change', () => ((leaving = null), bump())),
      focus.events.on('leave', (kind) => (leaving = kind)),
      app.metadata.on('resolved', bump),
      app.commands.on('change', bump),
    ]
    const timer = setInterval(() => {
      // The tasks and the inbox may be switched on after this tab was opened.
      offTasks ??= focus.tasks()?.on('change', bump)
      offInbox ??= inbox()?.on('change', bump)
      bump()
    }, 20_000)
    return () => {
      focus.viewers--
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
    return { list, current, rest: list.filter((one) => one !== current), now, hasTasks: !!focus.tasks(), day: focus.today(list) }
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
      leaving = null
    }
  })
  const minutesIn = $derived.by(() => {
    void tick
    return Math.max(0, Math.floor((Date.now() - since) / 60_000))
  })

  let all = $state(false)
  const shownRest = $derived(all ? view.rest.slice(0, 60) : view.rest.slice(0, 6))

  const date = (day?: string) => (day ? moment(day, 'YYYY-MM-DD').format('D MMMM') : '')
  const span = (minutes: number) => (minutes >= 60 ? `${Math.floor(minutes / 60)} ч ${String(minutes % 60).padStart(2, '0')}` : `${minutes}`)

  /** The ring of a block of the plan: how much of it has passed, and what to write inside. */
  function ring(one: Candidate, now: number): { progress: number; big: string; unit: string; under: string } | null {
    if (one.why === 'now') {
      const left = one.end! - now
      return { progress: Math.min(1, Math.max(0, (now - one.start!) / (one.end! - one.start!))), big: span(left), unit: left >= 60 ? '' : 'мин', under: `осталось · до ${clock(one.end!)}` }
    }
    if (one.why === 'next') {
      const wait = one.start! - now
      return { progress: 0, big: span(wait), unit: wait >= 60 ? '' : 'мин', under: `до начала · в ${clock(one.start!)}` }
    }
    return null
  }
  /** What the task is, when it has no ring: a line above it. */
  function badge(one: Candidate): { text: string; tone: string } {
    if (one.why === 'missed') return { text: `Пропущено · было в ${clock(one.start!)}`, tone: 'warn' }
    if (one.why === 'overdue') return { text: `Просрочено · срок ${date(one.task.due ?? one.task.scheduled)}`, tone: 'warn' }
    if (one.why === 'plan') return { text: 'В плане на сегодня', tone: '' }
    return { text: one.task.due ? 'Срок сегодня' : 'На сегодня', tone: '' }
  }

  /** What the task belongs to: the objects its line links to (by their type), and its own note when that is not a day's. */
  function context(one: Candidate): { note: string; kind: string; look?: { icon: string; color: string } }[] {
    void tick
    const objects = app.services.get<{ look?(note: string): { icon: string; color: string; name?: string } | undefined }>('objects')
    const meta = app.metadata.get(one.task.path)
    const out = new Map<string, { note: string; kind: string; look?: { icon: string; color: string } }>()
    for (const link of meta?.links ?? []) {
      if (link.line !== one.task.line || link.embed) continue
      const note = app.metadata.resolve(link.target, one.task.path)
      const look = note ? objects?.look?.(note) : undefined
      // A plain link is already there in the task's words; an object is told by what it is.
      if (note && look?.name) out.set(note, { note, kind: look.name, look })
    }
    const daily = app.services.get<{ dateOf(p: string): { isValid(): boolean } | null }>('daily-notes')?.dateOf(one.task.path)
    if (!daily?.isValid() && !out.has(one.task.path)) out.set(one.task.path, { note: one.task.path, kind: 'из заметки', look: objects?.look?.(one.task.path) })
    return [...out.values()]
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
  const R = 52
  const C = 2 * Math.PI * R
  const share = $derived(view.day.done + view.day.left ? view.day.done / (view.day.done + view.day.left) : 0)
</script>

<div class="focus">
  <header class="focus-top">
    {#if view.hasTasks}
      <div class="focus-day" title="Сделано сегодня и что ещё на сегодня">
        <span>Сегодня: <b>{view.day.done}</b> из {view.day.done + view.day.left}</span>
        <div class="focus-day-bar"><div style:width={`${Math.round(share * 100)}%`}></div></div>
      </div>
    {/if}
    <nav class="focus-nav" aria-label="Виды">
      {#if has('inbox:open')}<button type="button" onclick={() => run('inbox:open')}><span use:icon={{ icon: 'inbox' }}></span>Входящие{#if inboxCount}<span class="focus-count">{inboxCount}</span>{/if}</button>{/if}
      {#if has('core:panel-tab:day-planner')}<button type="button" onclick={() => run('core:panel-tab:day-planner')}><span use:icon={{ icon: 'calendar-clock' }}></span>Весь план</button>{/if}
      {#if has('objects:my-life')}<button type="button" onclick={() => run('objects:my-life')}><span use:icon={{ icon: 'map' }}></span>Моя жизнь</button>{/if}
    </nav>
  </header>

  {#if !view.hasTasks}
    <div class="focus-empty"><p>Фокус берёт задачи из плагина «Задачи» — включите его в настройках.</p></div>
  {:else if !view.current}
    <div class="focus-empty focus-all-done">
      <svg class="focus-check-big" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" /><path d="M38 62l15 15 30-32" /></svg>
      <p class="focus-big">На сегодня всё сделано</p>
      <p>{view.day.done ? `Сегодня отмечено задач: ${view.day.done}. ` : ''}Новых на сегодня нет — ни в плане дня, ни со сроком.</p>
      <div class="focus-buttons">
        {#if has('inbox:capture')}<button type="button" onclick={() => run('inbox:capture')}>Записать мысль</button>{/if}
        {#if has('day-planner:add-block')}<button type="button" onclick={() => run('day-planner:add-block')}>Добавить в план</button>{/if}
      </div>
    </div>
  {:else}
    {@const one = view.current}
    {@const r = ring(one, view.now)}
    {#key one.key}
      <section class="focus-card" data-why={one.why} data-leaving={leaving}>
        {#if r}
          <div class="focus-ring" class:waiting={one.why === 'next'}>
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle class="track" cx="60" cy="60" r={R} />
              <circle class="bar" cx="60" cy="60" r={R} stroke-dasharray={C} style:stroke-dashoffset={C * (1 - r.progress)} style:--full={C} />
            </svg>
            <div class="focus-ring-text"><b>{r.big}</b>{#if r.unit}<small>{r.unit}</small>{/if}</div>
          </div>
          <p class="focus-why">{one.why === 'now' ? 'Сейчас по плану' : 'Дальше по плану'} · {r.under}</p>
        {:else}
          {@const b = badge(one)}
          <p class="focus-why focus-pill" data-tone={b.tone}>{b.text}</p>
        {/if}
        <h1 class="focus-task"><span use:inline={{ text: one.text, path: one.task.path }}></span></h1>
        {#if context(one).length}
          <div class="focus-context">
            {#each context(one) as c (c.note)}
              <button type="button" class="focus-chip" onclick={() => app.workspace.openFile(c.note)}>{#if c.look}<span use:icon={c.look}></span>{/if}<span class="focus-chip-kind">{c.kind}</span>{name(c.note)}</button>
            {/each}
          </div>
        {/if}
        <div class="focus-buttons">
          <button type="button" class="focus-done" onclick={() => run('focus:done')}><span use:icon={{ icon: 'check' }}></span>Готово</button>
          <button type="button" onclick={() => run('focus:skip')}><span use:icon={{ icon: 'skip-forward' }}></span>Другая</button>
          <button type="button" onclick={() => run('focus:later')}><span use:icon={{ icon: 'calendar-arrow-up' }}></span>Завтра</button>
          <button type="button" onclick={() => run('focus:show')}><span use:icon={{ icon: 'file-text' }}></span>В заметке</button>
        </div>
        <p class="focus-since" class:shown={minutesIn > 0}>В фокусе {span(minutesIn)} {minutesIn >= 60 ? '' : 'мин'}</p>
        {#if leaving === 'done'}
          <svg class="focus-burst" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" /><path d="M38 62l15 15 30-32" /></svg>
        {/if}
      </section>
    {/key}

    {#if view.rest.length}
      <section class="focus-next">
        <h2>Дальше <span class="focus-count">{view.rest.length}</span></h2>
        <ol class="focus-line">
          {#each shownRest as other, i (other.key)}
            <li style:--i={i} data-why={other.why}>
              <button type="button" title="Заняться этой задачей" onclick={() => focus.choose(other.key)}>
                <span class="focus-time">{other.start !== undefined && (other.why === 'next' || other.why === 'missed') ? clock(other.start) : other.why === 'overdue' ? 'срок' : ''}</span>
                <span class="focus-dot"></span>
                <span class="focus-line-text" use:inline={{ text: other.text, path: other.task.path }}></span>
                <span class="focus-go" use:icon={{ icon: 'arrow-right' }}></span>
              </button>
            </li>
          {/each}
        </ol>
        {#if view.rest.length > 6}
          <button type="button" class="focus-more" onclick={() => (all = !all)}>{all ? 'Свернуть' : `Ещё ${view.rest.length - 6}`}</button>
        {/if}
      </section>
    {/if}
  {/if}
</div>
