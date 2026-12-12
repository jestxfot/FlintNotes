// Download only the fixed public model artifacts. Neither notes nor queries enter the installer.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const folder = path.resolve(process.env.FLINT_SEMANTIC_DIR || path.join(process.env.FLINT_STATE_DIR || '.service', 'semantic'))
const base = 'https://huggingface.co/Xenova/multilingual-e5-small/resolve/761b726dd34fb83930e26aab4e9ac3899aa1fa78/'
const artifacts = {
  'onnx/model_quantized.onnx': 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193',
  'tokenizer.json': '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
  'tokenizer_config.json': 'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
}
fs.mkdirSync(folder, { recursive: true })
for (const [file, hash] of Object.entries(artifacts)) {
  const local = path.join(folder, path.basename(file))
  const valid = name => fs.existsSync(name) && createHash('sha256').update(fs.readFileSync(name)).digest('hex') === hash
  if (valid(local)) continue
  const temp = local + '.' + process.pid
  try {
    execFileSync('curl', ['--fail', '--location', '--retry', '2', '--output', temp, base + file], { stdio: 'inherit' })
    if (!valid(temp)) throw new Error('Не совпала контрольная сумма ' + file)
    fs.renameSync(temp, local)
  } finally { fs.rmSync(temp, { force: true }) }
}
for (const name of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join('service/semantic', name), path.join(folder, name))
execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: folder, stdio: 'inherit' })
const { model } = await import('../server/semantic-model.mjs')
const embed = await model(folder)
const [test] = await embed(['Проверка поиска'], 'query: ')
if (test.length !== 384 || !test.every(Number.isFinite)) throw new Error('Ошибка проверки модели')
console.log('Локальный поиск по смыслу готов.')
