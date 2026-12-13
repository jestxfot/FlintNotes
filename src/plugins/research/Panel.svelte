<script lang="ts">
  import { plural, watch, type App } from '../../api'
  import { candidates, collect, context, pageSize, title } from './collect'
  import { extract, matcher, type Passage, type Side } from './extract'
  import { archive, semanticResults, compare } from './meaning.svelte'
  import { statuses, explanations, type Status as Conclusion } from './conclusions'
  import { evidenceLabels, backup, distinct, grouped, preview, rerank, summary } from './digest'
  import { organize, scenes, type Status } from './scenes'
  import { used as isUsed } from './review'
  import { tabs, same, type Card, type Notebook } from './notebook.svelte'

  let { app, book }: { app: App; book: Notebook } = $props()
  let root: HTMLElement
  const shown = () => root
  // svelte-ignore state_referenced_locally
  const active = watch(app.workspace, ['active-change', 'layout-change'], () => app.workspace.active?.path ?? '', { shown })
  // svelte-ignore state_referenced_locally
  const index = watch(app.metadata, ['resolved', 'changed'], () => ({}), { shown, quiet: true, calm: 300 })
  const script = $derived(book.pinned || (active.current.endsWith('.md') ? active.current : ''))
  const query = $derived(book.query.trim())
  // svelte-ignore state_referenced_locally
  const meaning = semanticResults(app)
  const videos = $derived(book.tab === 'Ролики')
  const folders = $derived(book.folders.split('\n').map(f => f.trim().replace(/^\/+|\/+$/g, '')).filter(Boolean))
  let archives = $state(false)
  let category = $state('')
  let linkedConclusions = $state(false)
  let expanded = $state<string[]>([])
  let visible = $state(false)
  const selection = $derived.by(() => {
    if (!book.semantic || !visible) return undefined
    void index.current
    const files = videos ? archive(app, folders.length ? folders : ['Done']) : app.metadata.notes()
    return JSON.stringify(archives ? files : files.filter(file => !backup(file)))
  })
  const phrase = $derived(query || (book.cursor.file === script ? book.cursor.text : ''))
  $effect(() => {
    const observer = new IntersectionObserver(([entry]) => visible = entry.isIntersecting)
    observer.observe(root)
    return () => observer.disconnect()
  })

  // Keep the search stable while the author edits prose without changing links.
  const key = $derived.by(() => {
    void index.current
    return visible && script && !book.semantic && !book.local ? JSON.stringify(context(app, script, query, archives)) : ''
  })
  let sources = $state.raw<string[]>([])
  let rows = $state.raw<Passage[]>([])
  let processed = $state(0)
  let missing = $state(0)
  let busy = $state(false)
  let failed = $state(false)
  let retry = $state(0)
  $effect(() => {
    void retry
    if (!visible || !book.semantic || !script) return
    return meaning.request(phrase, script, selection ? JSON.parse(selection) : undefined)
  })

  $effect(() => {
    void retry
    const id = key
    rows = []
    sources = []
    processed = missing = 0
    failed = false
    busy = !!id
    if (!id) return
    const ctx: ReturnType<typeof context> = JSON.parse(id)
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      try {
        const files = await candidates(app, ctx, signal)
        signal.throwIfAborted()
        sources = files
        for (let i=0; i<files.length; i+=pageSize) {
          const batch = files.slice(i,i+pageSize)
          const result = await collect(app, ctx, batch, signal)
          signal.throwIfAborted()
          rows = [...rows, ...result.rows]
          processed += batch.length
          missing += result.missing
        }
      } catch {
        if (!signal.aborted) failed = true
      } finally {
        if (!signal.aborted) busy = false
      }
    }
    const timer = setTimeout(() => void load(), 280)
    return () => { clearTimeout(timer); controller.abort() }
  })

  const scriptText = $derived.by(() => {
    void index.current
    void processed
    if (!visible || !script) return undefined
    if (script === active.current && app.workspace.activeEditor) return app.workspace.activeEditor.state.doc.toString()
    return app.metadata.text(script)
  })
  const passages = $derived.by(() => {
    if (book.local && !book.semantic && scriptText !== undefined) return extract(script, scriptText, null, true)
    if (scriptText === undefined || !key) return rows
    const ctx: ReturnType<typeof context> = JSON.parse(key)
    const own = ctx.subject === script
    const here = extract(script, scriptText, own ? null : matcher(ctx.names), own)
    return [...here, ...rows.filter(r => r.file !== script)]
  })
  $effect(() => {
    if (visible && script && book.local && !book.semantic && scriptText === undefined) {
      let alive = true
      void app.metadata.read(script).then(() => { if (alive) processed = 1 })
      return () => { alive = false }
    }
  })
  const cards = $derived((book.cards[script] ?? []).filter(card => !book.local || book.semantic || card.file === script))
  const entries = $derived.by(():Card[] => {
    const overrides = cards.filter(card=>card.manualStatus)
    if (!overrides.length) return passages
    const list:Card[] = passages.map(row=>{
      const saved = overrides.find(c=>same(c,row))
      return saved ? {...row,manualStatus:saved.manualStatus,status:saved.manualStatus} : row
    })
    for (const card of overrides) {
      if (!list.some(r=>same(r,card)) && app.vault.get(card.file) && app.metadata.text(card.file)?.includes(card.text))
        list.push({...card,status:card.manualStatus})
    }
    return list
  })
  const details = $derived.by(() => {
    const list = cards.filter(c => c.saved)
    for (const row of entries) {
      if (row.file !== script && !query && primary.length && !primary.includes(row.file)) continue
      if (row.file !== script && !query && row.detail && /(?:^|,)\s*(?:video|script)\s*(?:,|$)/i.test(String(app.metadata.get(row.file)?.frontmatter?.tags ?? ''))) continue
      if (!row.detail || list.some(c => same(c, row))) continue
      list.push({ ...cards.find(c => same(c, row)), ...row })
    }
    return list
  })
  const used = (row: Card) => isUsed(row,script,scriptText ?? '')
  const sections = $derived.by(() => {
    void index.current
    return scenes(app.metadata.get(script)?.headings ?? [])
  })
  let status = $state<Status>('todo')
  let section = $state('*')
  let detailQuery = $state('')
  function resetDetails() {
    status = 'todo'
    section = '*'
    detailQuery = ''
  }
  $effect(() => {
    void script
    void book.detailReset
    resetDetails()
  })
  const plan = $derived(organize(details, script, sections, used))
  const remaining = $derived(details.length - plan.done)
  const filtered = $derived(plan.filter(status, section, detailQuery))
  $effect(() => {
    if (section !== '*' && !plan.counts.has(section) && !busy) section = '*'
  })
  let side = $state<Side | 'Все'>('Все')
  const primary = $derived(key ? JSON.parse(key).primary as string[] : [])
  const args = $derived.by((): Card[] => {
    const list = cards.filter(c => c.argument && !entries.some(row=>same(c,row) && row.status && row.status !== 'Актуальная версия'))
    return distinct([...list, ...entries.filter(r => !r.status && r.side && (!primary.length || r.file === script || primary.includes(r.file) || r.mention)
      && !list.some(c => same(c, r)))])
  })
  let broader = $state(false)
  const ranked = $derived.by(() => {
    const hits = meaning.answer?.matches ?? []
    return rerank(hits, phrase, new Set(app.metadata.resolvedLinks.get(script)?.keys()), videos ? 0.8 : 0.75)
  })
  const groups = $derived(grouped(entries.filter(r => !r.status && (r.fact || (r.file !== script && !r.side && !r.year && !r.detail && !r.kind))), query, primary))
  const overview = $derived(summary(entries, args, details.filter(row => !used(row)), groups.map(g => g.items[0]), primary, script, linkedConclusions))
  const digest = $derived([...overview].flatMap(([label,rows]) =>
    (category ? category === label ? rows : [] : rows.slice(0,1)).map(row => ({label,row}))))
  $effect(() => {
    void category
    limit = 30
    scroll?.scrollTo(0,0)
  })
  const sizes = $derived(new Map(groups.map(g => [g.file,g.items.length])))
  let allRelated = $state(false)
  const related = $derived(primary.filter(file => archives || !backup(file)).filter(file => !!app.vault.get(file)))
  // E5 scores are rankings, not probabilities. Let the reader expand the long tail.
  const close = $derived(ranked.filter(hit => hit.score >= (videos ? 0.8 : 0.75)))
  const results = $derived.by((): Card[] => {
    switch (book.tab) {
      case 'Обзор': return digest.map(item => item.row)
      case 'По смыслу':
      case 'Ролики': return broader ? ranked : close
      case 'Упоминания': return entries.filter(r => r.mention)
      case 'Аргументы': return args.filter(c => side === 'Все' || (c.argument ?? c.side) === side)
      case 'Хронология': return entries.filter(r => r.year).sort((a,b) => (parseInt(a.year!) || Infinity) - (parseInt(b.year!) || Infinity))
      case 'Детали': return filtered.map(item => item.row)
      default: return groups.flatMap(g => expanded.includes(g.file) ? g.items : g.items.slice(0,1))
    }
  })
  let limit = $state(30)
  let scroll = $state<HTMLElement>()
  $effect(() => {
    void book.tab
    void script
    void book.local
    void linkedConclusions
    void archives
    void phrase
    void status
    void section
    void detailQuery
    void side
    allRelated = false
    category = ''
    expanded = []
    broader = false
    limit = 30
    scroll?.scrollTo(0, 0)
  })
  function jump(row: Passage) {
    if (!app.vault.get(row.file)) return app.notice('Источник больше не найден')
    if (row.file !== script) book.pinned = script
    const text = app.metadata.text(row.file)
    const at = row.text ? text?.indexOf(row.text) : undefined
    const line = text && at !== undefined && at >= 0 && text.indexOf(row.text, at + 1) < 0
      ? text.slice(0, at).split('\n').length - 1 : row.line
    app.workspace.openFile(row.file, { line, newTab: row.file !== active.current })
  }
  function insert(row: Card) {
    const editor = app.workspace.activeEditor
    if (!editor || editor.state.readOnly || app.workspace.active?.path !== script) return app.notice('Откройте сценарий в режиме редактирования')
    const anchor = editor.state.selection.main.head
    const link = row.file === script ? '' : ' [[' + app.metadata.linkText(row.file, script) + ']]'
    const insert = row.text + link
    editor.dispatch({ changes: { from: anchor, insert }, selection: { anchor: anchor + insert.length }, scrollIntoView: true })
    editor.focus()
  }
