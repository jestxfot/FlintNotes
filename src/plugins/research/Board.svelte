<script lang="ts">
  import { type App } from '../../api'
  import type { Passage } from './extract'
  import { clean, type Jump } from './review'
  import { path } from '../../api'

  let { app, file, rows, jump }: { app: App; file: string; rows: Passage[]; jump: Jump } = $props()
  const title = (name: string) => path.stripExt(path.basename(name))
  type Node = { key: string; row: Passage; kind: string; label: string }
  type Point = { x: number; y: number }
  type Link = [string, string]
  type Layout = { positions: Record<string, Point>; links: Link[] }
  const storeKey = $derived('research-board:' + file)
  // svelte-ignore state_referenced_locally
  let layout = $state<Layout>(structuredClone(app.state.get(storeKey, {positions: {}, links: []})))
  let selected = $state('root')
  let linking = $state('')
  let search = $state('')
  const nodes = $derived.by(() => {
    const thesis = rows.find(row => /^тезис\s*:/i.test(row.text))
    const result: Node[] = [{key:'root', kind:thesis ? 'Тезис' : 'Заметка', row:thesis ?? {file, line:0, text:title(file)}, label:thesis ? clean(thesis.text) : title(file)}]
    const seen = new Set<string>()
    const add = (row: Passage, kind: string) => {
      // A struck line is a position the author gave up: it stays in the text, not on the board.
      if (/^~~/.test(row.text)) return
      const key = JSON.stringify([row.file, row.text])
      if (seen.has(key)) return
      seen.add(key)
      result.push({key, row, kind, label:clean(row.text)})
    }
    for (const row of rows) {
      if (row === thesis) continue
      const kind = row.side || (row.fact ? 'Факт' : row.year ? 'Событие' : row.detail ? 'Деталь' : row.text.match(/^(персонаж|тезис|гипотеза)\s*:/i)?.[1])
      if (kind) add(row,kind)
    }
    for (const ref of app.metadata.get(file)?.links ?? []) {
      const target = app.metadata.resolve(ref.target, file)
      if (!target?.endsWith('.md') || target === file) continue
      add({file:target,line:0,text:title(target)}, 'Источник')
    }
    return result
  })
  const focus = $derived(nodes.find(n => n.key === selected) ?? nodes[0])
  const displayed = $derived(nodes.filter(n => n.key === 'root' || n.key === linking || (n.label+' '+n.kind).toLowerCase().includes(search.trim().toLowerCase())))
  const spots = $derived.by(() => {
    const points = new Map<string,Point>()
    let left = 0, right = 0
    for (const node of displayed) {
      const first = node.kind === 'За' || (node.kind !== 'Против' && left <= right)
      const place = node.key === 'root' ? {x:270,y:110} : first ? {x:18,y:18+left++*138} : {x:522,y:18+right++*138}
      points.set(node.key, layout.positions[node.key] ?? place)
    }
    return points
  })
  const width = $derived(Math.max(758,...Array.from(spots.values(), p => p.x+230)))
  const height = $derived(Math.max(300,...Array.from(spots.values(), p => p.y+135)))
  const edges = $derived.by(() => {
    const links: Link[] = []
    for (const node of displayed.slice(1)) {
      links.push(['root', node.key])
      const targets = app.metadata.get(file)?.links.filter(ref => node.row.file === file && ref.line === node.row.line) ?? []
      for (const ref of targets) {
        const path = app.metadata.resolve(ref.target, file)
        const dest = displayed.find(n => n.kind === 'Источник' && n.row.file === path)
        if (dest) links.push([node.key, dest.key])
      }
    }
    return [...links, ...layout.links].filter(([a,b]) => spots.has(a) && spots.has(b))
  })
  const store = () => app.state.set(storeKey, $state.snapshot(layout))
  let drag: { id: string; x: number; y: number; start: Point } | undefined
  let moved = false
  function select(key: string) {
    if (linking && linking !== key) {
      const a = linking
      const existing = layout.links.find(pair => pair.includes(a) && pair.includes(key))
      if (existing) layout.links = layout.links.filter(pair => pair !== existing)
      else layout.links.push([a,key])
      store()
    }
    linking = ''
    selected = key
  }
  function move(event: PointerEvent) {
    if (!drag) return
    const dx = event.clientX-drag.x, dy = event.clientY-drag.y
    if (!moved && Math.abs(dx)+Math.abs(dy) < 5) return
    moved = true
    layout.positions[drag.id] = { x: Math.max(6,drag.start.x+dx), y: Math.max(6,drag.start.y+dy) }
  }
  function finish() {
    if (moved) store()
    drag = undefined
  }
