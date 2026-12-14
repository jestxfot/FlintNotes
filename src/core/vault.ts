import type { LlmRequest, SemanticRequest, SemanticResult, DirListing, ExternalPluginInfo, RemoteEvent, Tier, VaultEntry, VaultInfo } from '../../shared/protocol'
import { cardOfHtml, youtubeCard, type Card } from '../../shared/cards'
import { desktop } from './desktop'
import { Events } from './events'
import { join } from './path'
import { pause } from './pause'
import type { CachedMetadata } from './parse-markdown'

export type { DirListing, Tier, VaultEntry, VaultInfo }

type VaultEvents = {
  create: [entry: VaultEntry]
  modify: [entry: VaultEntry]
  delete: [entry: VaultEntry]
  /** This app saved text into a file. Reported before `modify`, with the text itself. */
  written: [entry: VaultEntry, text: string]
  /** A file was created by this app just now (not by another program or by sync). */
  'created-here': [entry: VaultEntry]
  rename: [entry: VaultEntry, oldPath: string]
}

/**
 * The vault this page shows, as the address names it: the first part of the path,
 * `http://localhost:4600/<vault>/Folder/Note`. Empty until it is known (a bare address,
 * or an address from before vaults had names in it): then the vault opened last is used.
 */
let vaultInAddress = ''
try {
  vaultInAddress = decodeURIComponent(location.pathname.split('/')[1] ?? '')
} catch {
  vaultInAddress = ''
}
const named = () => (vaultInAddress ? `&vault=${encodeURIComponent(vaultInAddress)}` : '')
const url = (route: string, path: string) => `/api/${route}?path=${encodeURIComponent(path)}${named()}`

/** The address of a vault's own page. */
/** FlintNotes for the phones of the home network, as the server has it. */
export interface PhoneAccess {
  on: boolean
  port: number
  /** Why it does not listen, if it was to. */
  error: string | null
  key: string | null
  /** `http://address:port` of this computer, the likeliest first. */
  addresses: string[]
}

export const vaultAddress = (name: string) => `/${encodeURIComponent(name)}/`

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

/** Thrown when the server did not answer at all: it is not running, or is being restarted. */
export class ServerDown extends Error {
  constructor() {
    super('Сервер FlintNotes не отвечает. Запустите FlintNotes заново')
  }
}

/** Whether the server answers, for everyone who would otherwise each report the same failure. */
export const connection = Object.assign(new Events<{ change: [online: boolean]; build: [build: string] }>(), {
  online: true,
  /** The build of the server answering, and whether a launcher replaces it with each new build (from its greeting). */
  server: null as { build: string; updates: boolean } | null,
})
function setOnline(online: boolean): void {
  if (connection.online === online) return
  connection.online = online
  connection.trigger('change', online)
}

async function request(input: string, init?: RequestInit): Promise<Response> {
  let res: Response
  try {
    // Every request says which vault it is about; a header may only carry plain letters, so the name is encoded.
    const headers = vaultInAddress ? { ...(init?.headers as Record<string, string> | undefined), 'x-flint-vault': encodeURIComponent(vaultInAddress) } : init?.headers
    res = await fetch(input, { ...init, headers })
  } catch (err) {
    // A request the page itself gave up on (a search typed over) says nothing of the server.
    if (init?.signal?.aborted) throw err
    // The browser says only "Failed to fetch"; what happened is that nobody is listening.
    setOnline(false)
    throw new ServerDown()
  }
  setOnline(true)
  if (!res.ok) throw new Error((await res.text()) || res.statusText)
  return res
}

/** The vault: every file and folder of the notes directory, kept in sync with the disk. */
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

export class Vault extends Events<VaultEvents> {
  name = ''
  /** The name the vault goes by in addresses. */
  urlName = ''
  /** Absolute path of the vault's folder on disk. */
  path = ''
  /** Who this page is for (see `Tier`): what belongs to the server itself is shown only to `admin`. */
  tier: Tier = 'admin'
  /** Obsidian's settings folders found in the vault (`.obsidian`, ...), the most recently used first. */
  obsidianConfigs: string[] = []
  private entries = new Map<string, VaultEntry>()

