<script lang="ts">
  import { flip } from 'svelte/animate'
  import { fly, slide } from 'svelte/transition'
  import { path, renderInline, watch, type App } from '../../api'
  import type { Action, InboxStore } from './index'
  import type { InboxItem } from './model'

  let { app, store, capture, act, unplaced, place, look, when }: {
    app: App
    store: InboxStore
    capture: (text: string) => Promise<string | null>
    act: (action: Action, item: InboxItem) => void
    /** Objects with no place on the map yet (from the objects plugin). */
    unplaced: () => string[]
    place: (note: string) => void
    look: (note: string) => { icon: string; color: string } | undefined
    /** «today», «yesterday», a date, or the note's name. */
    when: (item: InboxItem) => string
  } = $props()

  // svelte-ignore state_referenced_locally (props of a view are set once)
  const items = watch(store, ['change'], () => ({ list: [...store.items], ready: store.ready }))
  // svelte-ignore state_referenced_locally
  const loose = watch(app.metadata, ['resolved'], () => unplaced(), { quiet: true })
  // svelte-ignore state_referenced_locally
  const commands = watch(app.commands, ['change'], () => ({
    focus: !!app.commands.get('focus:open'),
    life: !!app.commands.get('objects:my-life'),
    plan: !!app.commands.get('core:panel-tab:day-planner'),
  }))

  let text = $state('')
  let saving = $state(false)
  /** The field glows once when a thought is written. */
  let saved = $state(0)
  const save = async () => {
    if (!text.trim() || saving) return
    saving = true
    if (await capture(text)) {
      text = ''
      saved++
    }
    saving = false
  }
  // Items come in, go out and close the gap with a short movement; none for those who asked the system for less.
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const ms = (n: number) => (still ? 0 : n)

  const name = (note: string) => path.stripExt(path.basename(note))
  const icon = (node: HTMLElement, l: { icon: string; color?: string }) => {
    const draw = (one: { icon: string; color?: string }) => node.replaceChildren(app.icons.draw(one.icon, one.color))
    draw(l)
    return { update: draw }
  }
  const inline = (node: HTMLElement, item: InboxItem) => {
    const draw = (one: InboxItem) => node.replaceChildren(renderInline(app, one.text || '…', one.path))
    draw(item)
    return { update: draw }
  }
  const open = (item: InboxItem, event?: MouseEvent) => app.workspace.openFile(item.path, { line: item.line, newTab: !!event && (event.ctrlKey || event.metaKey) })

  /**
   * Items grouped by when they were written: today, yesterday, … Each is known by its note and words (not its line,
   * which moves when a line above is sorted away), so only the sorted one leaves and the rest just close the gap.
   */
  const groups = $derived.by(() => {
    const out: { label: string; items: (InboxItem & { key: string })[] }[] = []
    const seen = new Map<string, number>()
    for (const item of items.current.list) {
      const base = `${item.path}\n${item.raw}`
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      const label = when(item)
      const last = out[out.length - 1]
      const keyed = { ...item, key: `${base}\n${n}` }
      if (last?.label === label) last.items.push(keyed)
      else out.push({ label, items: [keyed] })
    }
    return out
  })
  const ACTIONS: { id: Action; label: string; icon: string; title: string }[] = [
    { id: 'project', label: 'К проекту', icon: 'folder-kanban', title: 'Связать с проектом, ключевым элементом или темой' },
    { id: 'plan', label: 'В план', icon: 'calendar-plus', title: 'Поставить задачей в план на сегодня' },
    { id: 'note', label: 'В заметку', icon: 'file-plus', title: 'Сделать отдельной заметкой, на её месте останется ссылка' },
    { id: 'done', label: 'Оставить', icon: 'check', title: 'Разобрано: оставить строку как есть, снять метку' },
  ]
</script>

<div class="inbox">
  <header class="inbox-head">
    <h1>Входящие {#if items.current.list.length}<span class="inbox-count">{items.current.list.length}</span>{/if}</h1>
    <nav class="inbox-nav" aria-label="Виды">
      {#if commands.current.focus}<button type="button" onclick={() => app.commands.run('focus:open')}><span use:icon={{ icon: 'crosshair' }}></span>Фокус</button>{/if}
      {#if commands.current.plan}<button type="button" onclick={() => app.commands.run('core:panel-tab:day-planner')}><span use:icon={{ icon: 'calendar-clock' }}></span>План дня</button>{/if}
      {#if commands.current.life}<button type="button" onclick={() => app.commands.run('objects:my-life')}><span use:icon={{ icon: 'map' }}></span>Моя жизнь</button>{/if}
    </nav>
  </header>

  <form class="inbox-capture" class:saved={saved % 2 === 1} class:saved-again={saved > 0 && saved % 2 === 0} onsubmit={(event) => (event.preventDefault(), void save())}>
    <input bind:value={text} placeholder="Что пришло в голову?" aria-label="Новая мысль" enterkeyhint="done" />
    <button type="submit" disabled={!text.trim() || saving}>Записать</button>
  </form>

  {#if !items.current.ready}
    <p class="inbox-muted">Ищу строки с меткой…</p>
  {:else}
    {#each groups as group (group.label)}
      <section class="inbox-group" transition:slide={{ duration: ms(200) }}>
        <h2>{group.label}</h2>
        <ul>
          {#each group.items as item (item.key)}
            <li class="inbox-item" animate:flip={{ duration: ms(260) }} in:fly={{ y: -10, duration: ms(280) }} out:fly={{ x: 64, duration: ms(260) }}>
              <button type="button" class="inbox-text" title="Открыть в заметке" onclick={(e) => open(item, e)}>
                {#if item.task}<span class="inbox-box" aria-label="задача">☐</span>{/if}<span use:inline={item}></span>
              </button>
              <div class="inbox-actions">
                {#each ACTIONS as one (one.id)}
                  <button type="button" title={one.title} onclick={() => act(one.id, item)}><span use:icon={{ icon: one.icon }}></span>{one.label}</button>
                {/each}
                <button type="button" class="inbox-remove" title="Удалить строку" aria-label="Удалить строку" onclick={() => act('remove', item)}><span use:icon={{ icon: 'trash-2' }}></span></button>
              </div>
            </li>
          {/each}
        </ul>
      </section>
    {:else}
      <div class="inbox-done" in:fly={{ y: 10, duration: ms(400), delay: ms(150) }}>
        <svg class="inbox-check" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" /><path d="M38 62l15 15 30-32" /></svg>
      </div>
      <p class="inbox-empty">Всё разобрано. Новая мысль — в поле выше, <kbd>Alt+I</kbd> из любого места или кнопка «Записать во входящие».</p>
    {/each}
  {/if}

  {#if loose.current.length}
    <section class="inbox-group inbox-loose">
      <h2>Объекты без места <span class="inbox-count">{loose.current.length}</span></h2>
      <p class="inbox-muted">Ещё не связаны ни с ключевым элементом, ни с проектом, ни с темой.</p>
      <ul>
        {#each loose.current as note (note)}
          {@const l = look(note)}
          <li class="inbox-item" animate:flip={{ duration: ms(260) }} out:fly={{ x: 64, duration: ms(260) }}>
            <button type="button" class="inbox-text" onclick={() => app.workspace.openFile(note)}>{#if l}<span use:icon={l}></span>{/if}{name(note)}</button>
            <div class="inbox-actions"><button type="button" onclick={() => place(note)}><span use:icon={{ icon: 'map-pin' }}></span>Разместить…</button></div>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
</div>
