import { fork, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { SemanticRequest, SemanticResult } from '../shared/protocol'
import type { NoteStore } from './search'

const dir = path.resolve(process.env.FLINT_SEMANTIC_DIR || path.join(process.env.FLINT_STATE_DIR || '.service', 'semantic'))
const unavailable: SemanticResult = { ready: 0, total: 0, notes: 0, matches: [], unavailable: true }

// Only the regular NoteStore can supply text. The worker never opens paths supplied by a client.
class Engine {
  readonly child: ChildProcess
  private known = new Map<string, Map<string, string>>()
  private pending = new Map<number, (result: SemanticResult) => void>()
  private serial = 0
  private idle?: NodeJS.Timeout

  constructor() {
    this.child = fork(new URL('./semantic-worker.mjs', import.meta.url), [dir], { execArgv: [], serialization: 'advanced' })
    this.child.on('message', message => {
      const { id, result } = message as { id: number; result: SemanticResult }
      this.pending.get(id)?.(result ?? unavailable)
    })
    this.child.once('error', () => this.close())
    this.child.once('exit', () => this.close())
  }

  close() {
    if (engine === this) engine = undefined
    clearTimeout(this.idle)
    this.child.kill()
    for (const finish of this.pending.values()) finish(unavailable)
  }

  async search(root: string, store: NoteStore, request: SemanticRequest) {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.close(), 5 * 60_000).unref()
    const vault = createHash('sha256').update(root).digest('hex')
    const texts = await store.snapshot()
    if (!this.child.connected) return unavailable
    const known = this.known.get(vault) ?? new Map<string, string>()
    this.known.set(vault, known)
    const changed: [string, string][] = []
    const scope: string[] = []
    const selected = request.files && new Set(request.files)
    for (const [file, text] of texts) {
      if (file === request.exclude || (selected && !selected.has(file))) continue
      scope.push(file)
      if (known.get(file) !== text) {
        changed.push([file, text])
        known.set(file, text)
      }
    }
    const removed = [...known.keys()].filter(file => !texts.has(file))
    for (const file of removed) known.delete(file)
    const id = ++this.serial
    return new Promise<SemanticResult>(resolve => {
      const timeout = setTimeout(() => this.close(), 60_000)
      this.pending.set(id, result => {
        clearTimeout(timeout)
        this.pending.delete(id)
        resolve(result)
      })
      this.child.send({ id, vault, query: request.query, changed, removed, scope }, err => { if (err) this.close() })
    })
  }
}
let engine: Engine | undefined
export function semanticSearch(root: string, store: NoteStore, request: SemanticRequest) {
  if (!existsSync(path.join(dir, 'model_quantized.onnx'))) return unavailable
  return (engine ??= new Engine()).search(root, store, request)
}
