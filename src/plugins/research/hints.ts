import type { Claim } from './grammar'
import { plain, shorten, stems } from './words'

export type Tone = 'red' | 'yellow' | 'blue' | 'green'
export const glyphs: Record<Tone, string> = { red: '✗', yellow: '⚠', blue: '↺', green: '·' }
export interface Hint {
  tone: Tone
  claim: Claim
  /** Short label before the text: «Отменено», «Ролик», a class of evidence … */
  label?: string
  score: number
  key: string
}
export interface Near { file: string; line: number; score: number; text: string }
export interface Query {
  paragraph: string
  script: string
  /** Plain text of the whole script, to skip what is already said in it. */
  said: string
  /** Notes named in the paragraph by title or alias. */
  named: Set<string>
  /** Notes the script links to. */
  linked: Set<string>
  /** Past videos. */
  videos: Set<string>
  /** Passages the local meaning model found, if it is installed. */
  near?: Near[]
  dismissed?: Set<string>
}

/** FNV-1a: the index keeps no copy of the notes, only enough to see that one changed. */
export function checksum(text: string) {
  let h = 0x811c9dc5 ^ text.length
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}

/** Distinct years a text names: «1983», «в 83-м». */
export function years(text: string) {
  const found = [...text.matchAll(/(?<!\d)(19\d\d|20[0-4]\d)(?!\d)|(?<![\d.,])(\d\d)-(?:м|го|й)(?![а-яё])/gi)].map(m => m[1] ?? '19' + m[2])
  return [...new Set(found)]
}

export const keyOf = (c: Claim) => c.file + '#' + c.line + ':' + c.text.slice(0, 40)
export const normal = (s: string) => s.toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** All claims of the vault, found by their words. A note is re-read only when its text changes. */
export class Index {
  private notes = new Map<string, { sum: number; claims: Claim[]; words: Set<string>[] }>()
  private byWord = new Map<string, Set<Claim>>()
  private wordsOf = new Map<Claim, Set<string>>()
  size = 0

  has(file: string, text: string) { return this.notes.get(file)?.sum === checksum(text) }
  files() { return [...this.notes.keys()] }
  claims(file: string) { return this.notes.get(file)?.claims ?? [] }

  set(file: string, text: string, claims: Claim[]) {
    this.remove(file)
    const words = claims.map(c => stems(c.text))
    claims.forEach((c, i) => {
      this.wordsOf.set(c, words[i])
      for (const w of words[i]) {
        let set = this.byWord.get(w)
        if (!set) this.byWord.set(w, set = new Set())
        set.add(c)
      }
    })
    this.notes.set(file, { sum: checksum(text), claims, words })
    this.size += claims.length
  }

  remove(file: string) {
    const old = this.notes.get(file)
    if (!old) return
    old.claims.forEach((c, i) => {
      for (const w of old.words[i]) this.byWord.get(w)?.delete(c)
      this.wordsOf.delete(c)
    })
    this.size -= old.claims.length
    this.notes.delete(file)
  }

  weight(word: string) { return Math.log(1 + this.size / (1 + (this.byWord.get(word)?.size ?? 0))) }
  words(c: Claim) { return this.wordsOf.get(c) ?? new Set<string>() }

  /** Claims sharing rare enough words with the text, with the weight of what they share. */
  match(text: string, min = 2) {
    const own = stems(text)
    const found = new Map<Claim, number>()
    const common = Math.max(40, this.size * 0.04)
    for (const w of own) {
      const set = this.byWord.get(w)
      if (!set || set.size > common) continue
      const weight = this.weight(w)
      for (const c of set) found.set(c, (found.get(c) ?? 0) + weight)
    }
    const total = [...own].reduce((sum, w) => sum + this.weight(w), 0) || 1
    const out: { claim: Claim; shared: number; cover: number; tight: number; overlap: number }[] = []
    for (const [claim, shared] of found) {
      const mine = this.words(claim)
      let overlap = 0
      for (const w of mine) if (own.has(w)) overlap++
      if (overlap < min) continue
      const size = [...mine].reduce((sum, w) => sum + this.weight(w), 0) || 1
      out.push({ claim, shared, cover: shared / total, tight: shared / size, overlap })
    }
    return out
  }
}

export function tone(c: Claim, videos: Set<string>): { tone: Tone; label?: string } {
  if (videos.has(c.file)) return { tone: 'blue', label: 'Ролик' }
  if (c.state === 'old') return { tone: 'red', label: 'Отменено' }
  if (c.state === 'refuted') return { tone: 'red', label: 'Опровергнуто' }
  if (c.state === 'conflict') return { tone: 'red', label: 'Противоречие' }
  if (c.kind === 'risk') return { tone: 'red' }
  if (c.state === 'disputed') return { tone: 'yellow', label: 'Спорно' }
  if (c.kind === 'limit') return { tone: 'yellow' }
  if (c.kind === 'question') return { tone: 'yellow', label: 'Проверить' }
  if (c.was) return { tone: 'blue', label: 'Позиция менялась' }
  return { tone: 'green', label: c.mark ? '[' + c.mark + ']' : c.decision ? 'Вывод' : c.kind === 'hypothesis' ? 'Гипотеза' : undefined }
}

