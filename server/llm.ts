import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { LlmRequest } from '../shared/protocol'

// The local language model (scripts/llm-install.mjs): llama.cpp's server on a loopback port, started on the
// first request and stopped after ten idle minutes, so its memory (about 3 GB) is held only while it is used.
// The notes never leave the machine: the page sends the few lines a request needs, the model answers here.
const dir = path.resolve(process.env.FLINT_LLM_DIR || path.join(process.env.FLINT_STATE_DIR || '.service', 'llm'))
const binary = path.join(dir, 'bin', 'llama-server')
const model = path.join(dir, 'model.gguf')
const IDLE = 10 * 60_000

export const llmAvailable = () => existsSync(binary) && existsSync(model)

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer().once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo
      probe.close(() => resolve(port))
    })
  })
}

class Engine {
  child?: ChildProcess
  port = 0
  started: Promise<void>
  private idle?: NodeJS.Timeout
  private queue: Promise<unknown> = Promise.resolve()

  constructor() {
    this.started = this.start()
  }

  private async start() {
    this.port = await freePort()
    // One thread is left to the server and the page: the model must not make the notes slow.
    const threads = String(Math.max(2, os.cpus().length - 1))
    this.child = spawn(binary, ['-m', model, '--host', '127.0.0.1', '--port', String(this.port), '-t', threads, '-c', '8192', '-np', '1', '--no-webui'], {
      env: { ...process.env, LD_LIBRARY_PATH: path.dirname(binary) }, stdio: 'ignore',
    })
    this.child.once('exit', () => { if (engine === this) engine = undefined })
    const until = Date.now() + 180_000
    while (Date.now() < until) {
      if (this.child.exitCode !== null) throw new Error('Модель не запустилась')
      const ok = await fetch('http://127.0.0.1:' + this.port + '/health').then(r => r.ok, () => false)
      if (ok) return
      await new Promise(resolve => setTimeout(resolve, 500))
    }
    throw new Error('Модель не успела загрузиться')
  }

  close() {
    clearTimeout(this.idle)
    this.child?.kill()
    if (engine === this) engine = undefined
  }

  /** One answer at a time: the processor is the limit, and a second request would only slow the first. */
  async *complete(request: LlmRequest, signal: AbortSignal): AsyncGenerator<string> {
    clearTimeout(this.idle)
    let release!: () => void
    const turn = this.queue.then(() => new Promise<void>(resolve => (release = resolve)))
    const before = this.queue
    this.queue = turn
    await before
    try {
      await this.started
      signal.throwIfAborted()
      const res = await fetch('http://127.0.0.1:' + this.port + '/v1/chat/completions', {
        method: 'POST', signal, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          messages: request.messages, stream: true, cache_prompt: true,
          max_tokens: Math.min(request.max_tokens ?? 400, 1200), temperature: request.temperature ?? 0.6,
          ...(request.json ? { response_format: { type: 'json_object' } } : {}),
        }),
      })
      if (!res.ok || !res.body) throw new Error('Модель ответила ошибкой ' + res.status)
      const decoder = new TextDecoder()
      let rest = ''
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        rest += decoder.decode(chunk, { stream: true })
        const lines = rest.split('\n')
        rest = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data:')) continue
          const data = line.slice(5).trim()
          if (data === '[DONE]') return
          const delta = JSON.parse(data).choices?.[0]?.delta?.content
          if (delta) yield delta
        }
      }
    } finally {
      release()
      this.idle = setTimeout(() => this.close(), IDLE).unref()
    }
  }
}

let engine: Engine | undefined

export function llmComplete(request: LlmRequest, signal: AbortSignal) {
  return (engine ??= new Engine()).complete(request, signal)
}

export function llmStop() {
  engine?.close()
}
