// The optional runtime lives outside the application and vault. Loading it never uses the network.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'

export const digest = value => createHash('sha256').update(value).digest('hex')
const dimensions = 384
const skip = /^(!?\[\[[^\]]+\]\]|!?\[[^\]]*\]\([^)]*\)|https?:\/\/\S+|[-| :]+)$/
const clean = text => text.replace(/!\[\[[^\]]+\]\]|https?:\/\/\S+|\^\w+$/g, ' ')
  .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1').replace(/[*#_`|]/g, ' ').replace(/\s+/g,' ').trim()

/** Keep the original text for quotations, and the zero-based line for navigation. */
export function passages(markdown) {
  const list = []
  const lines = markdown.split(/\r?\n/)
  let yaml = lines[0]?.trim() === '---'
  let fence = '', comment = false
  let pending = ''
  let start = 0
  const flush = () => {
    const input = clean(pending)
    if (input.length >= 12 && /\p{L}/u.test(input)) list.push({ line: start, text: pending, input })
    pending = ''
  }
  for (let line = 0; line < lines.length; line++) {
    let text = lines[line].trim()
    if (yaml) {
      if (line && /^(---|\.\.\.)$/.test(text)) yaml = false
      continue
    }
    if (fence) {
      if (text.startsWith(fence) && !text.replaceAll(fence[0], '').trim()) fence = ''
      continue
    }
    const block = text.match(/^`{3,}|^~{3,}/)
    if (block) { flush(); fence = block[0]; continue }
    if (comment || text.includes('%%')) {
      const parts = text.split('%%')
      text = parts.filter((_, i) => i % 2 === Number(comment)).join(' ').trim()
      if (parts.length % 2 === 0) comment = !comment
    }
    if (!text || skip.test(text)) { if (pending.length > 130) flush(); continue }
    if (/^#{1,6}\s/.test(text) || pending.length + text.length > 420) flush()
    while (text.length > 440) {
      const head = text.slice(0, 420)
      const stop = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '))
      const end = stop >= 160 ? stop + 1 : head.lastIndexOf(' ') > 200 ? head.lastIndexOf(' ') : 420
      start = line
      pending = text.slice(0, end)
      flush()
      text = text.slice(end).trimStart()
    }
    if (!pending) start = line
    pending += (pending ? '\n' : '') + text
    if (pending.length >= 260) flush()
  }
  flush()
  return list
}

export async function model(dir) {
  const require = createRequire(path.join(dir, 'package.json'))
  const ort = require('onnxruntime-node')
  const { Tokenizer } = require('@huggingface/tokenizers')
  const tokenizer = new Tokenizer(require('./tokenizer.json'), require('./tokenizer_config.json'))
  const session = await ort.InferenceSession.create(path.join(dir, 'model_quantized.onnx'), {
    intraOpNumThreads: 3, interOpNumThreads: 1,
    extra: { session: { 'intra_op.allow_spinning': '0' } },
  })
  // E5 asymmetric retrieval uses different prefixes and mean pooling over non-padding tokens.
  return async function embed(texts, prefix = 'passage: ') {
    const tokens = texts.map(text => {
      const ids = tokenizer.encode(prefix + text).ids
      return ids.length > 192 ? [...ids.slice(0,191), 2] : ids
    })
    const width = Math.max(...tokens.map(ids => ids.length))
    const tensor = (fill = 0n) => new ort.Tensor('int64', new BigInt64Array(width * tokens.length).fill(fill), [tokens.length, width])
    const input_ids = tensor(1n), attention_mask = tensor()
    tokens.forEach((ids, i) => {
      input_ids.data.set(ids.map(BigInt), i * width)
      attention_mask.data.fill(1n, i * width, i * width + ids.length)
    })
    const result = await session.run({ input_ids, attention_mask, token_type_ids: tensor() })
    const all = result.last_hidden_state.data
    return tokens.map((ids, i) => {
      const vector = new Float32Array(dimensions)
      for (let t = 0; t < ids.length; t++) {
        const offset = (i * width + t) * dimensions
        for (let j = 0; j < dimensions; j++) vector[j] += all[offset + j]
      }
      const norm = Math.hypot(...vector) || 1
      for (let j = 0; j < dimensions; j++) vector[j] /= norm
      return vector
    })
  }
}

// One cache file per note. The digest next to a vector lets edits reuse unchanged passages.
// The cache contains no source text or paths. No cached row is searchable without its live note.
export function documentIndex(cache, file, text) {
  const rows = passages(text)
  const target = path.join(cache, digest(file))
  const old = new Map()
  const stride = 32 + dimensions * 4
  try {
    const bytes = fs.readFileSync(target)
    for (let i = 0; i + stride <= bytes.length; i += stride) {
      const chunk = bytes.subarray(i+32, i+stride)
      old.set(bytes.toString('hex',i,i+32), new Float32Array(chunk.buffer, chunk.byteOffset, dimensions))
    }
  } catch { /* Missing cache is the first run. */ }
  for (const row of rows) {
    row.key = digest(row.input)
    row.vector = old.get(row.key)
  }
  const pending = rows.filter(row => !row.vector)
  return { rows, pending, async step(embed) {
    const batch = pending.slice(0, 6)
    const vectors = await embed(batch.map(row => row.input))
    batch.forEach((row, i) => row.vector = vectors[i])
    pending.splice(0, batch.length)
    if (!pending.length) {
      const data = Buffer.concat(rows.flatMap(row => [Buffer.from(row.key,'hex'), Buffer.from(row.vector.buffer,row.vector.byteOffset,row.vector.byteLength)]))
      const temp = target + '.' + process.pid
      fs.writeFileSync(temp, data, { mode: 0o600 })
      fs.renameSync(temp, target)
    }
  } }
}
