import { escape } from '../../../shared/search-text'

export type Side = 'За' | 'Против'
export interface Passage {
  file: string
  line: number
  text: string
  side?: Side
  year?: string
  mention?: boolean
  fact?: boolean
  detail?: boolean
  level?: number
}

export function matcher(names: string[]) {
  const pattern = names.filter(Boolean).map(escape).join('|')
  return pattern ? new RegExp('(?<![\\p{L}\\p{N}_])(?:' + pattern + ')(?![\\p{L}\\p{N}_])', 'iu') : null
}

const positive = /^(?:за|аргументы за|улики за|доводы за|в пользу)(?:$|[\s:—])/i
const negative = /^(?:против|аргументы против|улики против|контраргументы|возражения|сильнейшие контраргументы)(?:$|[\s:—])/i
const chronology = /^(?:хронология|таймлайн|порядок событий)(?:$|[\s:—])/i
const prefix = /^(?:[-+*>]\s+|\d+[.)]\s+|\[ \]\s+|\*\*)+/
const linkOrCode = /!?\[\[[^\]]+\]\]|!?\[[^\]]*\]\([^)]*\)|`[^`]*`|https?:\/\/\S+/gi

/** Only explicit events and chronology entries get a date. Years in prose may refer to a different event. */
function eventYear(text: string) {
  const label = text.split(/\s+[—–-]\s+|:/, 1)[0]
  if (/^(до|после|раньше|позже)\s/i.test(label)) return 'Без точного года'
  return label.match(/(?<!\d)(?:1\d{3}|2\d{3})(?:\s*[-–—]\s*\d{4})?(?!\d)/)?.[0] ?? 'Без точного года'
}

interface Section { level: number; side?: Side; timeline: boolean; facts: boolean }

/** Zero-based lines keep the source jump independent of formatting in the panel. */
export function extract(file: string, markdown: string, names: RegExp | null, related: boolean, all = false): Passage[] {
  const lines = markdown.split('\n')
  const rows: Passage[] = []
  const stack: Section[] = []
  let yaml = lines[0]?.trim() === '---'
  let fence = ''
  let comment = false
  let preview = related
  for (let line = 0; line < lines.length; line++) {
    let raw = lines[line].trim()
    if (yaml) {
      if (line && /^(---|\.\.\.)$/.test(raw)) yaml = false
      continue
    }
    if (fence) {
      if (raw.startsWith(fence) && !raw.replaceAll(fence[0], '').trim()) fence = ''
      continue
    }
    const start = raw.match(/^`{3,}|^~{3,}/)
    if (start) { fence = start[0]; continue }
    if (comment || raw.includes('%%')) {
      const parts = raw.split('%%')
      raw = parts.filter((_, i) => i % 2 === Number(comment)).join(' ').trim()
      if (parts.length % 2 === 0) comment = !comment
    }
    if (!raw || /^[-| :]+$/.test(raw) || /^!\[\[.*\]\]$/.test(raw)) continue
    const heading = raw.match(/^(#{1,6})\s+/)
    const text = raw.slice(heading?.[0].length ?? 0).replace(prefix, '').replace(/\*\*/g, '').trim()
    if (!text) continue
    const level = heading?.[1].length ?? 0
    if (level) while (stack.length && stack.at(-1)!.level >= level) stack.pop()
    const parent = stack.at(-1)
    const mention = !!names?.test(text.replace(linkOrCode, ' '))
    const linked = !!names?.test(text.replace(/`[^`]*`|https?:\/\/\S+/gi, ' '))
    const relevant = related || linked
    const side = /^ответ\s*:/i.test(text) ? undefined : /^за\s*:/i.test(text) ? 'За' : /^против\s*:/i.test(text) ? 'Против' : parent?.side
    const event = /^событие\s*:/i.test(text) || (parent?.timeline && (level || /^[-*]\s|^\|/.test(raw)) && !/^\|\s*(год|дата|событие)\s*\|/i.test(raw))
    const year = event ? eventYear(text.replace(/^событие\s*:\s*/i, '')) : undefined
    const fact = /^факт\s*:/i.test(text) || /^\[[КПМТЦ]\]/i.test(text) || (!level && parent?.facts)
    const detail = /^деталь\s*:/i.test(text)
    if (level) {
      const mixed = /за и против/i.test(text)
      stack.push({
        level,
        side: mixed ? undefined : positive.test(text) ? 'За' : negative.test(text) ? 'Против' : parent?.side,
        timeline: chronology.test(text),
        facts: /^(факты|проверенные факты|улики)(?:$|:)/i.test(text),
      })
    }
    const sample = preview && !level && !raw.startsWith('|') && text.length > 10
    if (sample) preview = false
    if (all || (relevant && (sample || linked || fact || side || year || detail))) {
      rows.push({ file, line, text, mention, fact, side, year, detail, level })
    }
  }
  return rows
}
