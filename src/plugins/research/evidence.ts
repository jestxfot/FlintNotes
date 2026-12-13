/** Only classify marked passages. Never infer support from the presence of a name. */
export type Kind = 'Наблюдения и источники' | 'Предположения' | 'Ограничения' | 'Проверить'
export type Classification = { kind?: Kind; supports?: string; limit?: string }

export function headingKind(text: string): Kind | undefined {
  if (/^(?:вопросы для|открытые вопросы|что проверить|что требует проверки)/i.test(text)) return 'Проверить'
  if (/^(?:границ[аы] доказательств|ограничения|пределы доказательств)/i.test(text)) return 'Ограничения'
  if (/^(?:условия версии|формулировка теории|предположения|гипотезы|что теория чинит)/i.test(text)) return 'Предположения'
  if (/^(?:доказательства|проверенные факты|факты)(?:$|[ :])/i.test(text)) return 'Наблюдения и источники'
}

const request = /(?:^|\s)(?:сверить|сопоставить|проверить|найти|достать|заполнить|разобрать|решить|перечитать|прочитать|уточнить|сравнить|получить|посмотреть|выяснить|подтвердить|исключить|проверка)(?:$|[ ,.:])/i
const caution = /(?:не (?:доказыва|доказан|подтвержд|называ|прочита|да[её]т|установлен|известн|дан[аыо ]|следует)|нет доказательств|нельзя|неизвестн|неподтвержд|без дат|нет дат|оспарива|неоднознач|не хватает|под вопросом)/i

export function classify(text:string, parent:Kind|undefined, evidence:string|undefined, table:boolean, suggested:boolean): Classification {
  if (/^(?:проверить|вопрос|уточнить)\s*:\s*\S/i.test(text) || (parent === 'Проверить' && (text.includes('?') || request.test(text)))) return {kind:'Проверить'}
  if (table) {
    const cells = text.slice(1).replace(/\|$/,'').split(/(?<!\\)\|/).map(x=>x.trim().replaceAll('\\|','|'))
    if (cells.length === 4 && cells[2] && cells[3]) {
      const [source,status,supports,limit] = cells
      const kind = /(?:не проверен|ожидает|не прочитан|гипотез|теория)/i.test(status) || evidence === 'Т' ? 'Предположения' : 'Наблюдения и источники'
      return { kind, supports: source+' · '+supports+' ('+status+')', limit:source+' · не устанавливает — '+limit }
    }
    if (/риск|оспариваем|ограничен|не доказан/i.test(cells[0])) return {kind:'Ограничения'}
    if (/теори|параллел|гипотез|сопоставлен|предположен/i.test(cells[0])) return {kind:'Предположения'}
    if (/видно|прямое|факт|подтвержд/i.test(cells[0])) return {kind:'Наблюдения и источники'}
  }
  if (/^(?:ограничение|граница доказательства)\s*:/i.test(text) || parent === 'Ограничения' || (suggested && caution.test(text))) return {kind:'Ограничения'}
  if (/^(?:гипотеза|предположение|версия|теория)\s*:/i.test(text) || evidence === 'Т') return {kind:'Предположения'}
  if (/^(?:факт|доказательство)\s*:/i.test(text) || /^[КПМ]$/.test(evidence ?? '')) return {kind:'Наблюдения и источники'}
  if (parent && parent !== 'Проверить') return {kind:parent}
  return {}
}
