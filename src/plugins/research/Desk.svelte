<script lang="ts">
  import { onMount } from 'svelte'
  import { path, plural, type App } from '../../api'
  import Board from './Board.svelte'
  import { type Passage } from './extract'
  import { clean, modes, review, versions, differences, type Mode } from './review'

  let { app, file, text, initial, onclose }: {
    app: App; file: string; text: string; initial: Mode; onclose: () => void
  } = $props()
  const title = (name: string) => path.stripExt(path.basename(name))
  let dialog: HTMLDialogElement
  onMount(() => dialog.showModal())
  // svelte-ignore state_referenced_locally
  let mode = $state<Mode>(initial)
  const report = $derived(review(file,text,target => app.metadata.resolve(target,file)))
  const timelines = $derived(versions(report.rows))
  let left = $state(0), right = $state(1)
  let changed = $state(false)
  const columns = $derived([timelines[left], timelines[right]])
  let highlight = $state('')
  function jump(row: Passage) {
    if (!app.vault.get(row.file)) return app.notice('Не удалось найти исходную заметку')
    dialog.close()
    app.workspace.openFile(row.file, { line: row.line, newTab: true })
  }
</script>

<dialog bind:this={dialog} {onclose} aria-label="Разбор сценария" class="research-desk">
  <header>
    <div><small>Разбор сценария</small><h2>{title(file)}</h2></div>
    <button class="dismiss" aria-label="Закрыть" onclick={() => dialog.close()}>×</button>
  </header>
  <nav>
    {#each Object.entries(modes) as [id,label]}
      <button class:on={mode === id} onclick={() => mode = id as Mode}>{label}</button>
    {/each}
  </nav>
  {#if mode === 'board'}
    <Board {app} {file} rows={report.rows} {jump}/>
  {:else if mode === 'check'}
    <div class="scroll">
      <h3>{report.warnings.length ? plural(report.warnings.length, ['вопрос к тексту','вопроса к тексту','вопросов к тексту']) : 'По разметке замечаний нет'}</h3>
      <p>Проверено утверждений со специальной пометкой · {report.claims}. Нажми замечание, чтобы перейти к строке.</p>
      {#each report.warnings as issue}
        <section>
          <button class="issue" onclick={() => jump(issue.row)}>
            <b>{issue.label}</b>
            <span>{clean(issue.row.text)}</span>
            <small>{issue.hint} · {title(issue.row.file)}, строка {issue.row.line+1}</small>
          </button>
        </section>
      {/each}
      <details open={!report.claims}>
        <summary>Какие строки проверяются?</summary>
        <p>Начни строку с «Тезис:», «За:» или «Факт:». Рядом поставь ссылку на заметку или сайт. Под «Против:» добавь «Ответ:». Для предположений используй «Гипотеза:». Проверка замечает пропуски и отдельные категоричные слова. Достоверность источника проверь сам.</p>
      </details>
    </div>
  {:else}
    {#if timelines.length >= 2}
      <label><input type="checkbox" bind:checked={changed}/> Только различия</label>
      <p>События идут в порядке записи. Нажми название, чтобы найти ту же строку в другой версии.</p>
      <div class="columns scroll">
        {#each columns as col, i}
          {@const diff = differences(col,columns[1-i])}
          <div class="version">
            <select aria-label={i ? 'Вторая версия' : 'Первая версия'} value={i ? right : left} onchange={e => {
              if (i) right = Number(e.currentTarget.value)
              else left = Number(e.currentTarget.value)
            }}>
              {#each timelines as timeline, n}
                <option value={n} disabled={n === (i ? left : right)}>{timeline.title}</option>
              {/each}
            </select>
            {#each col.events as event, j}
              {#if !changed || diff[j]}
                <section class:highlight={highlight === event.key}>
                  <button class="issue" onclick={() => highlight = event.key}>
                    <small>{j+1} · {event.when}</small>
                    <strong>{event.name}</strong>
                    {#if diff[j]}<b>{diff[j]}</b>{/if}
                  </button>
                  <button class="goto" title="Открыть в тексте" onclick={() => jump(event.row)}>Стр. {event.row.line+1}</button>
                </section>
              {/if}
            {/each}
            {#if changed && !diff.some(Boolean)}<p>Здесь отличий нет.</p>{/if}
          </div>
        {/each}
      </div>
    {:else if timelines.length === 1}
      {@const sorted = [...timelines[0].events].sort((a,b) => (parseInt(a.when.match(/\d{4}/)?.[0] ?? '') || Infinity) - (parseInt(b.when.match(/\d{4}/)?.[0] ?? '') || Infinity))}
      <p>{timelines[0].title} · события по годам, без года — в конце. Вторая версия с теми же названиями событий откроет сравнение.</p>
      <div class="scroll">
        {#each sorted as event}
          <section>
            <button class="issue" onclick={() => jump(event.row)}>
              <small>{event.when}</small>
              <strong>{event.name}</strong>
            </button>
            <button class="goto" title="Открыть в тексте" onclick={() => jump(event.row)}>Стр. {event.row.line+1}</button>
          </section>
        {/each}
      </div>
    {:else}
      <div class="scroll">
        <h3>Добавь в заметку две версии</h3>
        <p>Используй одинаковые названия для одних и тех же событий. Меняй дату перед тире или порядок строк. Если год неизвестен, можно написать «До открытия».</p>
        <pre>## Версия 1
- Событие: 1983 — Открытие
- Событие: После открытия — Первая смена

## Версия 2
- Событие: 1985 — Открытие
- Событие: После открытия — Первая смена</pre>
      </div>
    {/if}
  {/if}
</dialog>

<style>
  .research-desk {width:min(1020px,96vw);height:min(820px,94dvh);max-width:96vw;max-height:94dvh;padding:20px;overflow:auto;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:16px}
  .research-desk[open] {display:flex;flex-direction:column}
  header,section,nav {display:flex;align-items:center;gap:8px}
  header {justify-content:space-between}
  h2,h3 {margin:4px 0;overflow-wrap:anywhere}
  nav {padding:12px 0;border-bottom:1px solid var(--border);margin-bottom:14px;flex-wrap:wrap}
  button,select {background:var(--bg-alt);color:var(--text);padding:8px 12px;border-radius:8px;font-size:14px}
  button:hover,.on {background:var(--bg-hover);color:var(--accent)}
  .dismiss {font-size:20px}
  .scroll {overflow:auto;min-height:160px}
  p,small,summary {font-size:13px;color:var(--text-muted);line-height:1.55}
  b {color:var(--accent);font-size:13px}
  section {border:1px solid var(--border);border-radius:10px;margin-bottom:10px;padding:4px;flex-wrap:wrap}
  section.highlight {border-color:var(--accent);background:var(--selection-over)}
  .issue {flex:1;display:grid;gap:6px;min-width:0;background:transparent;text-align:left;overflow-wrap:anywhere;line-height:1.5}
  .issue:hover {background:var(--bg-hover);color:var(--text)}
  .goto {font-size:12px;color:var(--text-muted)}
  .columns {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
  .version {min-width:0}
  select {width:100%;margin-bottom:12px;text-overflow:ellipsis}
  pre {padding:16px;white-space:pre-wrap;user-select:text;background:var(--bg-alt)}
  summary {cursor:pointer}
  @media(max-width:600px){.research-desk {padding:10px}.columns{gap:5px}.issue,button,select{padding:5px;font-size:12px}.version section{display:block}.issue{width:100%}}
</style>
