import { parse as parseYaml } from 'yaml'
import { path as paths, type App } from '../../api'

/**
 * The list a property's value is chosen from. Values that are plain text (a status, a tag) get a short list with how
 * often and how lately each was used. Values that are notes of one family (the dishes of «Food», the books of a
 * library) get a picker drawn as that family's base draws them: covers and the base's columns, in cards or a table,
 * the whole family offered (not only what was written before), what this very property took most and lately first,
 * a preview of the note, and a new note of the family made from what was typed.
 *
 * Which family a property's values come from, in this order:
 *   1. a note that says so: `values for: [breakfast, dinner]` in its properties (optionally `values base: "[[Food.base]]"`);
 *      its family is the notes that link to it from their properties, or that embed that base;
 *   2. the Objects plugin: a property named after a type takes that type's objects;
 *   3. worked out from the values used before: most of them embed the same base, or link to the same note.
 */

const SUGGEST_HEIGHT = 330
/** The picker of a family is a window of its own under the field: as large as the screen allows, within reason. */
const RICH_WIDTH = 1120
const richHeight = () => Math.min(720, Math.round(window.innerHeight * 0.75))
const IMAGE_KEYS = ['img', 'image', 'cover', 'banner', 'thumbnail', 'poster', 'обложка']
/** Properties that say what a note belongs to rather than what it is: not worth a column. */
const PLUMBING = new Set(['aliases', 'alias', 'link', 'links', 'type', 'cssclasses', 'cssclass', 'values for', 'values base', 'publish', 'permalink'])
const WIKI = /\[\[([^\]|#]+)(#[^\]|]*)?(?:\|([^\]]+))?\]\]/g
const DAY = 86_400_000
const YOUTUBE = /^(https?:\/\/(?:i\d?\.ytimg\.com|img\.youtube\.com)\/vi(?:_webp)?\/[\w-]+\/)(?:maxresdefault|sddefault|hqdefault|hq720|0|default)(\.(?:jpg|webp))(\?.*)?$/i

type Mode = 'table' | 'cards'
type Filter = { kind: 'tag'; tag: string } | { kind: 'link'; target: string; sub: string } | { kind: 'folder'; folder: string }

interface Choice {
  /** What is written into the property: `[[Pasta]]` or `soup`. */
  value: string
  label: string
  /** The note the value leads to. */
  path: string | null
  fm: Record<string, unknown>
  /** How many notes have it in this property, and when the last of them was (its day, or when it was changed). */
  uses: number
  last: number
  /** Place among the notes opened lately (0 is the latest), or Infinity. */
  lately: number
  /** Fits the base's view named after the property (`dinner` → «Dinner»): such come first among equals. */
  fits: boolean
  words: string
}

interface Family {
  title: string
  hub: string | null
  /** The property through which the family links to its hub (`link`), written into a new member. */
  hubProp: string | null
  base: string | null
  /** The family's notes embed the base (that is how the base finds them), so a new one does too. */
  embedsBase: boolean
  members: string[]
}

interface Layout {
  mode: Mode
  image: string | null
  columns: string[]
  ratio: number
  contain: boolean
  /** The view of the base named after the property, if there is one. */
  view: string | null
  filters: Filter[]
  /** A tag the view asks for, given to a new member. */
  tag: string | null
}

export interface PickerOptions {
  app: App
  input: HTMLInputElement
  key: string
  source: string
  /** Values the property has already (a list): not offered again. */
  taken?: () => string[]
  pick: (value: string) => void
}

const fold = (text: string) => text.trim().toLowerCase()
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}
const strings = (value: unknown): string[] => (Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]).map((v) => String(v ?? '').trim()).filter(Boolean)
const linksIn = (text: string) => [...text.matchAll(WIKI)].map((m) => ({ text: m[0], target: m[1].trim(), sub: (m[2] ?? '').slice(1), alias: m[3]?.trim() }))
const empty = (value: unknown) => value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)
const bareProp = (name: string) => name.replace(/^note\./, '')
const RATING = /star|rating|оценк|рейтинг|звезд/i

/** The day a note was: the day in its name (daily notes), or the day it was last changed. Days, not moments: notes of one day rank alike. */
function dayOf(app: App, note: string): number {
  const day = /(\d{4}-\d{2}-\d{2})/.exec(paths.basename(note))
  if (day) return Date.parse(day[1] + 'T12:00:00')
  const mtime = app.vault.get(note)?.mtime ?? 0
  return mtime ? new Date(mtime).setHours(12, 0, 0, 0) : 0
}

/** "сегодня", "вчера", "3 дн. назад", "12 мар.": how long ago, said shortly. */
export function ago(time: number, now = Date.now()): string {
  if (!time) return ''
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / DAY)
  if (days === 0) return 'сегодня'
  if (days === 1) return 'вчера'
  if (days === -1) return 'завтра'
  if (days > 1 && days < 7) return days + ' дн. назад'
  if (days >= 7 && days < 35) return Math.round(days / 7) + ' нед. назад'
  const date = new Date(time)
  return date.toLocaleDateString('ru', { day: 'numeric', month: 'short', ...(date.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) })
}

const times = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? n + ' раз' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? n + ' раза' : n + ' раз')

