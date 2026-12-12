import type { Card } from './notebook.svelte'

export type Heading = { text: string; line: number }
export type Status = 'todo' | 'done' | 'all'
const normalize = (s: string) => s.toLowerCase().replace(/ё/g, 'е')

/** Keep assignments stable when preceding paragraphs change. Duplicate headings
 * are distinguished by occurrence, not by their current line number. */
export function scenes(headings: Heading[]) {
  const counts = new Map<string,number>()
  return headings.map(({text,line}, order) => {
    const n = (counts.get(text) ?? 0) + 1
    counts.set(text,n)
    return { key: JSON.stringify([text,n]), label: n > 1 ? text + ' · ' + n : text, line, order }
  })
}

export function organize(details: Card[], script: string, sections: ReturnType<typeof scenes>, used: (card: Card) => boolean) {
  const keyed = new Map(sections.map(s => [s.key,s]))
  function preceding(line: number) {
    let lo = 0, hi = sections.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (sections[mid].line < line) lo = mid + 1
      else hi = mid
    }
    return sections[lo - 1]
  }
  const items = details.map(row => {
    const scene = row.scene !== undefined ? keyed.get(row.scene)
      : row.file === script ? preceding(row.line) : undefined
    const missing = !!row.scene && !scene
    const search = normalize([row.file, row.text, scene?.label].join(' '))
    return {row, scene, missing, search, done: used(row)}
  })
  const counts = new Map<string, number>()
  for (const {scene} of items) {
    const key = scene?.key ?? ''
    counts.set(key,(counts.get(key) ?? 0)+1)
  }
  const done = items.filter(item => item.done).length
  function filter(status: Status, section: string, query: string) {
    const words = normalize(query).trim().split(/\s+/).filter(Boolean)
    return items.filter(item =>
      (status === 'all' || item.done === (status === 'done')) &&
      (section === '*' || (item.scene?.key ?? '') === section) &&
      words.every(word => item.search.includes(word))
    ).sort((a,b) => (a.scene?.order ?? Infinity) - (b.scene?.order ?? Infinity))
  }
  return { counts, done, filter }
}
