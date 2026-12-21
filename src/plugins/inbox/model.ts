// What is in the inbox and how its lines are rewritten. Pure: no page, no vault, so it can be checked on its own.
//
// An inbox item is any line of any note that carries the inbox tag (`#inbox`): a thought caught on the way and
// not sorted yet. Sorting it takes the tag off, so the vault itself says what is still to sort, Obsidian sees an
// ordinary tag, and a line can be put back into the inbox by typing the tag again.

export interface InboxItem {
  path: string
  /** Zero-based line in the note. */
  line: number
  /** The whole line as it is in the note. */
  raw: string
  /** What the line says, without its list mark, checkbox and the tag. */
  text: string
  /** The line is a task (`- [ ] …`). */
  task: boolean
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The tag written in a line, as the index reads tags: not inside a word, not followed by more of a tag. */
const tagPattern = (tag: string) => new RegExp(`(^|[^\\p{L}\\p{N}_/#&;])#${escape(tag)}(?![\\p{L}\\p{N}_/-])`, 'giu')

/** The tag as the settings give it: without `#`, trimmed. */
export const cleanTag = (tag: string) => tag.trim().replace(/^#+/, '') || 'inbox'

export const hasTag = (line: string, tag: string) => tagPattern(tag).test(line)

/** The line without the tag (and the spaces it leaves); the rest stays as written. */
export const withoutTag = (line: string, tag: string) =>
  line
    .replace(tagPattern(tag), '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+$/, '')

const LIST = /^(\s*(?:[-*+]|\d+[.)])\s+)(?:\[(.)\]\s+)?/
/** What a line says: without its list mark, its checkbox and the tag. */
export const lineText = (line: string, tag: string) => withoutTag(line, tag).replace(LIST, '').replace(/^\s*>\s?/, '').trim()

/** The line a caught thought is written as. */
export const captureLine = (text: string, tag: string) => `- ${text.replace(/\s+/g, ' ').trim()} #${cleanTag(tag)}`

/** The line with a link added at its end and the tag taken off: the thought has a place now. */
export const linkedLine = (line: string, tag: string, link: string) => (line.includes(link) ? withoutTag(line, tag) : `${withoutTag(line, tag)} ${link}`)

/** The thought as a task of the plan: `- [ ] what it says`, links kept, the tag gone. */
export const taskLine = (line: string, tag: string) => `- [ ] ${lineText(line, tag)}`

/** The items of a note: lines with the tag, outside frontmatter and code, and not ticked or cancelled tasks. */
export function findItems(path: string, text: string, tag: string): InboxItem[] {
  const items: InboxItem[] = []
  const lines = text.split(/\r?\n/)
  let fence = false
  let front = lines[0] === '---'
  lines.forEach((raw, line) => {
    if (front) {
      if (line > 0 && raw === '---') front = false
      return
    }
    if (/^\s*(```|~~~)/.test(raw)) fence = !fence
    if (fence || !hasTag(raw, tag)) return
    const box = LIST.exec(raw)?.[2]
    if (box !== undefined && box !== ' ') return
    items.push({ path, line, raw, text: lineText(raw, tag), task: box === ' ' })
  })
  return items
}

/**
 * Puts a line at the end of the section under a heading (the list right under it, up to an empty line or the next
 * heading), making the heading at the end of the note if there is none. Returns the lines and where the line went.
 */
export function insertUnder(lines: string[], heading: string, level: number, line: string): { lines: string[]; at: number } {
  const out = [...lines]
  const title = heading.trim()
  let at = out.findIndex((one) => new RegExp(`^#{1,6}\\s+${escape(title)}\\s*$`, 'i').test(one))
  if (at < 0) {
    while (out.length && out[out.length - 1].trim() === '') out.pop()
    if (out.length) out.push('')
    out.push(`${'#'.repeat(Math.min(6, Math.max(1, level)))} ${title}`)
    at = out.length - 1
  }
  let end = at + 1
  while (end < out.length && out[end].trim() && !/^#{1,6}\s/.test(out[end])) end++
  out.splice(end, 0, line)
  return { lines: out, at: end }
}
