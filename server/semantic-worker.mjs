import path from 'node:path'
import fs from 'node:fs'
import { model, documentIndex } from './semantic-model.mjs'

const dir = process.argv[2]
const embed = model(dir)
const vaults = new Map()
const recent = new Map()
let priority = []
let busy = false
let queue = Promise.resolve()

async function index() {
  if (busy) return
  busy = true
  try {
    const run = await embed
    for (;;) {
      let next = priority.find(doc => doc.pending.length)
      if (!next) for (const docs of vaults.values()) {
        for (const doc of docs.values()) if (doc.pending.length) { next = doc; break }
        if (next) break
      }
      if (!next) break
      await next.step(run)
      await new Promise(resolve => setImmediate(resolve))
    }
  } catch (error) {
    console.error('Ошибка индекса модели', error.message)
    process.exit(1)
  } finally { busy = false }
}

function similarity(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i]
  return sum
}

async function answer({ id, vault, query, changed, removed, scope }) {
  const cache = path.join(dir, 'cache-e5-v1', vault)
  fs.mkdirSync(cache, { recursive: true })
  const docs = vaults.get(vault) ?? new Map()
  vaults.set(vault, docs)
  for (const file of removed) docs.delete(file)
  for (const [file, text] of changed) docs.set(file, documentIndex(cache, file, text))
  priority = scope.map(file => docs.get(file)).filter(doc => doc.pending.length)
  const run = await embed
  let vector = recent.get(query)
  if (!vector) {
    ;[vector] = await run([query], 'query: ')
    if (recent.size >= 24) recent.delete(recent.keys().next().value)
    recent.set(query, vector)
  }
  let ready = 0, total = 0
  const best = []
  for (const file of scope) {
    const doc = docs.get(file)
    total += doc.rows.length
    ready += doc.rows.length - doc.pending.length
    const hits = []
    for (const row of doc.rows) {
      if (!row.vector) continue
      const score = similarity(row.vector, vector)
      if (hits.length >= 3 && score <= hits[2].score) continue
      hits.push({ file, text: row.text, line: row.line, score })
      hits.sort((a,b) => b.score - a.score)
      if (hits.length > 3) hits.pop()
    }
    best.push(...hits)
  }
  const matches = []
  const seen = new Set()
  for (const hit of best.sort((a,b) => b.score - a.score)) {
    if (seen.has(hit.text)) continue
    seen.add(hit.text)
    matches.push(hit)
    if (matches.length === 30) break
  }
  process.send({ id, result: { ready, total, notes: scope.length, matches } })
  if (ready < total) void index()
}

process.on('message', data => {
  queue = queue.then(() => answer(data)).catch(error => {
    console.error('Ошибка локального поиска', error.message)
    process.exit(1)
  })
})
process.on('disconnect', () => process.exit(0))
