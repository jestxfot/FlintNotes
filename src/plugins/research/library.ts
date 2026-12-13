import { path, whenQuiet, type App } from '../../api'
import type { Hint, Near, Verdict } from './hints'
import type { Request, Response } from './worker'
import { stems } from './words'

/** Archives, backups and the AI's own memory are not the author's knowledge. */
export function backup(file: string) {
  return /(?:^|\/)(?:_?archives?|архив(?:ы)?|память ии|примеры flintnotes|_?backups?|резервные копии|корзина)(?:\/|$)|(?:\.bak|[ _—-](?:backup|резервная копия|копия)(?: \d+)?)\.md$/i.test(file)
}

/**
 * Past videos: notes in the given folders, or linking to the base of the same name (`[[Done.base]]`).
 * A link to `InProgress.base` or a draft status keeps a script out. Embedding the base on a home page does not make that page a video.
 */
export function archive(app: App, folders: string[]) {
  const bases = folders.map(folder => folder.split('/').at(-1) + '.base')
  return app.metadata.notes().filter(file => {
    const meta = app.metadata.get(file)
    const links = meta?.links.filter(link => !link.embed).map(link => link.target.split('/').at(-1)) ?? []
    if (links.includes('InProgress.base') || /^(in[- ]?progress|draft|черновик)$/i.test(String(meta?.frontmatter?.status))) return false
    return folders.some(folder => file.startsWith(folder + '/')) || bases.some(base => links.includes(base))
  })
}

const ignored = (file: string) => backup(file) || /(?:^|\/)(?:AGENTS|CLAUDE|README)\.md$/i.test(file)

type Ask = Extract<Request, { id: number }>
type Question = Ask extends infer A ? A extends Ask ? Omit<A, 'id'> : never : never
type Port = { post(message: Request): void; listen(answer: (message: Response) => void): void; close(): void }

/** A worker of its own when the page can have one; the same code in place otherwise. */
function port(): Port {
  if (typeof Worker === 'function') {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    return {
      post: message => worker.postMessage(message),
      listen: answer => { worker.onmessage = event => answer(event.data) },
      close: () => worker.terminate(),
    }
  }
  let answer: (message: Response) => void = () => {}
  const handler = import('./worker')
  return {
    post: message => void handler.then(({ handle }) => { const out = handle(message); if (out) answer(out) }),
    listen: fn => { answer = fn },
    close: () => {},
  }
}

/**
 * What the vault knows, kept up to date in the background: claims of every note
 * (`grammar.ts`, parsed in `worker.ts`), names of notes, past videos. Built once when
 * first asked, then a note at a time as notes change; nothing is done while the author types.
 */
export class Library {
  private names: { file: string; words: Set<string> }[] = []
  private building?: Promise<void>
  private stale = new Set<string>()
  private link?: Port
  private serial = 0
  private waiting = new Map<number, (answer: Response) => void>()
  private videoCache?: { at: number; script: string; list: string[] }
  folders = ['Done']
  dismissed = new Set<string>()
  indexed = false

  constructor(private app: App) {
    this.dismissed = new Set(app.state.get<string[]>('research-dismissed', []))
  }

  private get worker() {
    if (!this.link) {
      this.link = port()
      this.link.listen(answer => { this.waiting.get(answer.id)?.(answer); this.waiting.delete(answer.id) })
    }
    return this.link
  }