  /**
   * Finds out which vault the page is for. This comes before everything else: the settings,
   * the layout and the files are all asked of that vault by its name.
   */
  async identify(): Promise<void> {
    const asked = vaultInAddress
    // The first part of the address may not be a vault at all: a bare address, or one from before
    // vaults were named in it (`/Folder/Note`). The server says which vault is meant; then the address is put right.
    vaultInAddress = ''
    const where: { known: boolean; name: string } = await (await request(`/api/where?name=${encodeURIComponent(asked)}`)).json()
    vaultInAddress = where.name
    const info: { name: string; path: string; tier?: Tier; obsidianConfigs?: string[] } = await (await request('/api/vault')).json()
    vaultInAddress = info.name
    this.urlName = info.name
    if (!where.known) history.replaceState(null, '', `/${encodeURIComponent(info.name)}${asked ? location.pathname : '/'}${location.search}${location.hash}`)
    this.name = info.name
    this.path = info.path
    this.tier = info.tier ?? 'admin'
    this.obsidianConfigs = info.obsidianConfigs ?? []
  }

  async load(): Promise<void> {
    await this.sync()
    const source = new EventSource(`/api/events?vault=${encodeURIComponent(this.urlName)}`)
    let connected = false
    source.onopen = () => {
      setOnline(true)
      // Changes made while the connection was down were missed, so re-read the tree.
      if (connected) void this.sync()
      connected = true
    }
    // The stream of changes breaks the moment the server goes away, and comes back by itself.
    source.onerror = () => setOnline(false)
    source.onmessage = (message) => {
      const event: RemoteEvent = JSON.parse(message.data)
      if (event.type === 'hello') {
        connection.server = { build: event.build, updates: !!event.updates }
        connection.trigger('build', event.build)
      }
      // The watcher's late word about a path this app has just moved away from would bring a ghost of the file back.
      else if (event.type === 'upsert') !this.leftJustNow(event.entry.path) && this.upsert(event.entry)
      else if (event.type === 'resync') void this.sync()
      else this.remove(event.path)
    }
  }

  /** Plugins kept in the vault itself (`.flint/plugins`). */
  async externalPlugins(): Promise<ExternalPluginInfo[]> {
    return (await request('/api/plugins')).json()
  }

  /** The vaults the user has opened before. */
  async vaults(): Promise<VaultInfo[]> {
    return (await request('/api/vaults')).json()
  }

  /** Makes a folder known as a vault (creating it if asked) and tells its name, to go to its address. */
  async openVault(path: string, create = false): Promise<VaultInfo> {
    return (await request('/api/vaults/open', json({ path, create }))).json()
  }

  /** The folders under `path` on the server's disk (the roots a vault may be opened in, with none given), for choosing a vault. */
  async dirs(path?: string): Promise<DirListing> {
    return (await request(`/api/dirs${path ? `?path=${encodeURIComponent(path)}` : ''}`)).json()
  }

  /** Removes a vault from the list without touching its folder. */
  async forgetVault(path: string): Promise<VaultInfo[]> {
    return (await request('/api/vaults/forget', json({ path }))).json()
  }

  get(path: string): VaultEntry | undefined {
    return this.entries.get(path)
  }

  all(): VaultEntry[] {
    return [...this.entries.values()]
  }

  files(): VaultEntry[] {
    return this.all().filter((entry) => entry.kind === 'file')
  }

  /**
   * URL the browser can load the file from, e.g. for `<img src>`. It names the file's version (its time
   * and size), so the browser keeps a picture and shows it again at once, until the file changes.
   */
  url(path: string): string {
    const entry = this.entries.get(path)
    return entry ? `${url('file', path)}&v=${Math.round(entry.mtime)}-${entry.size}` : url('file', path)
  }

  async read(path: string): Promise<string> {
    return (await request(url('file', path))).text()
  }

