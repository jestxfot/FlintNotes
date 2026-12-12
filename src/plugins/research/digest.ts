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

export function summary(entries: Passage[], args: Card[], details: Card[], facts: Passage[], primary: string[], script: string) {
  const selected: {label:string; row:Card}[] = []
  function add(label:string, rows:Card[], max=1) {
    const files = new Set<string>()
    const pool = rows.filter(r => !r.level && !r.text.startsWith('|---'))
    for (const row of [...pool.filter(r => r.file === script || primary.includes(r.file)), ...pool]) {
      if (files.size >= max) break
      if (files.has(row.file) || selected.some(s => signature(s.row.text) === signature(row.text))) continue
      files.add(row.file)
      selected.push({label,row})
    }
  }
  const relevant = args.filter(c => !primary.length || c.argument || c.file === script || primary.includes(c.file))
  add('В пользу', relevant.filter(c => (c.argument ?? c.side) === 'За'))
  add('Возражения', relevant.filter(c => (c.argument ?? c.side) === 'Против'))
  add('Проверить', entries.filter(c => c.check))
  add('Монтаж и детали', details)
  add('Материалы', facts, 3)
  return selected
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
