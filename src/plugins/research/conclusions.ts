import type { Passage } from './extract'
import type { Card } from './notebook.svelte'

export const statuses = ['Актуальная версия','Спорное','Опровергнуто','Устарело','Противоречия'] as const
export type Status = typeof statuses[number]
export const explanations: Record<Status,string> = {
  'Актуальная версия': 'Текущая позиция автора. Она может оставаться гипотезой.',
  'Спорное': 'В источнике есть оговорка или нерешённый вопрос.',
  'Опровергнуто': 'Автор явно отверг вывод. Причину смотри в источнике.',
  'Устарело': 'Прежняя формулировка или отменённое решение.',
  'Противоречия': 'Сверь контекст и источники. Расхождение может относиться к разным версиям.',
}

const labels: [Status,RegExp][] = [
  ['Актуальная версия',/^(?:актуально|актуальн(?:ая версия|ые выводы|ый вывод)|текущ(?:ая версия|ие выводы|ий вывод)|рабочий вывод|решение автора|сейчас считаем)$/i],
  ['Спорное',/^(?:спорно[е]?|под вопросом|открытые вопросы|не установлено|спорные выводы)$/i],
  ['Опровергнуто',/^(?:опровергнуто|отвергнуто(?: с причинами)?|опровергнутые (?:версии|выводы)|отвергнутые версии)$/i],
  ['Устарело',/^(?:устарело|устаревшие выводы|прежн(?:яя версия|ие выводы)|старая версия|отменено|больше не актуально)$/i],
  ['Противоречия',/^(?:противоречия?|конфликты?)(?: с .+)?$/i],
]

export function headingStatus(text:string): Status | undefined {
  const title = text.replace(/\s*(?:[:.]|\(\d{4}[^)]*\)|[—–] \d[\d.-]+)\s*$/,'').trim()
  return labels.find(([,pattern]) => pattern.test(title))?.[0]
}

function sentenceStatus(s:string): Status | undefined {
  if (/^(?:если|при условии|в случае|возможно, если|что если)\s/i.test(s) || s.endsWith('?')) return
  if (/(?:не явля(?:ется|ются) (?:больше )?(?:текущ|актуальн)|больше не (?:считаем|актуальн)|^прежн(?:яя|ий|ее|ие) .{0,80}(?:отмен[её]н|предлагал|считал|звучал)|^раньше (?:мы |я )?считал|^в прежней версии)/i.test(s)) return 'Устарело'
  if (/^(?:по актуальному решению автора|на данный момент (?:мы |я )?счита|теперь (?:мы |я )?счита|сейчас (?:мы |я )?счита|текущая позиция автора|актуальная версия [—–-])/i.test(s)) return 'Актуальная версия'
  if (/^(?:гипотеза|теория|версия|тезис|вывод) .{0,110}(?:опровергнут[аоы]?|отвергнут[аоы]?)(?:[.,: ]|$)/i.test(s)
    && !/(?:^|\s)(?:не|если|будет|бы|может|возможно|пока)(?:[ ,]|$)/i.test(s)) return 'Опровергнуто'
  if (/(?:не установле(?:на|но|ны|н)(?:[.,:; ]|$)|не подтвержден[аоы]? официально|оста[её]тся спорн|понижается до слабого варианта|оста[её]тся под вопросом)/i.test(s)) return 'Спорное'
}

export function conclusions(text:string, parent?:Status): {text:string; status:Status}[] {
  const before = text.match(/^([^:]{2,52}):\s*\S/)
  const explicit = before && headingStatus(before[1])
  if (explicit) return [{text,status:explicit}]
  if (parent) {
    if (parent === 'Опровергнуто' && /(?:^если |не опроверг|будет опроверг|не отверг|\?$)/i.test(text)) return []
    if (text.startsWith('|') && (!text.includes('[[') || /\|\s*совместимость\s*:/i.test(text))) return []
    return [{text,status:parent}]
  }
  if (text.startsWith('|')) return []
  const found = []
  for (const sentence of text.split(/(?<=[.!?])\s+(?=[А-ЯЁA-Z«])/u)) {
    const status = sentenceStatus(sentence)
    if (status) found.push({text:sentence,status})
  }
  return found
}

const normalize = (s:string) => s.toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ').trim()

/** Retire a repeated, explicitly withdrawn sentence only in the same source. */
export function withdrawn(rows: Passage[], notices: string[]) {
  if (!notices.length) return
  const quotes = new Set(notices.flatMap(t => [...t.matchAll(/«([^»]{8,})»/g)].map(m=>normalize(m[1]))))
  if (!quotes.size) return
  for (const row of rows) {
    if (row.status || row.level) continue
    const key = normalize(row.text.replace(/^(?:факт|вывод|тезис|за|гипотеза)\s*:\s*/i,'').replace(/[.!]$/,''))
    if (quotes.has(key)) row.status = 'Устарело'
  }
}

/** Compare only current, explicit key/value claims. Keep both sources and never choose a winner. */
export function conflicts(rows:Card[]) {
  const seen = new Map<string,Map<string,Card>>()
  const pairs: Card[] = []
  for (const row of rows) {
    if (row.status !== 'Актуальная версия') continue
    const body = row.text.replace(/^[^:]+:\s*/,m=>headingStatus(m.slice(0,-1)) ? '' : m)
    const claim = body.match(/^([^!?=.:]{2,90}?)(?:\s+[—–-]\s+|\s*[:=]\s*)([^!?;]{1,90}?)\.?$/)
    if (!claim || /\[\[|(?:^|\s)(?:если|или|возможно|вероятно|около)(?:\s|,)/i.test(body)) continue
    const key = normalize(claim[1]), value = normalize(claim[2])
    const values = seen.get(key) ?? new Map<string,Card>()
    const other = [...values].find(([v,r])=>v !== value && r.file !== row.file)
    if (other) pairs.push({...row,status:'Противоречия',counterpart:other[1]})
    values.set(value,row)
    seen.set(key,values)
  }
  return pairs
}
