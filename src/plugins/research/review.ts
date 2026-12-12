import { extract, type Passage } from './extract'
import { same, type Card } from './notebook.svelte'

export const modes = { check: 'Перед записью', compare: 'Версии событий', board: 'Доска' }
export type Mode = keyof typeof modes
export type Jump = (row: Passage) => void
export interface Warning { label: string; hint: string; row: Card }

export const clean = (text: string) => text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, file, alias) => alias || file.split('/').pop())
  .replace(/^(?:тезис|факт|за|против|ответ|событие|деталь|персонаж|версия|гипотеза)\s*:\s*/i, '').trim()
export const used = (row: Card, file: string, text: string) => row.used ?? (row.file !== file && row.text.length >= 12 && text.includes(row.text))

export function review(file: string, text: string, cards: Card[], resolve: (name: string) => string | null) {
  const rows = extract(file, text, null, true, true)
  const warnings: Warning[] = []
  let claims = 0
  for (const [i, row] of rows.entries()) {
    if (row.level) continue
    const next = rows[i+1]?.text ?? ''
    const source = row.text + (/^источник\s*:/i.test(next) ? ' ' + next : '')
    const targets = [...source.matchAll(/\[\[([^\]|#]+)/g)].map(m => m[1].trim())
    const claim = /^(тезис|факт|за)\s*:/i.test(row.text) || (row.fact && !row.evidence && !row.text.startsWith('|'))
    if (claim) {
      claims++
      const cited = /https?:\/\/\S+/i.test(source) || targets.some(target => {
        const path = resolve(target)
        return path && path !== file
      })
      if (!cited) warnings.push({ row, label: 'Где источник?', hint: 'Добавь ссылку на материал в эту строку или сразу под ней после «Источник:».' })
    }
    const missing = [...row.text.matchAll(/\[\[([^\]|#]+)/g)].map(m => m[1].trim()).filter(target => !resolve(target))
    if (missing.length) warnings.push({ row, label: 'Ссылка не открывается', hint: missing.join(', ') })
    if (!row.inferred && row.side === 'Против' && !/^ответ\s*:\s*\S/i.test(next) && !/ответ\s*:\s*\S/i.test(row.text)) {
      warnings.push({ row, label: 'Что ответить на возражение?', hint: 'Под возражением напиши «Ответ: …» или объясни, что пока остаётся открытым.' })
    }
    if (/^(гипотеза|версия|теория|\[Т\])\s*:?/i.test(row.text) && /(?:^|\s)(точно|доказано|однозначно|бесспорно|подтверждено|безусловно)(?:[\s,.!]|$)/i.test(row.text.replace(/не\s+(точно|доказано|подтверждено)/gi, ''))) {
      warnings.push({ row, label: 'Гипотеза звучит как факт', hint: 'Укажи, при каком условии версия работает, или приведи прямое подтверждение.' })
    }
  }
  const details = cards.filter(c => c.saved)
  for (const row of rows) if (row.detail && !details.some(c => same(c,row))) details.push(cards.find(c => same(c,row)) ?? row)
  for (const row of details) if (!used(row, file, text)) {
    warnings.push({ row, label: 'Деталь ещё не использована', hint: 'Проверь, попала ли она в текст или монтаж.' })
  }
  return { rows, warnings, claims }
}

interface Event { row: Passage; when: string; name: string; key: string }
export interface Version { title: string; events: Event[] }
export function versions(rows: Passage[]): Version[] {
  const versions: Version[] = []
  let current: Version | undefined
  let level = 0
  const counts = new Map<string,number>()
  for (const row of rows) {
    if (row.level && row.level <= level) current = undefined
    if (row.level && /^(?:версия|вариант|хронология|таймлайн)(?:\s|:|$)/i.test(row.text)) {
      current = { title: row.text, events: [] }
      counts.clear()
      level = row.level
      versions.push(current)
    } else if (row.year || (current && !row.level && /\s[—–-]\s/.test(clean(row.text)))) {
      if (!current) {
        current = { title: 'Хронология', events: [] }
        versions.push(current)
      }
      const parts = clean(row.text).split(/\s+[—–-]\s+/)
      const when = parts.length > 1 ? parts.shift()! : row.year ?? 'Без точного года'
      const name = parts.join(' — ')
      const id = name.toLowerCase().replace(/\s*\[[^\]]+\]/g, '').trim()
      const count = counts.get(id) ?? 0
      const key = id + ':' + count
      counts.set(id, count + 1)
      current.events.push({ row, when, name, key })
    }
  }
  return versions.filter(v => v.events.length)
}

/** A missing event must not make every subsequent common event look moved. */
export function differences(a: Version, b: Version) {
  const ours = new Set(a.events.map(e => e.key))
  const theirs = new Map(b.events.map(e => [e.key,e]))
  const order = new Map(b.events.filter(e => ours.has(e.key)).map((e,i) => [e.key, i]))
  let place = 0
  return a.events.map(event => {
    const other = theirs.get(event.key)
    if (!other) return 'Только здесь'
    const moved = place++ !== order.get(event.key)
    if (event.when !== other.when) return moved ? 'Другое время и порядок' : 'Другое время'
    return moved ? 'Изменился порядок' : ''
  })
}