</script>

<div class="research" bind:this={root}>
  {#if script}
    <header>
      <div class="line">
        <button class="name" title={script} onclick={() => app.workspace.openFile(script)}>{title(script)}</button>
        <button class:on={!!book.pinned} onclick={() => book.togglePin()}>{book.pinned ? 'Открепить' : 'Закрепить'}</button>
      </div>
      {#if book.tab === 'Детали'}
        <input type="search" aria-label="Поиск по деталям" placeholder="Текст, источник или сцена" bind:value={detailQuery}/>
      {:else if !book.local || book.semantic}
      <div class="line" class:writing={book.semantic}>
        {#if book.semantic}
          <textarea aria-label="Тема исследования" rows="2" placeholder="Запрос или абзац у курсора" maxlength="700" bind:value={book.query} oninput={event => { if (!event.currentTarget.value) book.capture() }}></textarea>
          {#if query}<button title="Вернуться к тексту у курсора" onclick={() => { book.query = ''; book.capture() }}>Сбросить</button>{/if}
        {:else}
          <input type="search" aria-label="Тема исследования" placeholder="Тема или имя персонажа" maxlength="100" bind:value={book.query}/>
        {/if}
        <button title="Искать выделенный текст" onclick={() => book.searchSelection()}>Из текста</button>
      </div>
      {/if}
      {#if book.pinned && active.current !== script}
        <button class="more" onclick={() => book.saveSelection()}>+ Выделение в детали сценария</button>
      {/if}
      <nav>
        {#each tabs as tab}
          <button class:on={book.tab === tab} aria-pressed={book.tab === tab} onclick={() => book.show(tab)}>{tab}{tab === 'Детали' && remaining ? ' · ' + remaining : ''}</button>
        {/each}
      </nav>
      {#if active.current === script}
        <div class="line desk-actions">
          <button onclick={() => app.commands.run('research:check')}>Проверка</button>
          <button onclick={() => app.commands.run('research:compare')}>Версии</button>
          <button onclick={() => app.commands.run('research:board')}>Доска</button>
        </div>
      {/if}
      <div class="actions">
        {#if !book.semantic && book.tab !== 'Упоминания'}
          <label><input type="checkbox" bind:checked={book.local}/> Только эта заметка</label>
        {/if}
        {#if !book.local || book.semantic}
          <label title="Также включить резервные копии, папки «Память ИИ» и «Примеры FlintNotes»"><input type="checkbox" bind:checked={archives}/> Включить архивы</label>
        {/if}
      </div>
      {#if book.tab === 'Обзор' && !book.local}
        <label><input type="checkbox" bind:checked={linkedConclusions}/> Выводы из связанных заметок</label>
      {/if}
      {#if book.semantic}
        {#if videos}<div class="scope" title="Папки и заметки со ссылкой на одноимённую базу. Черновики пропускаются.">Архив · {folders.join(', ') || 'Done'}</div>{/if}
        {#if !query}<div class="context" title={phrase}>{phrase || 'Поставьте курсор в абзац или введите запрос'}</div>{/if}
      {:else if book.tab === 'Аргументы'}
        <div class="line">
          {#each ['Все', 'За', 'Против'] as option}
            <button class:on={side === option} onclick={() => side = option as typeof side}>{option} · {args.filter(c => option === 'Все' || (c.argument ?? c.side) === option).length}</button>
          {/each}
        </div>
      {:else if book.tab === 'Детали'}
        <div class="line filters">
          <select aria-label="Статус деталей" bind:value={status}>
            <option value="todo">Осталось · {remaining}</option>
            <option value="done">Использовано · {plan.done}</option>
            <option value="all">Все · {details.length}</option>
          </select>
          <select aria-label="Фильтр по сцене" bind:value={section}>
            <option value="*">Все сцены</option>
            {#each sections as scene}
              {#if plan.counts.has(scene.key)}<option value={scene.key}>{scene.label} · {plan.counts.get(scene.key)}</option>{/if}
            {/each}
            {#if plan.counts.has('')}<option value="">Без сцены · {plan.counts.get('')}</option>{/if}
          </select>
        </div>
        {#if status !== 'todo' || section !== '*' || detailQuery}
          <button onclick={resetDetails}>Сбросить фильтры</button>
        {/if}
      {/if}
    </header>
    <div class="results" bind:this={scroll}>
      <div class="line info">
        {#if book.semantic}
          <span>{#if meaning.loading}Ищу по смыслу…{:else if meaning.answer && !meaning.error}
            {plural(meaning.answer.notes, ['заметка','заметки','заметок'])} · {meaning.answer.ready < meaning.answer.total ? 'Индекс ' + meaning.answer.ready + ' из ' + meaning.answer.total : plural(meaning.answer.total, ['фрагмент','фрагмента','фрагментов'])}
          {:else}Локальный поиск{/if}</span>
        {:else if book.tab === 'Детали'}
          <span>Найдено · {results.length} из {details.length}</span>
        {:else if book.local}<span>В заметке · {results.length}</span>
        {:else}
          <span>{busy ? 'Ищу… ' + processed + ' из ' + sources.length : 'Проверено заметок · ' + processed}{book.tab === 'Факты' ? ' · Источников ' + groups.length : book.tab === 'Обзор' ? '' : ' · Строк ' + results.length}</span>
        {/if}
        <button title="Обновить результаты" onclick={() => retry++}>Обновить</button>
      </div>
      {#if book.semantic && meaning.error}<p role="alert">{meaning.error}</p>{/if}
      {#if failed || missing}<p role="alert">{failed ? 'Поиск недоступен.' : 'Не удалось прочитать заметок · ' + missing} Попробуйте обновить.</p>{/if}
      {#if book.tab === 'Обзор' && category}
        <button class="more" onclick={() => category = ''}>Вернуться к обзору</button>
      {:else if book.tab === 'Обзор' && related.length}
        <section>
          <b>Связанные материалы</b>
          {#each related.slice(0,allRelated ? related.length : 3) as file}
            <button title={file} onclick={() => jump({file,line:0,text:''})}>{title(file)}</button>
          {/each}
          {#if related.length > 3}
            <button class="toggle" onclick={() => allRelated = !allRelated}>{allRelated ? 'Свернуть' : 'Ещё · ' + (related.length - 3)}</button>
          {/if}
        </section>
      {/if}
      {#each results.slice(0, limit) as row, position (book.tab === 'Детали' ? JSON.stringify([row.file,row.text]) : position)}
        {@const card = cards.find(c => same(c, row))}
        {@const label = book.tab === 'Обзор' ? digest[position].label : ''}
        {@const body = book.semantic ? row.text : preview(row.status ? row.text : label === 'Ограничения' && row.limit ? row.limit : label && row.supports ? row.supports : row.text)}
        {#if book.tab === 'Обзор' && digest[position].label !== digest[position-1]?.label}
          <div class="line heading">
            <h4 data-status={row.status}>{label}</h4>
            {#if !category && (overview.get(label)?.length ?? 0) > 1}
              <button onclick={() => category = label}>Все · {overview.get(label)?.length}</button>
            {/if}
          </div>
          {#if row.status}<div class="explanation">{explanations[row.status]}</div>{/if}
        {/if}
        <article>
          <div class="line">
            {#if row.year}<b>{row.year}</b>{/if}
            {#if card?.argument || row.side}<b>{card?.argument ?? row.side}</b>{/if}
            <button class="name source" title={row.file} onclick={() => jump(row)}>{title(row.file)} · {row.line + 1}</button>
          </div>
          {#if videos && position < close.length}
            {@const label = compare(phrase, row.text)}
            <small class:check={label !== 'Близкая тема'}>{label}</small>
          {/if}
          {#if book.tab === 'Факты' && !row.fact}<small>Выдержка из заметки</small>{/if}
          {#if row.counterpart}
            {@const other = row.counterpart}
            <button class="pair" onclick={()=>jump(other)}><b>{title(other.file)} · {other.line+1}</b>{preview(other.text)}</button>
          {:else if row.status === 'Противоречия'}
            {@const ref = row.text.match(/\[\[([^|#\]]+)/)?.[1]?.replace(/\\$/, '')}
            {@const dest = ref && app.metadata.resolve(ref,row.file)}
            {#if dest?.endsWith('.md')}<button class="source" onclick={()=>jump({file:dest,line:0,text:''})}>Сверить с «{title(dest)}» ↗</button>{/if}
          {/if}
          {#if !label && row.kind}<small class="check">{row.kind}</small>{/if}
          {#if row.evidence}<small class="check">{evidenceLabels[row.evidence]}</small>{/if}
          {#if row.section && (row.status || row.inferred || row.kind || row.fact || row.detail)}
            <small class="origin">{row.section}</small>
          {/if}
          {#if body.length > 230}
            {#key row.file + row.line + row.text}
              <details><summary class="body">{body.slice(0,210)}… <b>Раскрыть</b></summary><div class="body">{body}</div></details>
            {/key}
          {:else}
            <div class="body">{body}</div>
          {/if}
          {#if book.tab === 'Детали' && (sections.length || filtered[position].missing)}
            {@const item = filtered[position]}
            <div class="line assignment">
              <select aria-label="Сцена для детали" value={item.scene?.key ?? ''} onchange={e => {
                const scene = e.currentTarget.value
                book.update(script, row, { scene, saved: row.file !== script || row.saved })
              }}>
                <option value="">Без сцены</option>
                {#each sections as scene}
                  <option value={scene.key}>{scene.label}</option>
                {/each}
              </select>
              {#if item.scene}
                <button onclick={() => app.workspace.openFile(script, {line:item.scene!.line})}>К сцене</button>
              {/if}
            </div>
            {#if item.missing}<small class="check">Заголовок изменился или удалён. Выбери сцену заново.</small>{/if}
          {/if}
          <div class="actions">
            {#if book.tab === 'Детали'}
              <label><input type="checkbox" checked={used(row)} onchange={() => book.update(script, row, { used: !used(row) })}/> Использовано</label>
            {/if}
            {#if !row.detail || (row.file !== script && card?.saved)}
              <button class:on={card?.saved} onclick={() => book.update(script, row, { saved: !card?.saved, scene: card?.saved ? undefined : card?.scene })}>{card?.saved ? 'Убрать из деталей' : '+ Деталь'}</button>
            {/if}
            {#if book.tab !== 'Детали' && !row.status}
              {#each ['За', 'Против'] as vote}
                <button class:on={card?.argument === vote} onclick={() => book.update(script, row, { argument: card?.argument === vote ? undefined : vote as Side })}>{vote}</button>
              {/each}
            {/if}
            {#if active.current === script && row.file !== script}
              <button title="Вставить текст со ссылкой в позицию курсора" onclick={() => insert(row)}>Вставить</button>
            {/if}
          </div>
          {#if (book.tab === 'Обзор' || book.tab === 'Факты') && !row.counterpart && !row.detail}
            <select class="verdict" aria-label="Статус вывода" title="Сохраняется для текущего исследования" value={card?.manualStatus ?? ''} onchange={event=>{
              const manualStatus = event.currentTarget.value as Conclusion | ''
              book.update(script,row,{manualStatus:manualStatus || undefined})
              category = ''
            }}>
              <option value="">{card?.manualStatus ? 'Вернуть автоопределение' : 'Статус · авто'}</option>
              {#each statuses as value}<option value={value}>{value}</option>{/each}
            </select>
          {/if}
          {#if book.tab === 'Факты' && row.file !== results[position-1]?.file && (sizes.get(row.file) ?? 0) > 1}
            <button class="more" onclick={() => expanded = expanded.includes(row.file) ? expanded.filter(f => f !== row.file) : [...expanded,row.file]}>
              {expanded.includes(row.file) ? 'Свернуть источник' : 'Ещё из заметки · ' + (sizes.get(row.file)! - 1)}
            </button>
          {/if}
        </article>
      {:else}
        {#if book.semantic}
          {#if !meaning.loading && !meaning.error && phrase}
            <p>{!meaning.answer?.notes && videos ? 'В архиве нет других заметок. Укажите папки в настройках «Исследования».' : meaning.answer?.total ? (meaning.answer.ready < meaning.answer.total ? 'Ищу близкие фрагменты…' : 'Близких совпадений не найдено.') : 'Для сравнения пока нет текста.'}</p>
          {/if}
        {:else if !busy && book.tab === 'Детали' && (detailQuery || status !== 'todo' || section !== '*')}
          <p>Подходящих деталей нет. Измени фильтры или запрос.</p>
        {:else if !busy && book.tab !== 'Ролики' && book.tab !== 'По смыслу'}
          <p>{({
            'Обзор': 'Введи тему или добавь ссылку на материал. Сюда попадут доводы, вопросы и детали из заметок.',
            'Факты': 'Добавьте ссылку на источник или строку «Факт: …». Здесь появятся также выдержки из связанных заметок.',
            'Упоминания': 'Совпадений без ссылки пока нет. Поиск учитывает название и псевдонимы. Можно ввести другую фразу.',
            'Аргументы': 'Отметьте выдержку кнопкой «За» или «Против». Подойдут также строки «За: …» и «Против: …».',
            'Хронология': 'Добавьте строку «Событие: 1983 — …» или раздел «Хронология» со списком событий.',
            'Детали': details.length ? 'Все детали использованы.' : 'Нажмите «+ Деталь» на выдержке или добавьте строку «Деталь: …».',
          })[book.tab]}</p>
          {#if book.tab === 'Детали' && plan.done}
            <button class="more" onclick={() => status = 'done'}>Показать использованные</button>
          {/if}
        {/if}
      {/each}
      {#if book.semantic && ranked.length > close.length}
        <button class="more" onclick={() => broader = !broader}>{broader ? 'Скрыть менее похожие' : 'Менее похожие · ' + (ranked.length - close.length)}</button>
      {/if}
      {#if results.length > limit}<button class="more" onclick={() => limit += 30}>Ещё строки · {results.length - limit}</button>{/if}
    </div>
  {:else}
    <p>Откройте сценарий или заметку с теорией.</p>
  {/if}
</div>

<style>
  .research { display:flex; flex-direction:column; flex:1; min-height:0; font-size:13px; overflow:auto }
  header,.results { padding:8px 10px }
  header,article { border-bottom:1px solid var(--border) }
  header { display:grid; gap:8px; min-width:0 }
  .results { overflow-y:auto; flex:1; min-height:100px }
  .line,nav,.actions,label { display:flex; align-items:center; gap:4px }
  nav,.actions { flex-wrap:wrap }
  .line { justify-content:space-between }
  small,button,label,.info { color:var(--text-muted); font-size:12px }
  button { padding:4px 6px; border-radius:var(--radius-m); white-space:nowrap }
  button:hover,.on { color:var(--accent); background:var(--bg-hover) }
  .on { background:color-mix(in srgb,var(--accent) 13%,transparent) }
  .name { flex:1; text-align:left; overflow:hidden; text-overflow:ellipsis; font-size:13px; font-weight:600; color:var(--text) }
  .source,b,.more { font-size:12px; color:var(--accent) }
  .desk-actions { border-top:1px solid var(--border);padding-top:5px;flex-wrap:wrap }
  .desk-actions button {color:var(--accent)}
  select { min-width:0; flex:1; color:var(--text); background:var(--bg); border:1px solid var(--border); border-radius:var(--radius-m); padding:5px 2px; font-size:12px; text-overflow:ellipsis }
  .assignment { margin:4px 5px }
  .assignment button { color:var(--accent) }
  .filters { min-width:0 }
  header > input { width:100%; box-sizing:border-box }
  .writing { flex-wrap:wrap }
  .writing textarea { flex-basis:100%; width:100%; resize:vertical; font:inherit; line-height:1.4 }
  input[type=search],textarea { flex:1; min-width:0; padding:6px; border:1px solid var(--border); border-radius:var(--radius-m); background:var(--bg); color:var(--text) }
  article { padding:9px 0 }
  .context { color:var(--text-muted); padding:3px 8px; border-left:2px solid var(--accent); display:-webkit-box; line-clamp:3; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; overflow-wrap:anywhere }
  .scope,small { padding:0 6px; font-size:12px }
  .check { color:var(--accent); font-weight:600 }
  section button.toggle {color:var(--accent)}
  section { display:grid; gap:3px; margin:4px 6px 12px; min-width:0 }
  section button { color:var(--text); white-space:normal; overflow-wrap:anywhere; text-align:left; background:var(--bg-alt) }
  .origin { display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap }
  .verdict { font-size:12px; color:var(--text-muted); max-width:100%; margin:0 4px; background:var(--bg); padding:3px; border:none }
  .pair {display:grid;gap:4px;width:100%;white-space:normal;text-align:left;background:var(--bg-alt);overflow-wrap:anywhere}
  .explanation {font-size:12px;line-height:1.45;color:var(--text-muted);margin:2px 6px}
  h4[data-status='Актуальная версия'] {color:light-dark(#217156,#7dd4b6)}
  h4[data-status='Опровергнуто'],h4[data-status='Противоречия'] {color:light-dark(#aa3541,#ff9797)}
  h4[data-status='Спорное'] {color:light-dark(#975800,#efc37a)}
  h4[data-status='Устарело'] {color:var(--text-muted)}
  .heading {margin-top:8px}
  h4 { margin:0 6px;color:var(--accent);font-size:14px }
  summary { cursor:pointer }
  details[open] summary.body {font-size:0}
  details[open] summary b {font-size:0}
  details[open] summary::after {content:"Свернуть";font-size:12px;color:var(--accent)}
  .body { white-space:pre-wrap }
  .body,p { line-height:1.55; overflow-wrap:anywhere; margin:4px 6px 7px; user-select:text }
  p { color:var(--text-muted); margin:12px }
  .more { width:100%; padding:8px; background:var(--bg-hover) }
</style>
