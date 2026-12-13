import { extract, type Passage } from './extract'
import { plain, sentences } from './words'

/**
 * The text is the source of truth. A note says what it knows by its own marks:
 * - `[К] [П] [М] [Т] [Ц]` — class of evidence;
 * - `^id` at the end of a line — the claim's address, as in Obsidian;
 * - `~~old~~ → new` — the position changed; a line struck through as a whole is an old position;
 * - `%% … %%` — the author's remark, never read back as knowledge.
 * Headings and words the research plugin already understood («Граница доказательства»,
 * «Актуально:», «Гипотеза:» …) give the kind and status. Nothing else is guessed.
 */
export type Mark = 'К' | 'П' | 'М' | 'Т' | 'Ц'
export type Kind = 'observation' | 'hypothesis' | 'limit' | 'question' | 'risk' | 'note'
export type State = 'current' | 'old' | 'refuted' | 'disputed' | 'conflict'
export interface Claim {
  file: string
  /** Zero-based line of the note. */
  line: number
  /** One sentence, as read aloud. */
  text: string
  /** The whole line it came from. */
  whole: string
  /** Struck-through wording the author replaced. */
  was?: string
  id?: string
  mark?: Mark
  kind: Kind
  state: State
  section?: string
  /** Stated as the author's current decision. */
  decision?: boolean
}

const KINDS: Record<string, Kind> = {
  'Наблюдения и источники': 'observation', 'Предположения': 'hypothesis', 'Ограничения': 'limit', 'Проверить': 'question',
}
const STATES: Record<string, State> = {
  'Актуальная версия': 'current', 'Спорное': 'disputed', 'Опровергнуто': 'refuted', 'Устарело': 'old', 'Противоречия': 'conflict',
}
const IF = /^(?:но\s+|а\s+)?(?:если|при условии|в случае|когда)\s/i
const BREAKS = /(?:не работа[ею]т|разруша|ломает|ломается|рушит|рушится|разваливается|невозможн|исключа|опроверга|противореч|конфликт|падает|теряет смысл|не выдерживает|не проходит|не сходится|не может быть)/i
const DANGER = /(?:главн\w* (?:опасност|возражени|уязвимост|риск)|разрушает|ломает верси|опровергает верси|сильнейш\w* контраргумент)/i
const CAUTION = /(?:неизвестн(?:а|о|ы|ен)(?![а-яё])|не установлен|не доказ(?:ан|ыва)|не означает|не значит|недостаточно для|не да[её]т (?:дат|имен|ответ|оснований|доказ|календар|порядк|года)|не подтвержд[её]н|нет доказательств|нельзя (?:утверждать|считать|доказать|сказать|возвращать|одновременно)|не следует из|под вопросом|оста[её]тся спорн|без дат|нет дат|не называ(?:ет|ют)|не исключ[её]н)/i
const PREFIX = /^(?:[-+*>]\s+|\d+[.)]\s+|\[[ xX]\]\s+)+/
const STRIKE = /~~([^~]+)~~\s*(?:→|->|=>)?\s*/g
const MARKS = /\s*\[([КПМТЦ])(?:[, ][^\]]*)?\]/gi

/** Sentence kinds the text itself states: a condition that breaks something, or a caveat. */
export function sentenceKind(text: string, kind: Kind): Kind {
  if ((IF.test(text) && BREAKS.test(text)) || DANGER.test(text)) return 'risk'
  if ((kind === 'note' || kind === 'observation') && CAUTION.test(text)) return 'limit'
  return kind
}

export function parse(file: string, markdown: string): Claim[] {
  const known = new Map<number, Passage[]>()
  for (const row of extract(file, markdown, null, true, false, true)) {
    if (row.level) continue
    const list = known.get(row.line) ?? []
    list.push(row)
    known.set(row.line, list)
  }
  const claims: Claim[] = []
  const lines = markdown.split('\n')
  let yaml = lines[0]?.trim() === '---'
  let fence = ''
  let comment = false
  let section: string | undefined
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
    const open = raw.match(/^`{3,}|^~{3,}(?!~)/)
    if (open && !/^~~[^~]/.test(raw)) { fence = open[0]; continue }
    if (comment || raw.includes('%%')) {
      const parts = raw.split('%%')
      raw = parts.filter((_, i) => i % 2 === Number(comment)).join(' ').trim()
      if (parts.length % 2 === 0) comment = !comment
    }
    if (!raw || /^[-| :]+$/.test(raw) || /^!\[\[.*\]\]$/.test(raw)) continue
    const heading = raw.match(/^#{1,6}\s+(.*)$/)
    if (heading) { section = plain(heading[1]); continue }
    let body = raw.replace(PREFIX, '')
    let state: State = 'current'
    let was: string | undefined
    const whole = body.match(/^~~([^~]+)~~[.!]?$/)
    if (whole) {
      body = whole[1]
      state = 'old'
    } else {
      const struck = [...body.matchAll(STRIKE)].map(m => plain(m[1]))
      if (struck.length) {
        was = struck.join(' / ')
        body = body.replace(STRIKE, '')
      }
    }
    const id = body.match(/\s\^([\w-]+)\s*$/)?.[1]
    const mark = body.match(/\[([КПМТЦ])(?:[, ][^\]]*)?\]/i)?.[1]?.toUpperCase() as Mark | undefined
    const rows = known.get(line) ?? []
    const classified = rows.find(r => r.kind)
    let kind: Kind = classified?.kind ? KINDS[classified.kind] : 'note'
    if (kind === 'note' && (mark === 'К' || mark === 'П' || mark === 'М' || rows.some(r => r.fact))) kind = 'observation'
    if (kind === 'note' && mark === 'Т') kind = 'hypothesis'
    if (rows.some(r => r.side === 'Против' && !r.inferred)) kind = 'risk'
    let full = ''
    const lineStatus = rows.find(r => r.status && r.text.length > body.length * 0.6)?.status
    const add = (text: string, base: Kind, own?: State, decision?: boolean) => {
      if (text.length < 20 || !/\p{L}/u.test(text)) return
      claims.push({ file, line, text, whole: full, was, id, mark, kind: sentenceKind(text, base), state: own ?? state, section, decision })
    }
    if (body.startsWith('|')) {
      const row = rows.find(r => r.supports || r.limit)
      const cells = plain(body.replace(MARKS, '')).replace(/^\||\|$/g, '').split(/\s*\|\s*/).filter(Boolean)
      full = cells.join(' · ')
      if (row?.supports) add(row.supports.replace(MARKS, ''), 'observation')
      if (row?.limit) add(row.limit.replace(MARKS, ''), 'limit')
      if (!row && cells.join(' ').length >= 20) add(full, kind)
      continue
    }
    full = plain(body.replace(MARKS, ''))
    const parts = sentences(full)
    for (const text of parts.length ? parts : [full]) {
      const status = state === 'current' ? rows.find(r => r.status && (text.includes(r.text) || r.text.includes(text)))?.status ?? lineStatus : undefined
      add(text, kind, status ? STATES[status] : undefined, status === 'Актуальная версия')
    }
  }
  return claims
}