const quota: Record<Tone, number> = { red: 2, yellow: 2, blue: 2, green: 2 }
const order: Tone[] = ['red', 'yellow', 'blue', 'green']

/** At most a handful of one-sentence hints, the most serious first. Every hint is a sentence of a real note. */
export function hints(index: Index, q: Query, limit = 6): Hint[] {
  const words = stems(q.paragraph)
  if (words.size < 2) return []
  const near = new Map<string, (Near & { plain: string })[]>()
  for (const n of q.near ?? []) {
    const list = near.get(n.file) ?? []
    list.push({ ...n, plain: normal(n.text) })
    near.set(n.file, list)
  }
  // A passage of the model spans a few lines; a claim inside it shares its score.
  const meaningOf = (c: Claim) => {
    const head = normal(c.text).slice(0, 30)
    let best = 0
    for (const n of near.get(c.file) ?? []) if (c.line >= n.line && c.line <= n.line + 8 && n.plain.includes(head)) best = Math.max(best, n.score)
    return best
  }
  const said = normal(q.said)
  const ours = years(q.paragraph)
  const scored: Hint[] = []
  const found = index.match(q.paragraph, 1)
  // The meaning model may bring a claim that shares no word with the paragraph: a retelling.
  const listed = new Set(found.map(f => f.claim))
  for (const [file, list] of near) for (const n of list) {
    if (n.score < 0.84) continue
    for (const claim of index.claims(file)) {
      if (listed.has(claim) || claim.line < n.line || claim.line > n.line + 8 || !n.plain.includes(normal(claim.text).slice(0, 30))) continue
      listed.add(claim)
      found.push({ claim, shared: 0, cover: 0, tight: 0, overlap: 0 })
    }
  }
  for (const { claim, shared, cover, tight, overlap } of found) {
    if (claim.file === q.script) continue
    const meaning = meaningOf(claim)
    const named = q.named.has(claim.file)
    // A shared year and one word is a coincidence; a third word, a named note or the meaning model make it a match.
    if (overlap < 3 && meaning < 0.85 && !(named && overlap >= 2)) continue
    let score = shared * (0.5 + tight) + 4 * cover
    if (named) score += 4
    if (q.linked.has(claim.file)) score += 1
    // The meaning model alone can bring a retelling in other words: a close score is worth a shared word or three.
    if (meaning > 0.8) score += 60 * (meaning - 0.8)
    if (claim.decision) score += 1
    const t = tone(claim, q.videos)
    // A condition or a cancelled position is shown only when it is clearly about this paragraph.
    const needed = t.tone === 'red' || t.tone === 'blue' ? 7 : 6
    // A close retelling found by meaning is worth showing even with other words.
    if (score < needed && meaning < 0.85) continue
    const k = keyOf(claim)
    if (q.dismissed?.has(k)) continue
    const text = normal(claim.text)
    if (text.length > 24 && said.includes(text)) continue
    const theirs = years(claim.text)
    const label = ours.length === 1 && theirs.length === 1 && ours[0] !== theirs[0] ? 'Другой год · ' + theirs[0] : t.label
    scored.push({ ...t, label, claim, score, key: k })
  }
  scored.sort((a, b) => b.score - a.score)
  const seen = new Set<string>()
  const perFile = new Map<string, number>()
  const taken: Hint[] = []
  const left = { ...quota }
  for (const h of scored) {
    const id = normal(h.claim.text)
    if (seen.has(id) || left[h.tone] <= 0 || (perFile.get(h.claim.file) ?? 0) >= 3) continue
    seen.add(id)
    left[h.tone]--
    perFile.set(h.claim.file, (perFile.get(h.claim.file) ?? 0) + 1)
    taken.push(h)
  }
  return taken.sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone) || b.score - a.score).slice(0, limit)
}

export const lineOf = (h: Hint) => shorten(plain(h.claim.text))

export interface Verdict { tone: Tone; label?: string; claim: Claim; fit: number }

/**
 * A sentence of the script that says nearly what a claim says: a cancelled position (red),
 * a claim with a caveat (yellow), or a line already spoken in a past video (blue).
 * Strict on purpose: an underline must be worth looking at.
 */
export function verdict(index: Index, sentence: string, script: string, videos: Set<string>, dismissed: Set<string>): Verdict | null {
  let best: Verdict | null = null
  let repeated = 0
  for (const { claim, cover, tight, overlap } of index.match(plain(sentence), 3)) {
    if (claim.file === script || dismissed.has(keyOf(claim))) continue
    const t = tone(claim, videos)
    const fit = Math.min(cover, tight)
    const strong = t.tone === 'blue' ? cover >= 0.75 && tight >= 0.75 && overlap >= 5
      : t.tone === 'red' && claim.kind !== 'risk' ? cover >= 0.55 && tight >= 0.55
      : t.tone === 'yellow' && claim.kind === 'limit' ? cover >= 0.6 && tight >= 0.6
      : false
    if (strong && t.tone === 'blue') repeated++
    if (strong && (!best || fit > best.fit)) best = { tone: t.tone, label: t.label, claim, fit }
  }
  // A greeting or a sign-off said in every video is the channel's voice, not a repeat worth marking.
  if (best?.tone === 'blue' && repeated >= 3) best = null
  return best
}