  private ask<T extends Response>(message: Question, signal?: AbortSignal): Promise<T> {
    const id = ++this.serial
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, answer => resolve(answer as T))
      signal?.addEventListener('abort', () => { this.waiting.delete(id); reject(signal.reason) }, { once: true })
      this.worker.post({ ...message, id } as Request)
    })
  }

  /** The index is built on first use; edits elsewhere are taken in when input is quiet. */
  ready() {
    return this.building ??= this.build()
  }

  watch() {
    const { app } = this
    const flush = whenQuiet(() => void this.refresh(), 1500)
    const changed = (file: string) => {
      if (!this.building || !file.endsWith('.md')) return
      this.stale.add(file)
      flush()
    }
    const offs = [
      app.metadata.on('changed', changed),
      app.metadata.on('resolved', what => { if (what.names) this.names = [] }),
      app.vault.on('delete', entry => { if (this.building) this.worker.post({ type: 'remove', files: [entry.path] }) }),
      app.vault.on('rename', (entry, from) => { if (this.building) this.worker.post({ type: 'remove', files: [from] }); changed(entry.path) }),
    ]
    return () => { flush.cancel(); offs.forEach(off => off()); this.link?.close() }
  }

  private async build() {
    const files = this.app.metadata.notes().filter(file => !ignored(file))
    for (let i = 0; i < files.length; i += 40) {
      const texts = await this.app.metadata.readMany(files.slice(i, i + 40))
      this.worker.post({ type: 'notes', notes: [...texts] })
    }
    this.indexed = true
  }

  private async refresh() {
    const files = [...this.stale].filter(file => !ignored(file) && this.app.vault.get(file))
    this.stale.clear()
    const texts = await this.app.metadata.readMany(files)
    if (texts.size) this.worker.post({ type: 'notes', notes: [...texts] })
  }

  /** Notes named in the text by their title or one of their aliases. */
  named(text: string) {
    if (!this.names.length) {
      for (const file of this.app.metadata.notes()) {
        if (ignored(file)) continue
        for (const name of [path.stripExt(path.basename(file)), ...(this.app.metadata.get(file)?.aliases ?? [])]) {
          const words = stems(name)
          if (words.size && [...words].some(w => w.length >= 4)) this.names.push({ file, words })
        }
      }
    }
    const own = stems(text)
    return [...new Set(this.names.filter(n => [...n.words].every(w => own.has(w))).map(n => n.file))]
  }

  linked(script: string) {
    const out = new Set(this.app.metadata.resolvedLinks.get(script)?.keys() ?? [])
    const front = this.app.metadata.get(script)?.frontmatter?.link
    for (const raw of Array.isArray(front) ? front : [front]) {
      const name = String(raw ?? '').match(/\[\[([^|#\]]+)/)?.[1]
      const target = name && this.app.metadata.resolve(name, script)
      if (target) out.add(target)
    }
    return [...out]
  }

  videos(script: string) {
    const cached = this.videoCache
    if (cached && cached.script === script && Date.now() - cached.at < 60_000) return cached.list
    const list = archive(this.app, this.folders.length ? this.folders : ['Done']).filter(file => file !== script)
    this.videoCache = { at: Date.now(), script, list }
    return list
  }

  /** The meaning model, if the server has it. It is asked for a second and a half at most: the hints never wait on it longer. */
  private async near(paragraph: string, script: string, signal: AbortSignal): Promise<{ near: Near[]; pending: boolean }> {
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), 1500)
    signal.addEventListener('abort', () => timeout.abort(), { once: true })
    try {
      const result = await this.app.vault.searchSemantic({ query: paragraph.slice(0, 700), exclude: script }, timeout.signal)
      if (result.unavailable) return { near: [], pending: false }
      // While the model is still reading the vault the answer is partial: the caller asks again later.
      return { near: result.matches, pending: result.ready < result.total }
    } catch {
      return { near: [], pending: !signal.aborted && timeout.signal.aborted }
    } finally {
      clearTimeout(timer)
    }
  }

  async hints(paragraph: string, script: string, doc: { toString(): string }, signal: AbortSignal): Promise<{ hints: Hint[]; pending: boolean }> {
    const [{ near, pending }] = await Promise.all([this.near(paragraph, script, signal), this.ready()])
    signal.throwIfAborted()
    const answer = await this.ask<{ id: number; hints: Hint[] }>({
      type: 'hints', paragraph, script, near, doc: doc.toString(),
      named: this.named(paragraph), linked: this.linked(script), videos: this.videos(script), dismissed: [...this.dismissed],
    }, signal)
    return { hints: answer.hints, pending }
  }

  /** Verdicts on sentences of a script, in the same order; null where there is nothing to mark. */
  async verdicts(sentences: string[], script: string, signal?: AbortSignal): Promise<(Verdict | null)[]> {
    if (!sentences.length) return []
    const answer = await this.ask<{ id: number; verdicts: (Verdict | null)[] }>({ type: 'verdicts', script, sentences, videos: this.videos(script), dismissed: [...this.dismissed] }, signal)
    return answer.verdicts
  }

  dismiss(key: string) {
    this.dismissed.add(key)
    this.app.state.set('research-dismissed', [...this.dismissed].slice(-500))
  }
}