</script>

<div class="tools">
  <input type="search" aria-label="Поиск по доске" placeholder="Найти карточку" bind:value={search}/>
  <button onclick={() => { layout.positions = {}; store() }}>Выровнять</button>
  <button class:accent={linking} onclick={() => linking = linking ? '' : focus.key}>{linking ? 'Отменить связь' : 'Связать с другой карточкой'}</button>
</div>
<p>{linking ? 'Нажми вторую карточку. Повторный выбор пары удалит добавленную связь.' : 'Перетаскивай карточки. Нажми карточку, чтобы прочитать её целиком.'}</p>
<div class="canvas">
  <div class="paper" style:width="{width}px" style:height="{height}px">
    <svg {width} {height} aria-hidden="true">
      {#each edges as [a,b]}
        {@const start = spots.get(a)!}
        {@const end = spots.get(b)!}
        <line x1={start.x+108} y1={start.y+53} x2={end.x+108} y2={end.y+53} class:lit={selected === a || selected === b} class:manual={layout.links.some(pair => pair.includes(a) && pair.includes(b))}/>
      {/each}
    </svg>
    {#each displayed as node (node.key)}
      {@const pos = spots.get(node.key)!}
      <button class="node" class:chosen={selected === node.key} data-kind={node.kind} style:left="{pos.x}px" style:top="{pos.y}px"
        onpointerdown={e => {
          moved = false
          drag = { id:node.key,x:e.clientX,y:e.clientY,start:pos }
          e.currentTarget.setPointerCapture(e.pointerId)
        }} onpointermove={move} onpointerup={finish} onpointercancel={finish}
        onclick={e => { if (!moved || !e.detail) select(node.key); moved = false }}>
        <b>{node.kind}</b>
        <span>{node.label}</span>
      </button>
    {/each}
  </div>
</div>
<footer>
  <b>{focus.kind}</b> {focus.label}
  <button class="accent" onclick={() => jump(focus.row)}>Открыть · {title(focus.row.file)} · {focus.row.line+1}</button>
</footer>

<style>
  .tools {display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  input,button {border-radius:8px;padding:7px 10px;background:var(--bg-alt);color:var(--text);border:1px solid var(--border);font-size:13px}
  button:hover,.accent,b {color:var(--accent)}
  p {font-size:13px;color:var(--text-muted)}
  .canvas {overflow:auto;flex:1;min-height:240px;border:1px solid var(--border);border-radius:12px;background:radial-gradient(var(--border) 1px,transparent 1px) 0 0/18px 18px}
  .paper {position:relative;margin:0 auto}
  line {stroke:var(--text-faint);stroke-width:1.6;opacity:.5}
  .lit {stroke:var(--accent);opacity:.85}
  .manual {stroke-dasharray:6 4;stroke-width:3}
  .node {position:absolute;width:216px;height:106px;background:var(--bg);text-align:left;touch-action:none;cursor:grab;box-shadow:var(--shadow);padding:10px 12px}
  .node:active {cursor:grabbing;z-index:3}
  .node.chosen {border-color:var(--accent);box-shadow:0 0 0 2px var(--selection);z-index:2}
  .node b {display:block;margin-bottom:5px;font-size:12px}
  .node[data-kind="За"] b {color:#259966}
  .node[data-kind="Против"] b {color:#dd7851}
  .node span {display:-webkit-box;line-clamp:3;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;line-height:1.4}
  footer {margin-top:12px;line-height:1.55;max-height:140px;overflow:auto;overflow-wrap:anywhere;user-select:text}
  footer button {margin-left:8px}
</style>
