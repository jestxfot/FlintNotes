import { backup } from './digest'
import { path, type App } from '../../api'
import { extract, matcher, type Passage } from './extract'

export const title = (file: string) => path.stripExt(path.basename(file))
export const pageSize = 24
export function context(app: App, script: string, query: string, archives=false) {
  const { metadata } = app
  const subject = query ? metadata.resolve(query, script) : script
  const names = new Set([query || title(script)])
  const linked = new Set([script])
  const primary = new Set<string>()
  const front = metadata.get(script)?.frontmatter?.link
  for (const raw of Array.isArray(front) ? front : [front]) {
    const name = String(raw ?? '').match(/\[\[([^|#\]]+)/)?.[1]
    const path = name && metadata.resolve(name,script)
    if (path?.endsWith('.md') && path !== script) primary.add(path)
  }
  if (subject?.endsWith('.md')) {
    names.add(title(subject))
    for (const alias of metadata.get(subject)?.aliases ?? []) names.add(alias)
    linked.add(subject)
    for (const file of metadata.resolvedLinks.get(subject)?.keys() ?? []) if (file.endsWith('.md')) linked.add(file)
    for (const file of metadata.backlinks(subject).keys()) linked.add(file)
  }
  for (const file of primary) linked.add(file)
  return { archives, primary:[...primary], names: [...names].map(s => s.trim()).filter(Boolean), linked: [...linked], subject }
}

type Context = ReturnType<typeof context>
type Hit = [string, number, number, number]

/** Search is an OR over names. Check word boundaries and actual link syntax on the original lines. */
export async function candidates(app: App, ctx: Context, signal: AbortSignal) {
  const hits = new Map<string, number>()
  const words = ctx.names.map(name => name.slice(0, 100))
  for (let i = 0; i < words.length; i += 8) {
    const rows = await app.vault.searchText<Hit[]>({ words: words.slice(i, i + 8) }, signal)
    for (const [file,,, total] of rows) hits.set(file, (hits.get(file) ?? 0) + total)
  }
  const term = ctx.names[0]?.toLowerCase()
  const linkedSet = new Set(ctx.linked)
  const score = (file: string) => (term && title(file).toLowerCase().includes(term) ? 5 : 0)
    + (ctx.primary.includes(file) ? 8 : 0) + (linkedSet.has(file) ? 1 : 0)
    + Math.min(3,Math.log2(1 + (hits.get(file) ?? 0)) / 2)
  const byHits = (a: string, b: string) => score(b) - score(a) || a.localeCompare(b)
  const [script, ...linked] = ctx.linked
  return [...new Set([script, ...(ctx.subject?.endsWith('.md') ? [ctx.subject] : []), ...[...new Set([...linked,...hits.keys()])].sort(byHits)])]
    .filter(file => file === script || ctx.archives || !backup(file))
}

export async function collect(app: App, ctx: Context, files: string[], signal: AbortSignal) {
  const rows: Passage[] = []
  const names = matcher(ctx.names)
  const linked = new Set(ctx.linked)
  let missing = 0
  for (let i = 0; i < files.length; i += 8) {
    signal.throwIfAborted()
    const batch = files.slice(i, i + 8)
    const texts = await app.metadata.readMany(batch)
    for (const file of batch) {
      signal.throwIfAborted()
      const doc = texts.get(file)
      if (doc === undefined) { missing++; continue }
      const own = file === ctx.subject
      const focus = own || ctx.primary.includes(file) || title(file).toLowerCase().includes(ctx.names[0].toLowerCase())
      const found = extract(file, doc, names, focus || (linked.has(file) && file !== ctx.linked[0]), false, focus)
      for (const row of found) {
        if (own) row.mention = false
        rows.push(row)
      }
    }
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  return { rows, missing }
}