const baseCache = new Map<string, { mtime: number; config: Record<string, unknown> | null }>()
async function readBase(app: App, base: string): Promise<Record<string, unknown> | null> {
  const mtime = app.vault.get(base)?.mtime ?? 0
  const held = baseCache.get(base)
  if (held && held.mtime === mtime) return held.config
  let config: Record<string, unknown> | null = null
  try {
    const parsed: unknown = parseYaml(await app.vault.read(base))
    config = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch {
    config = null
  }
  baseCache.set(base, { mtime, config })
  return config
}

/** The notes a note links to from its properties, with the property each link is in. */
function propertyLinks(app: App, note: string): { prop: string; dest: string }[] {
  const fm = app.metadata.get(note)?.frontmatter
  if (!fm) return []
  const out: { prop: string; dest: string }[] = []
  for (const [prop, value] of Object.entries(fm))
    for (const item of strings(value))
      for (const link of linksIn(item)) {
        const dest = app.metadata.resolve(link.target, note)
        if (dest && dest !== note) out.push({ prop, dest })
      }
  return out
}

/** The bases a note embeds (`![[Food.base]]`), as paths. */
function basesEmbedded(app: App, note: string): string[] {
  const links = app.metadata.get(note)?.links ?? []
  const found = new Set<string>()
  for (const link of links) {
    if (!/\.base$/i.test(link.target)) continue
    const dest = app.metadata.resolve(link.target, note)
    if (dest) found.add(dest)
  }
  return [...found]
}

function commonest<T>(items: T[]): [T, number] | null {
  const counts = new Map<T, number>()
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1])[0] ?? null
}

/** The family a property's values come from: named by a note, given by the Objects plugin, or found in the values used before. */
function findFamily(app: App, key: string, source: string, used: string[]): Family | null {
  const notes = app.metadata.notes()
  const membersOf = (hub: string | null, base: string | null) =>
    notes.filter((note) => note !== hub && note !== source && ((hub && propertyLinks(app, note).some((l) => l.dest === hub)) || (base && basesEmbedded(app, note).includes(base))))
  const finish = (hub: string | null, given: string | null, members: string[], title: string): Family | null => {
    if (!members.length) return null
    let base = given
    // A base most of the family embeds draws it, when none was named.
    if (!base) {
      const top = commonest(members.flatMap((note) => basesEmbedded(app, note)))
      if (top && top[1] >= Math.max(2, members.length * 0.5)) base = top[0]
    }
    const hubProp = hub ? (commonest(members.flatMap((note) => propertyLinks(app, note).filter((l) => l.dest === hub).map((l) => l.prop)))?.[0] ?? null) : null
    const embedders = base ? members.filter((note) => basesEmbedded(app, note).includes(base!)).length : 0
    return { title, hub, hubProp, base, embedsBase: embedders >= members.length * 0.6, members }
  }

  // 1. A note that names the property in its `values for`.
  for (const note of notes) {
    const fm = app.metadata.get(note)?.frontmatter
    if (!fm || !strings(fm['values for']).some((name) => fold(name) === fold(key))) continue
    const written = strings(fm['values base'])[0]
    const named = written ? (linksIn(written)[0]?.target ?? written) : null
    const base = (named && app.metadata.resolve(named, note)) || basesEmbedded(app, note)[0] || null
    return finish(note, base, membersOf(note, base), paths.stripExt(paths.basename(note)))
  }

  // 2. The objects of a type, for a property named after it.
  const related = app.services.get<{ suggestValues?(key: string, source: string): string[] }>('objects')?.suggestValues?.(key, source) ?? []
  if (related.length) {
    const members = related.flatMap(linksIn).map((link) => app.metadata.resolve(link.target, source)).filter((p): p is string => !!p)
    return finish(null, null, members, key)
  }

  // 3. What most of the values used before have in common.
  const dests = [...new Set(used)]
  if (dests.length < 2) return null
  const enough = Math.max(2, dests.length * 0.5)
  const base = commonest(dests.flatMap((note) => basesEmbedded(app, note)))
  const hub = commonest(dests.flatMap((note) => [...new Set(propertyLinks(app, note).map((l) => l.dest))]).filter((dest) => !/\.base$/i.test(dest)))
  const hubPath = hub && hub[1] >= enough ? hub[0] : null
  const basePath = base && base[1] >= enough ? base[0] : null
  if (!hubPath && !basePath) return null
  return finish(hubPath, basePath, membersOf(hubPath, basePath), paths.stripExt(paths.basename(basePath ?? hubPath!)))
}

