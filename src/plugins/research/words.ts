/** Light Russian stemming: enough to match «Укуса» with «Укус» and «смерти» with «смерть». */
const ENDINGS = ['иями','ями','ами','ого','его','ому','ему','ыми','ими','ией','ией','иях','ах','ях','ов','ев','ей','ий','ый','ой','ая','яя','ое','ее','ые','ие','ую','юю','ом','ем','ам','ям','ешь','ет','ут','ют','ит','ат','ят','ть','ти','ся','сь','а','я','о','е','ы','и','у','ю','ь','й']
const STOP = new Set(('что как это год года году годы годом лет был была были было его она они нас вас там тот так уже еще ещё при для без над под или ему чем кто где раз все всё она них них его ней них этот эта эти того тому этого этой этом который которая которые которых когда только тоже может можно нужно более очень также если чтобы потому поэтому через после перед даже здесь тогда сейчас между значит есть нет быть будет было '
  + 'the and for that with from this are was were not but').split(' ').map(w => w.replace(/ё/g,'е')))

// Death is told in many words; the notes and the script rarely use the same one.
const SAME: [RegExp, string][] = [[/^(?:поги[бб]|гибел|гибн|умер|умир|умр|смерт|смертел|убит|убий|убив|уби[лт])/, 'смерт']]

export function stem(word: string) {
  const w = word.toLowerCase().replace(/ё/g, 'е')
  for (const [pattern, concept] of SAME) if (pattern.test(w)) return concept
  if (/^\d+$/.test(w)) return w
  if (w.length < 3 || STOP.has(w)) return ''
  if (w.length >= 5) for (const end of ENDINGS) if (w.length - end.length >= 4 && w.endsWith(end)) return w.slice(0, -end.length)
  return w
}

/** Years count both ways: «Укус 83» meets «1983». */
export function tokens(text: string): string[] {
  const out: string[] = []
  for (const [raw] of text.matchAll(/[\p{L}]+|\d+/gu)) {
    if (/^\d+$/.test(raw)) {
      // «1983» and «83» are one year; counted once, so a year does not outweigh a name.
      if (/^(19|20)\d\d$/.test(raw)) out.push(raw.slice(2))
      else if (raw.length === 2) out.push(raw)
      continue
    }
    const s = stem(raw)
    if (s) out.push(s)
  }
  return out
}

export const stems = (text: string) => new Set(tokens(text))

/** Markdown reduced to what is read aloud: links show their text, marks and ids are gone. */
export function plain(text: string) {
  return text
    .replace(/!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, file: string, alias?: string) => alias || file.split('/').pop()!)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\s\^[\p{L}\p{N}_-]+\s*$/u, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\[[a-z][a-z ,-]{1,40}\]\s*/g, '')
    .replace(/^(?:[-+*>]\s+|\d+[.)]\s+|\[[ xX]\]\s+)+/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Sentences of one line. Digits after a dot do not start a sentence («стр. 313»). */
export function sentences(text: string) {
  return text.split(/(?<=[.!?…])\s+(?=[«"(\[А-ЯЁA-Z])/u).map(s => s.trim()).filter(s => s.length >= 8)
}

export function shorten(text: string, max = 190) {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[,;:—–-]\s*$/, '') + '…'
}