  /** The texts of several notes at once (at most 500), as the server holds them. */
  async texts(paths: string[]): Promise<Record<string, string>> {
    return (await request('/api/texts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ paths }) })).json()
  }

  async readBinary(path: string): Promise<ArrayBuffer> {
    return (await request(url('file', path))).arrayBuffer()
  }

  /** Programs that templates of this vault may run (their names), and the file where they are allowed. */
  async systemCommands(): Promise<{ file: string; vault: string; commands: string[] }> {
    return (await request('/api/system-commands')).json()
  }

  /** Runs an allowed program in the vault's folder; `env` reaches it as environment variables. */
  async exec(name: string, env: Record<string, unknown> = {}): Promise<string> {
    const res = await request('/api/exec', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, env }) })
    return ((await res.json()) as { output: string }).output
  }

  /** Whether the app starts with the computer: the Windows app does it by the system's own list, which only the app reaches. */
  async autostart(): Promise<{ supported: boolean; enabled: boolean; file?: string; reason?: string }> {
    if (!desktop) return { supported: false, enabled: false, reason: 'Запуск вместе с компьютером настраивается в приложении FlintNotes для Windows' }
    return { supported: true, ...(await desktop.autostart()) }
  }

  async setAutostart(enabled: boolean): Promise<{ supported: boolean; enabled: boolean; file?: string }> {
    if (!desktop) throw new Error('Запуск вместе с компьютером настраивается в приложении FlintNotes для Windows')
    return { supported: true, ...(await desktop.setAutostart(enabled)) }
  }

  /** How the server reaches the web (`system`, `off` or a proxy's address), and the proxy this computer has, if any. */
  async proxy(): Promise<{ proxy: string; computer: string | null }> {
    return this.answer(await request('/api/proxy'))
  }

  /** Chooses how the server reaches the web; it is remembered for the next starts too. */
  async setProxy(proxy: string): Promise<{ proxy: string }> {
    return this.answer(await request('/api/proxy', json({ proxy })))
  }

  /** Whether phones of the home network may open FlintNotes, on which port, with which key, at which addresses of this computer. */
  async phone(): Promise<PhoneAccess> {
    return this.answer(await request('/api/phone'))
  }

  /** Turns the phones' access on or off, moves it to another port, or makes a new key that shuts out the phones let in before. */
  async setPhone(change: { on?: boolean; port?: number; newKey?: boolean }): Promise<PhoneAccess> {
    return this.answer(await request('/api/phone', json(change)))
  }

  /** The server's answer; a server started before an update does not know newer requests and sends the page instead. */
  private async answer<T>(res: Response): Promise<T> {
    if (!(res.headers.get('content-type') ?? '').includes('json')) throw new Error('Сервер FlintNotes запущен в старой версии. Закройте его окно и запустите FlintNotes заново')
    return res.json()
  }

  /** Asks the server to make a web request, which a page itself may not make to another site. */
  async requestUrl(options: { url: string; method?: string; headers?: Record<string, string>; body?: string; contentType?: string }): Promise<{ status: number; headers: Record<string, string>; text: string }> {
    return (await request('/api/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(options) })).json()
  }

  /** A video's card read from its pages as the desktop app fetched them (the oEmbed answer and the watch page); `null` where it could not. */
  private async videoByWindow(address: string): Promise<Card | null> {
    const [embed, page] = await Promise.all([desktop!.fetchPage!(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(address)}`).catch(() => null), desktop!.fetchPage!(address).catch(() => null)])
    const card = youtubeCard(embed?.status === 200 ? embed.text : null, page ? { status: page.status, text: page.text } : { error: 'приложение не получило страницу видео' })
    return card ? { url: address, title: card.title, description: card.description, author: card.author, image: card.image, favicon: 'https://www.youtube.com/favicon.ico', ...(card.problem ? { problem: card.problem } : {}) } : null
  }

  /** What a web page says about itself: title, description, picture. */
  async unfurl(address: string): Promise<Card> {
    const server = () => request(`/api/unfurl?url=${encodeURIComponent(address)}`).then((res) => res.json())
    const isVideo = /^https?:\/\/((www|m|music)\.)?(youtube\.com|youtu\.be)\//i.test(address)
    // The desktop app reaches sites that the home server may not (its line to the web is often not the computer's): it fetches the page
    // and the card is read from it here, the way the server reads a page it fetched. Both are asked at once and the first card wins:
    // a site that one of them cannot reach (an 8-12 s wait for a timeout) does not hold up the card the other already has.
    if (desktop?.fetchPage && !isVideo) {
      const fetchPage = desktop.fetchPage
      const byWindow = fetchPage(address).then(
        (got) => {
          if (!got) throw new Error('не адрес открытого интернета')
          if (got.error) throw new Error(got.error)
          if (got.status !== 200) throw new Error(`сайт ответил ${got.status}${got.text ? '' : ' без страницы'}`)
          const card = cardOfHtml(address, got.text, got.url)
          if (!card.title && !card.description) throw new Error(`на странице нет названия и описания (${got.text.length} зн., вероятно, это проверка «вы не робот»)`)
          return card
        },
        (err) => Promise.reject(new Error(`приложение не ответило: ${errorText(err)}`)),
      )
      try {
        return await Promise.any([byWindow, server()])
      } catch (err) {
        // Both reasons are told: the server's, and what the app met (a card that stays empty must say whether the app tried).
        const [fromWindow, fromServer] = ((err as AggregateError).errors ?? [err, err]) as unknown[]
        throw new Error(`${errorText(fromServer)}. Окно приложения: ${errorText(fromWindow)}`)
      }
    }
    if (!isVideo) return server()
    // A video site is asked by the browser itself as well: it lets pages ask it (its answer says so), and the
    // browser reaches it the way it opens the site, through whatever proxy or VPN it uses, where the server may
    // not get through. The browser's answer has the title, channel and frame; only the server can read the
    // description under the video from its page. Both are asked at once, and each gives what it has.
    const fromBrowser = fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(address)}`, { signal: AbortSignal.timeout(6000) }).then(async (res) => {
      if (!res.ok) throw new Error(String(res.status))
      return (await res.json()) as { title?: string; author_name?: string; thumbnail_url?: string }
    })
    // The server may be a long time failing (a site it cannot reach waits out its own timeouts): its answer is noted
    // whenever it comes, but the card does not wait for it beyond a moment once the browser has the video.
    let serverFailed: unknown
    const fromServer = (desktop?.fetchPage ? this.videoByWindow(address) : Promise.resolve(null)).then((card) => card ?? server()).catch((err) => ((serverFailed = err), null))
    const video = await fromBrowser.then((one) => (one.title ? one : null), () => null)
    if (!video) {
      const page = await fromServer
      if (page) return page
      throw serverFailed ?? new Error('Страница не ответила')
    }
    const page = await Promise.race([fromServer, new Promise<null>((resume) => setTimeout(() => resume(null), desktop?.fetchPage ? 8000 : 2500))])
    const author = video.author_name ?? page?.author ?? ''
    // Why the video's own description is missing: the server's word, or that the server did not answer.
    const problem = page?.problem ?? (serverFailed ? errorText(serverFailed) : page ? undefined : 'сервер не успел прочитать описание')
    return {
      ...(problem && !(page?.description && page.description !== author) ? { problem } : {}),
      url: address,
      title: video.title ?? page?.title ?? '',
      // The video's own description if the server could read it; its channel otherwise.
      description: page?.description && page.description !== author ? page.description : author,
      author,
      image: video.thumbnail_url ?? page?.image ?? '',
      favicon: 'https://www.youtube.com/favicon.ico',
    }
  }


  /** Every way the server has to a page, tried one by one: for finding out why a page does not open for it. */
  async netCheck(address: string): Promise<{ build: string; platform: string; steps: { step: string; ok: boolean; ms: number; result: string }[] }> {
    return (await request(`/api/net-check?url=${encodeURIComponent(address)}`)).json()
  }

  /** The local language model's answer as a stream of text (server/llm.ts); null when no model is installed. */
  async complete(body: LlmRequest, signal?: AbortSignal): Promise<ReadableStream<Uint8Array> | null> {
    const res = await fetch('/api/llm', { ...json(body), signal, headers: { 'content-type': 'application/json', ...(vaultInAddress ? { 'x-flint-vault': encodeURIComponent(vaultInAddress) } : {}) } })
    if (res.status === 503) return null
    if (!res.ok || !res.body) throw new Error((await res.text()) || res.statusText)
    return res.body
  }

  async searchSemantic(body: SemanticRequest, signal?: AbortSignal): Promise<SemanticResult> {
    return (await request('/api/search/semantic', { ...json(body), signal })).json()
  }

  /** What the server's search of the notes' text says of the typed words (server/search.ts); the page keeps the rest of the search. */
  async searchText<T>(body: unknown, signal?: AbortSignal): Promise<T> {
    return (await request('/api/search/text', { ...json(body), signal })).json()
  }

  /** The sizes (width, height) of picture files of this vault, from their headers (`/api/image-sizes`): what is not a picture is left out. */
  async imageSizes(paths: string[]): Promise<Record<string, [number, number]>> {
    return (await request('/api/image-sizes', json({ paths }))).json()
  }

  /** The address of a small copy of a picture of this vault, made by the server (`/api/thumb`); `width` in pixels of the screen. */
  thumbUrl(path: string, width: number): string {
    const entry = this.get(path)
    return `${url('thumb', path)}&w=${width}${entry ? `&v=${Math.round(entry.mtime)}-${entry.size}` : ''}`
  }

  /** The same for a picture of the web; the server fetches it the way it reaches the web (through the proxy of the settings). */
  thumbWebUrl(address: string, width: number): string {
    return `/api/thumb?url=${encodeURIComponent(address)}&w=${width}`
  }

  /** Names of the files in a folder, hidden folders included (`.obsidian/...`); empty if there is no such folder. */
  async list(path: string): Promise<string[]> {
    return (await request(url('list', path))).json()
  }

  /** Reads the text of every note in one request, calling `each` as they arrive. */
  async readNotes(each: (path: string, text: string) => void): Promise<void> {
    const reader = (await request('/api/notes')).body!.getReader()
    const decoder = new TextDecoder()
    let rest = ''
    let sliceStart = performance.now()
    for (;;) {
      const { done, value } = await reader.read()
      const lines = (rest + decoder.decode(value, { stream: !done })).split('\n')
      // The last piece is a line still being received.
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (!line) continue
        const note = JSON.parse(line)
        each(note.path, note.text)
        // Megabytes of notes can arrive at once. Pausing every few milliseconds
        // lets the page answer clicks and typing while they are processed.
        if (performance.now() - sliceStart > 8) {
          await pause()
          sliceStart = performance.now()
        }
      }
      if (done) break
    }
  }

  /**
   * What the server read of every note, calling `each` as the entries arrive: the index entry (links, tags, headings, properties),
   * the outline (list items and fields at their own lines) and the word count. The texts themselves are not sent.
   */
  async readIndex(each: (note: { path: string; meta: CachedMetadata; outline: string; words: number }) => void): Promise<void> {
    const reader = (await request('/api/index')).body!.getReader()
    const decoder = new TextDecoder()
    let rest = ''
    let sliceStart = performance.now()
    for (;;) {
      const { done, value } = await reader.read()
      const lines = (rest + decoder.decode(value, { stream: !done })).split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) {
        if (!line) continue
        each(JSON.parse(line))
        if (performance.now() - sliceStart > 8) {
          await pause()
          sliceStart = performance.now()
        }
      }
      if (done) break
    }
  }

  /** Reads a file that may not exist, such as a config file under `.flint`. */
  async readOptional(path: string): Promise<string | null> {
    const res = await request(`${url('file', path)}&optional=1`)
    return res.status === 204 ? null : res.text()
  }

  async write(
    path: string,
    data: string | ArrayBuffer,
    options: { create?: boolean; keepalive?: boolean } = {},
  ): Promise<VaultEntry> {
    // Written here anew, the path is a file again.
    this.left.delete(path)
    this.writing.set(path, (this.writing.get(path) ?? 0) + 1)
    let entry: VaultEntry
    try {
      const res = await request(url('file', path) + (options.create ? '&create=1' : ''), {
        method: 'PUT',
        body: data,
        keepalive: options.keepalive,
      })
      entry = await res.json()
    } finally {
      const left = (this.writing.get(path) ?? 1) - 1
      if (left) this.writing.set(path, left)
      else this.writing.delete(path)
    }
    if (!path.startsWith('.')) {
      if (typeof data === 'string') {
        // Text this app wrote is no news from outside: the views showing the file get it as it is
        // ('written'), instead of each reading it back from the server as a change made elsewhere.
        const known = this.entries.has(entry.path)
        this.entries.set(entry.path, entry)
        if (!known) this.trigger('create', entry)
        this.trigger('written', entry, data)
      } else this.upsert(entry)
      // The server refuses `create` for a file that exists, so a success means this
      // app made the file. (The file watcher may already have reported it.)
      if (options.create) this.trigger('created-here', entry)
    }
    return entry
  }

  /** Creates a new file, failing if one already exists at `path`. */
  create(path: string, data = ''): Promise<VaultEntry> {
    return this.write(path, data, { create: true })
  }

  async createFolder(path: string): Promise<VaultEntry> {
    this.left.delete(path)
    const entry: VaultEntry = await (await request(url('folder', path), { method: 'POST' })).json()
    this.upsert(entry)
    return entry
  }

  /** First free path of the form `folder/base.ext`, `folder/base 1.ext`, ... */
  uniquePath(folder: string, base: string, ext = ''): string {
    const suffix = ext ? `.${ext}` : ''
    let path = join(folder, base + suffix)
    for (let i = 1; this.entries.has(path); i++) path = join(folder, `${base} ${i}${suffix}`)
    return path
  }

  // Rename and trash update the local state before the server answers. The file
  // watcher may report the change first, and applying it late would look like an
  // unrelated delete to listeners (closing the open tab, for instance).
  /** Paths this app moved files away from a moment ago, and when. */
  private left = new Map<string, number>()
  private leftJustNow(path: string): boolean {
    const at = this.left.get(path)
    if (at === undefined) return false
    if (Date.now() - at < 4000) return true
    this.left.delete(path)
    return false
  }

  async rename(from: string, to: string): Promise<void> {
    for (const entry of this.within(from)) {
      const moved = { ...entry, path: to + entry.path.slice(from.length) }
      this.left.set(entry.path, Date.now())
      this.left.delete(moved.path)
      this.entries.delete(entry.path)
      this.entries.set(moved.path, moved)
      this.trigger('rename', moved, entry.path)
    }
    await this.orResync(
      request('/api/rename', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ from, to }),
      }),
    )
  }

  /** Moves a file or folder to the vault's `.trash`. */
  async trash(path: string): Promise<void> {
    this.remove(path)
    await this.orResync(request(url('file', path), { method: 'DELETE' }))
  }

  private async orResync(action: Promise<unknown>): Promise<void> {
    try {
      await action
    } catch (err) {
      await this.sync()
      throw err
    }
  }

  private async sync(): Promise<void> {
    const list: VaultEntry[] = await (await request('/api/tree')).json()
    const present = new Set(list.map((entry) => entry.path))
    for (const entry of this.all()) {
      if (!present.has(entry.path) && this.entries.delete(entry.path)) this.trigger('delete', entry)
    }
    for (const entry of list) this.upsert(entry)
  }

  /** Files this app is writing right now: the watcher's word about them is the echo of that write. */
  private writing = new Map<string, number>()

  private upsert(entry: VaultEntry): void {
    const previous = this.entries.get(entry.path)
    this.entries.set(entry.path, entry)
    if (!previous) this.trigger('create', entry)
    else if (this.writing.has(entry.path)) return
    else if (entry.kind === 'file' && (previous.mtime !== entry.mtime || previous.size !== entry.size)) {
      this.trigger('modify', entry)
    }
  }

  private remove(path: string): void {
    for (const entry of this.within(path)) {
      this.entries.delete(entry.path)
      this.trigger('delete', entry)
    }
  }

  /** The entry at `path` plus everything inside it. */
  private within(path: string): VaultEntry[] {
    return this.all().filter((entry) => entry.path === path || entry.path.startsWith(`${path}/`))
  }
}
