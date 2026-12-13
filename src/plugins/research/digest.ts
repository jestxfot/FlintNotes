import { conflicts, statuses } from './conclusions'
import type { Passage } from './extract'
import type { Card } from './notebook.svelte'
import { clean } from './review'

export const evidenceLabels: Record<string,string> = {
  К:'[К] Игровой канон', П:'[П] Полуофициальный источник', М:'[М] Другая непрерывность', Т:'[Т] Теория', Ц:'[Ц] Скрытый ответ',
}

export function backup(file: string) {
  return /(?:^|\/)(?:_?archives?|архив(?:ы)?|память ии|примеры flintnotes|_?backups?|резервные копии|корзина)(?:\/|$)|(?:\.bak|[ _—-](?:backup|резервная копия|копия)(?: \d+)?)\.md$/i.test(file)
}

export function preview(text: string) {
  return clean(text).replace(/\[(?:[a-z][a-z -]{1,48})\](?!\()/gi,'')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g,'$1').replace(/^\||\|$/g,'')
    .replace(/\s+\|\s+/g,' · ').replace(/\s+/g,' ').trim()
}

export const signature = (text: string) => preview(text).toLowerCase().replace(/ё/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim()

export function distinct<T extends Passage>(rows: T[]) {
  const seen = new Set<string>()
  return rows.filter(row => {
    const id = signature(row.text)
    if (!id || seen.has(id)) return false
    seen.add(id)
    return true
  })
}

export function grouped(rows: Passage[], query: string, primary: string[]) {
  const groups = new Map<string,Passage[]>()
  const term = signature(query)
  const score = (row: Passage) => Number(!!row.fact)*3 + Number(!!row.evidence) + Number(!!term && signature(row.text).includes(term))*2
  for (const row of rows) {
    if (row.level || (!row.fact && row.text.length < 6) || /^\[\[.*\]\]$/.test(row.text)) continue
    const group = groups.get(row.file) ?? []
    group.push(row)
    groups.set(row.file,group)
  }
  const priority = (file:string) => (primary.includes(file) ? 4 : 0) + (term && signature(file).includes(term) ? 2 : 0)
  const sorted = [...groups].sort(([a],[b]) => priority(b) - priority(a))
  const seen = new Set<string>()
  const result = []
  for (const [file,group] of sorted) {
    const ratings = group.map(row => ({row,score:score(row)})).sort((a,b) => b.score-a.score)
    const items = []
    for (const {row} of ratings) {
      const key = signature(row.text)
      if (!key || seen.has(key)) continue
      seen.add(key)
      items.push(row)
    }
    if (items.length) result.push({file,items})
  }
  return result
}

export function summary(entries: Card[], args: Card[], details: Card[], facts: Passage[], primary: string[], script: string, linkedConclusions: boolean) {
  const groups = new Map<string,Card[]>()
  function add(label:string, rows:Card[]) {
    const main = (r:Card) => r.file === script ? 2 : primary.includes(r.file) ? 1 : 0
    const items = distinct(rows.filter(r => !r.level).sort((a,b) => Number(main(b))-Number(main(a))))
    if (items.length) groups.set(label,items)
  }
  const inScope = entries.filter(row => row.manualStatus || !primary.length || row.file === script || primary.includes(row.file))
  // An authored conclusion on the current page takes precedence over commentary in its sources.
  const scoped = !linkedConclusions && inScope.some(row => row.file === script && row.status === 'Актуальная версия')
  const focus = inScope.filter(row => !row.status && (!scoped || row.file === script))
  const relevant = args.filter(c => c.argument || c.file === script || (!scoped && (!primary.length || primary.includes(c.file))))
  for (const status of statuses) {
    const rows = inScope.filter(row => row.status === status && (row.file === script || row.manualStatus || linkedConclusions))
    if (status === 'Устарело') {
      const retraction = (row:Card) => /не явля(?:ется|ются) (?:текущ|актуальн)/i.test(row.text)
      rows.sort((a,b)=>Number(retraction(b))-Number(retraction(a)))
    }
    if (status === 'Противоречия') rows.unshift(...conflicts(inScope).filter(row => linkedConclusions || row.file === script || row.counterpart?.file === script))
    add(status, rows)
  }
  add('Наблюдения и источники',focus.filter(r => r.kind === 'Наблюдения и источники'))
  add('Предположения',focus.filter(r => r.kind === 'Предположения'))
  add('Ограничения',focus.filter(r => r.kind === 'Ограничения' || r.limit))
  add('Проверить',focus.filter(r => r.kind === 'Проверить'))
  add('В пользу', relevant.filter(c => (c.argument ?? c.side) === 'За'))
  add('Возражения', relevant.filter(c => (c.argument ?? c.side) === 'Против'))
  add('Монтаж и детали', details.filter(r => !r.kind || !focus.some(item => r.file === item.file && r.text === item.text)))
  add('Материалы', facts.filter(r => !r.kind && !r.status))
  return groups
}

// Break near ties in E5 with direct links and exact words. Preserve the confidence bands.
export function rerank<T extends Passage & {score:number}>(hits:T[], query:string, linked:Set<string>, threshold:number) {
  const terms = new Set(signature(query).split(' ').filter(t => t.length >= 4))
  const weight = (hit:T) => {
    const words = new Set(signature(hit.text + ' ' + hit.file).split(' '))
    const overlap = [...terms].filter(word => words.has(word)).length / Math.max(1,terms.size)
    const title = signature(hit.file.split('/').pop()?.replace(/\.md$/i,'') ?? '')
    const titleMatch = terms.size && title.includes(signature(query)) ? 0.025 : 0
    return (hit.score >= threshold ? 2 : 0) + hit.score + titleMatch + overlap*0.035 + (linked.has(hit.file) ? 0.012 : 0)
  }
  return distinct(hits.map(hit => ({hit,value:weight(hit)})).sort((a,b) => b.value-a.value).map(x => x.hit))
}
