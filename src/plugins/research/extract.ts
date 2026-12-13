import { conclusions, headingStatus, withdrawn, type Status } from './conclusions'
import { classify, headingKind, type Classification, type Kind } from './evidence'
import { escape } from '../../../shared/search-text'

export type Side = 'За' | 'Против'
export interface Passage extends Classification {
  file: string
  line: number
  text: string
  side?: Side
  year?: string
  mention?: boolean
  fact?: boolean
  detail?: boolean
  level?: number
  section?: string
  evidence?: string
  inferred?: boolean
  status?: Status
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

interface Section { status?: Status; level: number; side?: Side; timeline: boolean; facts: boolean; name: string; inferred?: Side; kind?: Kind; montage: boolean; table: boolean; split?: boolean }

/** Zero-based lines keep the source jump independent of formatting in the panel. */
export function extract(file: string, markdown: string, names: RegExp | null, related: boolean, all = false, focus = true): Passage[] {
  const lines = markdown.split('\n')
  const rows: Passage[] = []
  const stack: Section[] = []
  const notices: string[] = []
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
    const structure = focus || linked
    const montage = /^монтаж(?:\s*[·:—-]|$)/i.test(text)
    if (parent?.table && /^\|.*что да[её]т.*чего не да[её]т/i.test(text)) parent.split = true
    const table = !!parent?.table && text.startsWith('|') && !/^\|\s*(?:материал|уровень|источник|тезис|улика|факт|аргумент|что)\s*\|/i.test(text)
    const codes = new Set([...text.matchAll(/(?:^|\s)\[([КПМТЦ])(?:\]|[, ](?=[^\]]*\]))/gi)].map(m=>m[1].toUpperCase()))
    const evidence = codes.size === 1 ? [...codes][0] : undefined
    const detail = /^деталь\s*:/i.test(text) || (structure && (montage || (!level && !!parent?.montage)))
    const info = (structure || (related && /^факт\s*:/i.test(text))) && !level && !detail && !/^[-*]?[ ]*\[[xX]\]/.test(text)
      ? classify(text, parent?.kind, evidence, table && (parent?.split || text.split('|').length <= 4), parent?.inferred === 'За') : {}
    const explicit = /^ответ\s*:/i.test(text) ? undefined : /^за\s*:/i.test(text) ? 'За' : /^против\s*:/i.test(text) ? 'Против' : parent?.side
    const inferred = !explicit && structure && !level && !detail && !info.kind && !/^ответ\s*:/i.test(text) && !!parent?.inferred
    const side = explicit ?? (inferred ? parent?.inferred : undefined)
    const event = /^событие\s*:/i.test(text) || (parent?.timeline && (level || /^[-*]\s|^\|/.test(raw)) && !/^\|\s*(год|дата|событие)\s*\|/i.test(raw))
    const year = event ? eventYear(text.replace(/^событие\s*:\s*/i, '')) : undefined
    const fact = /^факт\s*:/i.test(text) || /^\[[КПМТЦ]\]/i.test(text) || (!level && parent?.facts)
    const material = structure && !level && (table || !!evidence)
    if (level) {
      const mixed = /за и против/i.test(text)
      stack.push({
        level, name:text, status:headingStatus(text) ?? parent?.status,
        inferred: mixed ? undefined : /^(?:что приводят за|доводы в пользу|аргументы в пользу|что говорит за)(?:$|[ :])/i.test(text) ? 'За'
          : /^(?:главные уязвимости|слабые места|аргументы против|что говорит против|главные возражения)(?:$|[ :])/i.test(text) ? 'Против' : parent?.inferred,
        kind: headingKind(text) ?? parent?.kind,
        montage: /^(?:страницы для монтажа|монтаж|монтажные указания)(?:$|[ :])/i.test(text),
        table: /^карта доказательности/i.test(text),
        side: mixed ? undefined : positive.test(text) ? 'За' : negative.test(text) ? 'Против' : parent?.side,
        timeline: chronology.test(text),
        facts: /^(факты|проверенные факты|улики)(?:$|:)/i.test(text),
      })
    }
    if (!all && !level && !detail && (structure || related)) {
      const statements = conclusions(text,parent?.status)
      if (statements.length) {
        for (const statement of statements) {
          if (statement.status === 'Устарело' && /не явля(?:ется|ются)|больше не/i.test(statement.text)) notices.push(statement.text)
          rows.push({file,line,...statement,mention:!!names?.test(statement.text.replace(linkOrCode,' ')),section:parent?.name})
        }
        continue
      }
    }
    const sample = preview && !level && !raw.startsWith('|') && text.length > 10
    if (sample) preview = false
    if (all || (relevant && (sample || linked || material || info.kind || fact || side || year || detail))) {
      rows.push({ file, line, text, mention, side, year, detail, level, ...info, evidence, section:parent?.name, inferred, fact:fact || material })
    }
  }
  withdrawn(rows,notices)
  return rows
}