function parseFilters(raw: unknown): Filter[] | null {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { and?: unknown }).and) ? (raw as { and: unknown[] }).and : raw === undefined ? [] : null
  if (!list) return null
  const out: Filter[] = []
  for (const item of list) {
    const text = typeof item === 'string' ? item.trim() : ''
    const call = /^file\.(hasTag|hasLink|inFolder)\(\s*"([^"]*)"\s*\)$/.exec(text)
    if (!call) return null
    if (call[1] === 'hasTag') out.push({ kind: 'tag', tag: fold(call[2].replace(/^#/, '')) })
    else if (call[1] === 'inFolder') out.push({ kind: 'folder', folder: call[2].replace(/\/$/, '') })
    else {
      const [target, sub = ''] = call[2].replace(/^\[\[|\]\]$/g, '').split('#')
      out.push({ kind: 'link', target, sub })
    }
  }
  return out
}

/** How the family is drawn: as its base's view named after the property (or its first), or from what its notes have. */
async function layoutOf(app: App, family: Family, key: string): Promise<Layout> {
  if (family.base) {
    const config = await readBase(app, family.base)
    const views = (Array.isArray(config?.views) ? config.views : []) as Record<string, unknown>[]
    const named = views.find((view) => typeof view.name === 'string' && fold(view.name) === fold(key))
    const view = named ?? views[0]
    if (view) {
      const image = typeof view.image === 'string' && /^(note\.)?[^.()]+$/.test(view.image) ? bareProp(view.image) : null
      const columns = (Array.isArray(view.order) ? view.order : []).map(String).filter((c) => c !== 'file.name' && c !== 'file.basename' && bareProp(c) !== image).map((c) => (c.startsWith('file.') ? c : bareProp(c)))
      const filters = (named && parseFilters(view.filters)) || []
      const tag = filters.find((f): f is { kind: 'tag'; tag: string } => f.kind === 'tag')?.tag ?? null
      return {
        mode: view.type === 'cards' ? 'cards' : 'table',
        image,
        columns: columns.slice(0, 4),
        ratio: Number(view.imageAspectRatio) > 0 ? Number(view.imageAspectRatio) : 0.6,
        contain: view.imageFit === 'contain',
        view: named ? String(named.name) : null,
        filters,
        tag,
      }
    }
  }
  // No base: a picture if many have one, and the properties most of them have.
  const fms = family.members.map((note) => app.metadata.get(note)?.frontmatter ?? {})
  const image = IMAGE_KEYS.find((name) => fms.filter((fm) => typeof fm[name] === 'string' && fm[name]).length >= Math.max(1, fms.length * 0.25)) ?? null
  const counts = new Map<string, number>()
  for (const fm of fms) for (const [name, value] of Object.entries(fm)) if (!empty(value) && (typeof value !== 'object' || Array.isArray(value))) counts.set(name, (counts.get(name) ?? 0) + 1)
  const columns = [...counts]
    .filter(([name, n]) => !PLUMBING.has(fold(name)) && name !== image && name !== key && n >= fms.length * 0.3)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name]) => name)
  return { mode: image ? 'cards' : 'table', image, columns, ratio: 0.6, contain: false, view: null, filters: [], tag: null }
}

