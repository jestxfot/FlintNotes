import { parse } from './grammar'
import { checksum, hints, Index, normal, verdict, type Hint, type Near, type Verdict } from './hints'

/**
 * Everything heavy runs here, away from the editor: reading notes into claims, finding hints, judging sentences.
 * The page sends notes as they come and asks questions; it never waits on a parse while the author types.
 */
export type Request =
  | { type: 'notes'; notes: [string, string][] }
  | { type: 'remove'; files: string[] }
  | { type: 'hints'; id: number; paragraph: string; script: string; doc: string; named: string[]; linked: string[]; videos: string[]; near: Near[]; dismissed: string[] }
  | { type: 'verdicts'; id: number; script: string; sentences: string[]; videos: string[]; dismissed: string[] }
export type Response =
  | { id: number; hints: Hint[] }
  | { id: number; verdicts: (Verdict | null)[] }

const index = new Index()
let said = { sum: -1, text: '' }
const verdicts = new Map<string, Verdict | null>()

export function handle(message: Request): Response | undefined {
  switch (message.type) {
    case 'notes':
      for (const [file, text] of message.notes) if (!index.has(file, text)) index.set(file, text, parse(file, text))
      verdicts.clear()
      return
    case 'remove':
      for (const file of message.files) index.remove(file)
      verdicts.clear()
      return
    case 'hints': {
      const sum = checksum(message.doc)
      if (sum !== said.sum) said = { sum, text: normal(message.doc) }
      return { id: message.id, hints: hints(index, {
        paragraph: message.paragraph, script: message.script, said: said.text, near: message.near,
        named: new Set(message.named), linked: new Set(message.linked), videos: new Set(message.videos), dismissed: new Set(message.dismissed),
      }) }
    }
    case 'verdicts': {
      const videos = new Set(message.videos), dismissed = new Set(message.dismissed)
      if (verdicts.size > 6000) verdicts.clear()
      return { id: message.id, verdicts: message.sentences.map(sentence => {
        const key = message.script + '\n' + sentence
        let found = verdicts.get(key)
        if (found === undefined) verdicts.set(key, found = verdict(index, sentence, message.script, videos, dismissed))
        return found
      }) }
    }
  }
}

const scope = globalThis as unknown as { postMessage?: (data: unknown) => void; onmessage?: unknown; document?: unknown }
if (typeof scope.document === 'undefined' && typeof scope.postMessage === 'function' && 'WorkerGlobalScope' in globalThis) {
  scope.onmessage = (event: MessageEvent<Request>) => {
    const answer = handle(event.data)
    if (answer) scope.postMessage!(answer)
  }
}
