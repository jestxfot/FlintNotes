// The local language model for «Продолжи» and markup suggestions: llama.cpp (CPU build) and one GGUF model.
// Only fixed public artifacts are downloaded and checked by SHA-256. Notes never leave the machine.
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const folder = path.resolve(process.env.FLINT_LLM_DIR || path.join(process.env.FLINT_STATE_DIR || '.service', 'llm'))
const runtime = {
  url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-ubuntu-x64.tar.gz',
  sha: '9dfd06783e12d2d03db426fa77497f380acea847b8b3ce1c24b9d6b11b401e9b',
  dir: 'llama-b13171',
}
const model = {
  url: 'https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/a06e946bb6b655725eafa393f4a9745d460374c9/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
  sha: '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597',
  file: 'model.gguf',
}

const hash = file => new Promise((resolve, reject) => {
  const sum = createHash('sha256')
  fs.createReadStream(file).on('data', chunk => sum.update(chunk)).on('end', () => resolve(sum.digest('hex'))).on('error', reject)
})

/** Large files over a shaky line: resume where the last attempt stopped. */
async function fetch(url, target, sha) {
  if (fs.existsSync(target) && await hash(target) === sha) return
  const part = target + '.part'
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync('curl', ['--fail', '--location', '--continue-at', '-', '--retry', '5', '--retry-all-errors', '--output', part, url], { stdio: 'inherit' })
      break
    } catch (error) {
      if (attempt >= 30) throw error
      console.log('Связь прервалась, продолжаю загрузку… (' + attempt + ')')
    }
  }
  if (await hash(part) !== sha) {
    fs.rmSync(part, { force: true })
    throw new Error('Не совпала контрольная сумма ' + path.basename(target) + '. Запустите установку ещё раз.')
  }
  fs.renameSync(part, target)
}

fs.mkdirSync(folder, { recursive: true })
const archive = path.join(folder, 'llama.tar.gz')
await fetch(runtime.url, archive, runtime.sha)
fs.rmSync(path.join(folder, 'bin'), { recursive: true, force: true })
fs.mkdirSync(path.join(folder, 'bin'))
execFileSync('tar', ['-xzf', archive, '-C', path.join(folder, 'bin'), '--strip-components=1'], { stdio: 'inherit' })
await fetch(model.url, path.join(folder, model.file), model.sha)

// A short run proves the binary starts on this processor and the model loads.
const server = path.join(folder, 'bin', 'llama-server')
// (llama-cli only talks now; a one-shot run is llama-completion's job.)
const smoke = spawnSync(path.join(folder, 'bin', 'llama-completion'), ['-m', path.join(folder, model.file), '-p', 'Скажи «готово».', '-n', '8', '-no-cnv', '--no-warmup', '-t', '4'], {
  env: { ...process.env, LD_LIBRARY_PATH: path.join(folder, 'bin') }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 180000,
})
if (smoke.status !== 0 || !fs.existsSync(server) || !smoke.stdout.trim()) {
  console.error(String(smoke.stderr ?? '').split('\n').slice(-15).join('\n'))
  throw new Error('Модель не ответила')
}
console.log('Локальная модель готова: ' + folder)