function fitsFilters(app: App, note: string, filters: Filter[], base: string | null): boolean {
  if (!filters.length) return false
  const meta = app.metadata.get(note)
  return filters.every((filter) => {
    if (filter.kind === 'tag') return (meta?.tags ?? []).some((tag) => fold(tag) === filter.tag)
    if (filter.kind === 'folder') return note.startsWith(filter.folder + '/')
    const want = app.metadata.resolve(filter.target, base ?? note)
    return (meta?.links ?? []).some((link) => app.metadata.resolve(link.target, note) === want && (!filter.sub || fold(link.subpath.replace(/^#/, '')) === fold(filter.sub)))
  })
}

/**
 * How each picture loaded, kept for the session: the list is drawn again at every key typed and the preview at every
 * move of the pointer, and a picture the server could not make small (its answer is an error, which the browser does not
 * keep) would be asked for again each time, and shown only after waiting for that error once more.
 */
const pictures = new Map<string, 'small' | 'original' | 'broken'>()
/** The server's small copies are left alone for a minute after they failed several times in a row (the web out of its reach). */
let trouble = 0
let pausedUntil = 0

/** A picture: the server's small copy of it when it can make one, the picture itself when not; `null` when there is none or it is broken. */
function picture(app: App, raw: unknown, note: string, width: number, broken?: () => void): HTMLImageElement | null {
  const text = strings(raw)[0]?.replace(/^!?\[\[|\]\]$/g, '').split('|')[0] ?? ''
  if (!text) return null
  const web = /^https?:/i.test(text)
  const local = web ? null : app.metadata.resolve(text, note)
  const original = web ? text : local ? app.vault.url(local) : ''
  if (!original || pictures.get(original) === 'broken') return null
  const youtube = YOUTUBE.exec(text)
  // One size per kind of place (a row, a card, the preview), so that every drawing asks for the same address and the browser has it.
  const px = width <= 64 ? 128 : 400
  const small = youtube ? youtube[1] + 'mqdefault' + youtube[2] : local ? app.vault.thumbUrl(local, px) : app.vault.thumbWebUrl(original, px)
  const useSmall = pictures.get(original) !== 'original' && (!!youtube || Date.now() >= pausedUntil)
  const img = el('img', 'pick-img')
  img.alt = ''
  img.decoding = 'async'
  img.src = useSmall ? small : original
  img.addEventListener('load', () => {
    if (img.src === original) pictures.set(original, pictures.get(original) ?? 'original')
    else {
      pictures.set(original, 'small')
      trouble = 0
    }
  })
  img.addEventListener('error', () => {
    if (img.src !== original) {
      pictures.set(original, 'original')
      if (++trouble >= 4) pausedUntil = Date.now() + 60_000
      img.src = original
      return
    }
    pictures.set(original, 'broken')
    broken?.()
  })
  return img
}

/** A value as a cell shows it: stars for a rating, pills for tags, how long ago for a date, the site for an address. */
function cell(app: App, choice: Choice, column: string): HTMLElement {
  const box = el('span', 'pick-cell')
  const entry = choice.path ? app.vault.get(choice.path) : undefined
  const value = column === 'file.ctime' ? entry?.ctime : column === 'file.mtime' ? entry?.mtime : column === 'file.tags' ? choice.fm.tags : choice.fm[column]
  if (empty(value)) {
    box.classList.add('is-empty')
    return box
  }
  if (column === 'file.ctime' || column === 'file.mtime') {
    box.textContent = ago(Number(value))
    return box
  }
  if (RATING.test(column) && !Number.isNaN(Number(value))) {
    const n = Math.max(0, Math.min(5, Math.round(Number(value))))
    box.classList.add('pick-stars')
    box.append(el('b', '', '★'.repeat(n)), el('i', '', '★'.repeat(5 - n)))
    return box
  }
  if (/(^|\.)tags$/.test(column)) {
    box.classList.add('pick-pills')
    for (const tag of strings(value).slice(0, 3)) {
      const bare = tag.replace(/^#/, '')
      const pill = box.appendChild(el('span', 'pick-pill', bare))
      pill.style.setProperty('--tag-color', app.icons.css(app.icons.look('tag', bare)?.color))
    }
    return box
  }
  const text = strings(value).join(', ')
  if (typeof value === 'boolean') box.textContent = value ? '✓' : '—'
  else if (/^https?:\/\//.test(text)) {
    try {
      box.textContent = new URL(text).hostname.replace(/^www\./, '')
    } catch {
      box.textContent = text
    }
  } else if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    box.textContent = ago(Date.parse(text.length === 10 ? text + 'T12:00:00' : text))
    box.title = text
  } else {
    box.textContent = text.replace(WIKI, (_m: string, target: string, _sub: string, alias?: string) => alias ?? paths.basename(target))
    box.title = box.textContent
  }
  return box
}

const label = (column: string) => ({ 'file.ctime': 'создано', 'file.mtime': 'изменено', 'file.tags': 'теги' })[column] ?? column

/** Gives a value field its list of values; the list opens when the field is entered and narrows as it is typed in. */
export function attachPicker(options: PickerOptions): void {
  const { app, input, key, source } = options
  const tags = key === 'tags'
  let popup: HTMLElement | null = null
  let choices: Choice[] = []
  let family: Family | null = null
  let layout: Layout | null = null
  let gathered = false
  let shown: (Choice | 'new' | 'write')[] = []
  let at = -1
  let opening = 0
  let watch: ReturnType<typeof setInterval> | undefined
  const excerpts = new Map<string, string>()
  const modeKey = 'flint:picker:' + fold(key)
  const mode = (): Mode => (localStorage.getItem(modeKey) as Mode | null) ?? layout?.mode ?? (full ? 'cards' : 'table')

  /**
   * On a phone the choice is made on the whole screen: a bar with a way back and a search field of its own, then the
   * values (the family's cards or rows) as large as a finger needs. The note's field only opens it; typing is done in
   * the search field, and the phone's back button closes it with nothing chosen.
   */
  let full: { search: HTMLInputElement; pane: HTMLElement; onBack: () => void } | null = null
  /** Where the list is drawn: the popup itself, or the part of the whole screen below its bar. */
  const pane = () => full?.pane ?? popup
  /** What is typed to narrow the list: in the search field of the whole screen, or in the note's field. */
  const typedText = () => (full ? full.search.value : input.value)

  const close = () => {
    opening++
    popup?.remove()
    popup = null
    at = -1
    clearInterval(watch)
    if (full) {
      const { onBack } = full
      full = null
      window.removeEventListener('popstate', onBack)
      if (history.state?.flintPicker) history.back()
    }
  }

  /** What there is to choose from, worked out when the list opens. */
  const gather = async () => {
    const recent = new Map(app.positions.recent().map((path, i) => [path, i]))
    const idOf = (item: string) => {
      if (tags) return fold(item.replace(/^#/, ''))
      const link = linksIn(item)[0]
      return link ? (app.metadata.resolve(link.target, source) ?? item.trim()) : item.trim()
    }
    const taken = new Set((options.taken?.() ?? []).map(idOf))
    const byId = new Map<string, Choice>()
    const fresh = (value: string, labelText: string, path: string | null): Choice => ({
      value,
      label: labelText,
      path,
      fm: path ? (app.metadata.get(path)?.frontmatter ?? {}) : {},
      uses: 0,
      last: 0,
      lately: path ? (recent.get(path) ?? Infinity) : Infinity,
      fits: false,
      words: '',
    })
    const usedNotes: string[] = []
    for (const note of app.metadata.notes()) {
      if (note === source) continue
      const raw = app.metadata.get(note)?.frontmatter?.[key]
      if (empty(raw)) continue
      const day = dayOf(app, note)
      for (const item of Array.isArray(raw) ? raw : [raw]) {
        if (typeof item !== 'string' && typeof item !== 'number') continue
        const text = String(item).trim()
        const links = tags ? [] : linksIn(text)
        const parts = links.length ? links.map((link) => ({ text: link.text, link })) : text ? [{ text, link: null }] : []
        for (const { text: part, link } of parts) {
          const dest = link ? app.metadata.resolve(link.target, note) : null
          if (dest) usedNotes.push(dest)
          const id = tags ? fold(part.replace(/^#/, '')) : (dest ?? part)
          if (!id || taken.has(id)) continue
          let choice = byId.get(id)
          if (!choice) {
            choice = tags
              ? fresh(id, id, null)
              : dest
                ? // Written as the other notes write it, when it leads to the same note from here too; else the shortest link.
                  fresh(link && app.metadata.resolve(link.target, source) === dest ? link.text : '[[' + app.metadata.linkText(dest, source) + ']]', link?.alias ?? paths.stripExt(paths.basename(dest)), dest)
                : fresh(part, link?.alias ?? (link ? link.target : part), null)
            byId.set(id, choice)
          }
          choice.uses++
          choice.last = Math.max(choice.last, day)
        }
      }
    }
    family = tags ? null : findFamily(app, key, source, usedNotes)
    layout = family ? await layoutOf(app, family, key) : null
    if (family) for (const note of family.members) if (!byId.has(note) && !taken.has(note)) byId.set(note, fresh('[[' + app.metadata.linkText(note, source) + ']]', paths.stripExt(paths.basename(note)), note))
    choices = [...byId.values()]
    for (const choice of choices) {
      choice.words = ' ' + fold([choice.label, ...(choice.path ? (app.metadata.get(choice.path)?.aliases ?? []) : [])].join(' '))
      if (family && layout && choice.path) choice.fits = fitsFilters(app, choice.path, layout.filters, family.base)
    }
    gathered = true
  }

  const open = async () => {
    const ticket = ++opening
    await gather()
    if (ticket !== opening || (!full && document.activeElement !== input)) return
    draw()
  }

  /** The choices that match what is typed, best first. */
  const ranked = (): Choice[] => {
    const typed = fold(typedText())
    const now = Date.now()
    const recency = (c: Choice) => (c.last ? 3 * Math.exp(-(now - c.last) / (30 * DAY)) : 0)
    const quality = (c: Choice) => (!typed ? 1 : fold(c.label).startsWith(typed) ? 3 : c.words.includes(' ' + typed) ? 2 : c.words.includes(typed) ? 1 : 0)
    return choices
      .map((c) => ({ c, q: quality(c), w: c.uses + recency(c) }))
      .filter((one) => one.q > 0)
      .sort((a, b) => b.q - a.q || Number(b.c.fits) - Number(a.c.fits) || a.c.lately - b.c.lately || b.w - a.w || a.c.label.localeCompare(b.c.label))
      .map((one) => one.c)
  }

  const place = () => {
    if (!popup) return
    if (!input.isConnected) return close()
    if (full) return
    const box = input.getBoundingClientRect()
    const rich = popup.classList.contains('pick')
    const width = rich ? Math.min(RICH_WIDTH, window.innerWidth - 32) : Math.min(560, Math.max(260, box.width))
    popup.style.width = rich ? width + 'px' : ''
    popup.style.minWidth = rich ? '' : Math.max(260, box.width) + 'px'
    popup.style.left = Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) + 'px'
    const below = window.innerHeight - box.bottom - 12
    const above = box.top - 12
    const limit = rich ? richHeight() : SUGGEST_HEIGHT
    if (below >= Math.min(limit, 300) || below >= above) {
      popup.style.top = box.bottom + 4 + 'px'
      popup.style.bottom = ''
      popup.style.maxHeight = Math.max(160, Math.min(limit, below)) + 'px'
    } else {
      popup.style.top = ''
      popup.style.bottom = window.innerHeight - box.top + 4 + 'px'
      popup.style.maxHeight = Math.max(160, Math.min(limit, above)) + 'px'
    }
  }

  /** A new note of the family, named as typed, made where its newest notes are and linked as they are. */
  const create = async (name: string) => {
    const fam = family
    if (!fam) return
    const clean = name.replace(/[\\/:*?"<>|#^[\]]/g, ' ').replace(/\s+/g, ' ').trim()
    if (!clean) return
    const newest = [...fam.members].sort((a, b) => (app.vault.get(b)?.ctime ?? 0) - (app.vault.get(a)?.ctime ?? 0)).slice(0, 10)
    const folder = commonest(newest.map((note) => paths.dirname(note)))?.[0] ?? (fam.hub ? paths.dirname(fam.hub) : '')
    const target = app.vault.uniquePath(folder === '.' ? '' : folder, clean, 'md')
    const head: string[] = []
    if (fam.hub && fam.hubProp) head.push(fam.hubProp + ':', '  - ' + JSON.stringify('[[' + app.metadata.linkText(fam.hub, target) + ']]'))
    if (layout?.tag) head.push('tags:', '  - ' + layout.tag)
    const body = fam.embedsBase && fam.base ? '![[' + paths.basename(fam.base) + ']]\n' : ''
    const text = (head.length ? '---\n' + head.join('\n') + '\n---\n\n' : '') + body
    try {
      await app.creation.createDraft({ path: target, text })
    } catch (err) {
      app.notice('Не удалось создать «' + clean + '»: ' + (err instanceof Error ? err.message : String(err)))
      return
    }
    const bare = paths.stripExt(paths.basename(target))
    const alone = !app.metadata.notes().some((note) => note !== target && fold(paths.stripExt(paths.basename(note))) === fold(bare))
    gathered = false
    const link = '[[' + (alone ? bare : target.slice(0, -3)) + ']]'
    input.value = link
    options.pick(link)
    app.notice('Создано: ' + bare + ' — в «' + fam.title + '»')
  }

  // The field is given the value chosen before it is written: writing moves the focus away, and the field then reports
  // a change of its own, which must say the same thing (an emptied field would undo the choice).
  const choose = (item: Choice | 'new' | 'write') => {
    const typed = typedText().trim()
    close()
    if (item === 'new') return void create(typed)
    if (item === 'write') {
      // A value of its own, typed on the whole screen of a phone: written as typed.
      input.value = typed
      return options.pick(typed)
    }
    input.value = item.value
    options.pick(item.value)
  }

  /** The note under the pointer or the arrows, larger: its picture, its properties, how it was used, the start of its text. */
  const preview = () => {
    const pane = popup?.querySelector<HTMLElement>('.pick-preview')
    if (!pane) return
    const item = shown[at] ?? shown[0]
    pane.replaceChildren()
    if (item === 'write') return
    if (!item || item === 'new') {
      pane.append(el('div', 'pick-preview-empty', item === 'new' ? 'Новая заметка появится в «' + (family?.title ?? '') + '»' : 'Ничего не выбрано'))
      return
    }
    if (layout?.image && item.path) {
      const cover = pane.appendChild(el('div', 'pick-preview-cover'))
      const stand = () => cover.replaceChildren(placeholder(item, 'pick-preview-stand'))
      const img = picture(app, item.fm[layout.image], item.path, 300, stand)
      if (img) cover.append(img)
      else stand()
    }
    pane.append(el('div', 'pick-preview-title', item.label))
    pane.append(el('div', 'pick-preview-used', item.uses ? 'В «' + key + '» ' + times(item.uses) + ' · последний — ' + ago(item.last) : 'Ещё не было в «' + key + '»'))
    const props = el('div', 'pick-preview-props')
    for (const [name, value] of Object.entries(item.fm)) {
      if (PLUMBING.has(fold(name)) || name === layout?.image || empty(value) || (typeof value === 'object' && !Array.isArray(value))) continue
      if (props.childElementCount >= 12) break
      props.append(el('span', 'pick-preview-name', label(name)), cell(app, item, name))
    }
    if (props.childElementCount) pane.append(props)
    if (!item.path) return
    const path = item.path
    const excerpt = pane.appendChild(el('div', 'pick-preview-text', excerpts.get(path) ?? ''))
    if (excerpts.has(path)) return
    app.vault.read(path).then(
      (text) => {
        const plain = text
          .replace(/^---[\s\S]*?\n---[^\n]*\n?/, '')
          .replace(/\x60{3}[\s\S]*?\x60{3}|!\[\[[^\]]*\]\]|<[^>]+>/g, ' ')
          .replace(WIKI, (_m: string, target: string, _sub: string, alias?: string) => alias ?? paths.basename(target))
          .replace(/^[#>\-*\s]+|[*_=~]+/gm, '')
          .replace(/\s+/g, ' ')
          .trim()
        excerpts.set(path, plain.slice(0, 280) + (plain.length > 280 ? '…' : ''))
        if (excerpt.isConnected) excerpt.textContent = excerpts.get(path) ?? ''
      },
      () => {},
    )
  }

  /** What stands for a note with no picture: its icon, or its first letter. */
  const placeholder = (item: Choice, className = ''): HTMLElement => {
    const own = item.path ? app.icons.look('file', item.path) : undefined
    const node = own?.icon ? app.icons.draw(own.icon, own.color) : el('span', 'pick-initial', item.label.slice(0, 1).toUpperCase())
    if (className) node.classList.add(className)
    return node
  }

  const light = () => {
    popup?.querySelectorAll<HTMLElement>('[data-at]').forEach((node) => node.classList.toggle('is-active', Number(node.dataset.at) === at))
    popup?.querySelector<HTMLElement>('[data-at="' + at + '"]')?.scrollIntoView({ block: 'nearest' })
    preview()
  }

  const hover = (row: HTMLElement, i: number) => {
    row.onmousemove = () => {
      if (at === i) return
      at = i
      light()
    }
  }

  const draw = () => {
    const typed = typedText().trim()
    const list = ranked()
    const fam = family
    const lay = layout
    if (!popup) {
      popup = document.body.appendChild(el('div', 'props-suggest'))
      // The field keeps the focus whatever is pressed in the list: a choice, the switch of the view, the scroll bar.
      popup.addEventListener('mousedown', (event) => event.preventDefault())
      clearInterval(watch)
      watch = setInterval(place, 400)
    }
    popup.classList.toggle('pick', !!fam && !!lay)
    const into0 = pane()!
    into0.replaceChildren()
    at = -1
    if (!fam || !lay) {
      // Values with no family: a short list (before anything is typed only a few: it must not cover the note), each with how it was used.
      // On the whole screen of a phone there is room for more, and what is typed can be written as it is.
      shown = list.slice(0, typed ? 40 : full ? 40 : 7)
      if (full && typed && !list.some((c) => fold(c.label) === fold(typed) || fold(c.value) === fold(typed))) shown.unshift('write')
      if (!shown.length) {
        if (!full) return close()
        into0.append(el('div', 'pick-nothing', choices.length ? 'Ничего не нашлось' : 'Значений ещё не было — напишите своё в поле сверху'))
        return
      }
      // The whole screen says whose value is chosen: the note's field it came from is hidden under it.
      if (full) into0.append(el('div', 'pick-section', choices.length && !typed ? 'Было в «' + key + '»' : '«' + key + '»'))
      shown.forEach((item, i) => {
        if (item === 'new') return
        if (item === 'write') {
          const row = into0.appendChild(el('button', 'pick-new'))
          row.dataset.at = String(i)
          row.append(app.icons.draw('check'), el('span', '', 'Записать «' + typed + '»'))
          row.onmousedown = () => choose('write')
          return
        }
        const row = into0.appendChild(el('button', 'props-suggest-row'))
        row.dataset.at = String(i)
        const look = tags ? app.icons.look('tag', item.label) : item.path ? app.icons.look('file', item.path) : undefined
        const name = row.appendChild(el('span', 'props-suggest-name', item.label))
        if (look?.icon) name.prepend(Object.assign(app.icons.draw(look.icon, look.color), { className: 'icon props-suggest-icon' }))
        const meta = row.appendChild(el('span', 'pick-meta'))
        if (item.uses > 1) meta.append(el('span', 'pick-count', '×' + item.uses))
        if (item.last) meta.append(el('span', '', ago(item.last)))
        if (item.path) meta.append(app.icons.draw('link'))
        row.onmousedown = () => choose(item)
        hover(row, i)
      })
      place()
      return
    }

    const cards = mode() === 'cards'
    const exact = list.some((c) => fold(c.label) === fold(typed))
    const top = list.slice(0, typed ? 60 : cards ? 36 : 40)
    // What this property took before comes first, under its own heading, before anything is typed.
    const used = typed ? [] : top.filter((c) => c.uses > 0)
    const rest = typed ? top : top.filter((c) => c.uses === 0)
    shown = [...used, ...rest, ...(typed && !exact ? (['new'] as const) : [])]

    // The head: whose values these are, how many, and the switch between cards and a table.
    const head = into0.appendChild(el('div', 'pick-head'))
    const look = fam.hub ? app.icons.look('file', fam.hub) : fam.base ? app.icons.look('file', fam.base) : undefined
    head.append(app.icons.draw(look?.icon ?? (lay.image ? 'gallery-vertical-end' : 'table'), look?.color))
    const title = head.appendChild(el('span', 'pick-title', fam.title))
    if (lay.view && fold(lay.view) !== fold(fam.title)) title.append(el('span', 'pick-view', ' · ' + lay.view))
    head.append(el('span', 'pick-total', typed ? list.length + ' из ' + choices.length : String(choices.length)))
    const switcher = head.appendChild(el('div', 'pick-modes'))
    for (const [m, icon, hint] of [
      ['cards', 'layout-grid', 'Карточки'],
      ['table', 'table', 'Таблица'],
    ] as const) {
      const button = switcher.appendChild(el('button', 'pick-mode' + (mode() === m ? ' is-on' : '')))
      button.title = hint
      button.dataset.mode = m
      button.append(app.icons.draw(icon))
      button.onclick = () => {
        localStorage.setItem(modeKey, m)
        draw()
      }
    }

    const body = into0.appendChild(el('div', 'pick-body'))
    const scroller = body.appendChild(el('div', 'pick-list' + (cards ? ' is-cards' : '')))
    const columns = lay.columns
    if (cards) scroller.style.setProperty('--pick-ratio', String(1 / lay.ratio))
    else scroller.style.setProperty('--pick-cols', (lay.image ? '44px ' : '') + 'minmax(150px, 2fr) ' + columns.map(() => 'minmax(56px, 1fr) ').join('') + 'minmax(84px, auto)')
    if (!cards && shown.length) {
      const header = scroller.appendChild(el('div', 'pick-row pick-header'))
      if (lay.image) header.append(el('span'))
      header.append(el('span', '', 'Название'), ...columns.map((c) => el('span', '', label(c))), el('span', 'pick-usage', 'в «' + key + '»'))
    }
    const grid = () => (cards ? scroller.appendChild(el('div', 'pick-grid')) : scroller)
    let into = grid()
    shown.forEach((item, i) => {
      if (used.length && (i === 0 || i === used.length)) {
        scroller.append(el('div', 'pick-section', i === 0 ? 'Было в «' + key + '»' : 'Ещё в «' + fam.title + '»'))
        into = grid()
      }
      if (item === 'write') return
      if (item === 'new') {
        const row = scroller.appendChild(el('button', 'pick-new'))
        row.dataset.at = String(i)
        row.append(app.icons.draw('plus'), el('span', '', 'Создать «' + typed + '» в «' + fam.title + '»'))
        row.onmousedown = () => choose('new')
        hover(row, i)
        return
      }
      const row = into.appendChild(el('button', 'props-suggest-row ' + (cards ? 'pick-card' : 'pick-row')))
      row.dataset.at = String(i)
      if (item.fits) row.classList.add('is-fit')
      if (lay.image) {
        const cover = row.appendChild(el('span', 'pick-cover' + (lay.contain ? ' is-contain' : '')))
        // A picture that does not come gives its place to the note's icon (or its first letter), not to an empty box.
        const stand = () => cover.replaceChildren(placeholder(item))
        const img = item.path ? picture(app, item.fm[lay.image], item.path, cards ? 200 : 64, stand) : null
        if (img) cover.append(img)
        else stand()
      }
      const name = row.appendChild(el('span', 'props-suggest-name', item.label))
      const own = !lay.image && item.path ? app.icons.look('file', item.path) : undefined
      if (own?.icon) name.prepend(Object.assign(app.icons.draw(own.icon, own.color), { className: 'icon props-suggest-icon' }))
      if (cards) {
        const star = columns.find((c) => RATING.test(c))
        const line = row.appendChild(el('span', 'pick-card-meta'))
        if (star && !empty(item.fm[star])) line.append(cell(app, item, star))
        if (item.uses) line.append(el('span', 'pick-count', '×' + item.uses + (item.last ? ' · ' + ago(item.last) : '')))
      } else {
        for (const column of columns) row.append(cell(app, item, column))
        row.append(el('span', 'pick-usage', item.uses ? '×' + item.uses + ' · ' + ago(item.last) : ''))
      }
      row.onmousedown = () => choose(item)
      hover(row, i)
    })
    if (!shown.length) scroller.append(el('div', 'pick-nothing', 'Ничего не нашлось'))
    // A phone has no room beside the list for the larger look at a note, and no arrows to move by.
    if (!full) body.append(el('aside', 'pick-preview'))
    const foot = into0.appendChild(el('div', 'pick-foot'))
    if (!full) foot.append(el('span', '', '↑↓ выбрать · Enter вставить · Esc закрыть'))
    if (fam.base) {
      const base = fam.base
      const openBase = foot.appendChild(el('button', 'pick-open', 'Открыть ' + paths.basename(base)))
      openBase.onclick = () => {
        close()
        void app.workspace.openFile(base)
      }
    }
    place()
    preview()
  }

  /** How many cards stand in a row: the arrows up and down move by a row. */
  const perRow = () => {
    const cardsShown = [...(popup?.querySelectorAll<HTMLElement>('.pick-card') ?? [])]
    if (cardsShown.length < 2) return 1
    const top = cardsShown[0].offsetTop
    const n = cardsShown.findIndex((card) => card.offsetTop !== top)
    return n < 0 ? cardsShown.length : n
  }

  const phone = () => document.documentElement.classList.contains('mobile')

  /** Opens the choice on the whole screen of a phone (see `full`). */
  const openFull = () => {
    if (full) return
    popup?.remove()
    popup = document.body.appendChild(el('div', 'props-suggest pick-full'))
    popup.setAttribute('role', 'dialog')
    popup.setAttribute('aria-modal', 'true')
    popup.setAttribute('aria-label', 'Значение «' + key + '»')
    const bar = popup.appendChild(el('div', 'pick-full-top'))
    const back = bar.appendChild(el('button', 'pick-full-back'))
    back.setAttribute('aria-label', 'Назад')
    back.append(app.icons.draw('arrow-left'))
    back.onclick = () => close()
    const search = bar.appendChild(el('input', 'pick-full-search'))
    search.type = 'search'
    search.placeholder = tags ? 'Найти или добавить тег' : 'Найти или написать своё'
    search.enterKeyHint = 'done'
    search.addEventListener('input', () => gathered && draw())
    search.addEventListener('keydown', keys)
    const area = popup.appendChild(el('div', 'pick-full-pane'))
    clearInterval(watch)
    const onBack = () => close()
    full = { search, pane: area, onBack }
    // The phone's back button (and the browser's) closes the choice first, before it leaves the note.
    history.pushState({ flintPicker: true }, '', location.href)
    window.addEventListener('popstate', onBack)
    // The note's field gives way: its keyboard goes down and the values are seen whole; the search field is touched to type.
    input.blur()
  }

  // A phone's keyboard does not come up for the note's field, which only opens the whole screen.
  input.addEventListener('pointerdown', () => {
    if (phone()) input.inputMode = 'none'
  })
  input.addEventListener('focus', () => {
    if (phone()) openFull()
    void open()
  })
  input.addEventListener('input', () => {
    if (gathered && popup) draw()
    else void open()
  })
  input.addEventListener('blur', () => {
    // Leaving for the search field of the whole screen does not close it.
    if (full) return
    close()
    gathered = false
  })
  input.addEventListener('keydown', (event) => keys(event))
  function keys(event: KeyboardEvent): void {
    if (event.key === 'Escape') return close()
    if (full && event.key === 'Enter' && at < 0 && shown.length && typedText().trim()) {
      // Enter in the search field takes the best match, or what is typed.
      event.preventDefault()
      return choose(shown[0])
    }
    if (!popup || !shown.length) return
    const cards = !!popup.querySelector('.pick-card')
    const down = event.key === 'ArrowDown'
    const up = event.key === 'ArrowUp'
    const step = down ? (cards ? perRow() : 1) : up ? -(cards ? perRow() : 1) : cards && event.key === 'ArrowRight' ? 1 : cards && event.key === 'ArrowLeft' ? -1 : 0
    if (step) {
      event.preventDefault()
      at = at < 0 ? (step > 0 ? 0 : shown.length - 1) : Math.max(0, Math.min(shown.length - 1, at + step))
      light()
    } else if (event.key === 'Enter' && at >= 0) {
      event.preventDefault()
      choose(shown[at])
    }
  }
}
