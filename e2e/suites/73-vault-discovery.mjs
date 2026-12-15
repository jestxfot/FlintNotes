// The server says which vaults there are: it finds them on its disk by `.obsidian` / `.flint`, and a config left empty by a
// power cut is not taken for «nothing configured» (the vaults and the window's key used to be lost so).
import fs from 'node:fs'
import path from 'node:path'

export const vault = { files: { 'Главная.md': '# Главная\n' } }
const KEY = 'k'.repeat(24)

export function setup(vault) {
  const disk = vault + '.disk'
  for (const dir of ['Заметки/.obsidian', 'Заметки/FNAF/.obsidian', 'Работа/.flint', '.скрытая/X/.obsidian', 'node_modules/Y/.obsidian', 'Пустая/просто папка'])
    fs.mkdirSync(path.join(disk, dir), { recursive: true })
  // What the cut left: an empty file, and the copy of the last good one.
  fs.writeFileSync(vault + '.config.json', '')
  fs.writeFileSync(vault + '.config.json.bak', JSON.stringify({ vaults: [vault], current: vault, shell: { key: KEY }, timezone: 'Europe/Moscow' }))
  return { FLINT_VAULT_ROOTS: disk }
}

export async function run(t) {
  const { page, ok } = t
  const vaults = () => page.evaluate(() => fetch('/api/vaults').then(r => r.json()))
  const list = await vaults()
  const paths = list.map(v => v.path)
  const disk = paths[0] + '.disk'
  ok('the vault opened before is still first', list[0].current === true, JSON.stringify(list))
  ok('vaults on the disk are found by .obsidian and .flint', [path.join(disk, 'Заметки'), path.join(disk, 'Работа')].every(p => paths.includes(p)), paths.join('\n'))
  ok('a vault inside a vault is found too', paths.includes(path.join(disk, 'Заметки/FNAF')), paths.join('\n'))
  ok('dot-folders, node_modules and plain folders are not vaults', !paths.some(p => /скрытая|node_modules|Пустая/.test(p)), paths.join('\n'))
  ok('each has a name of its own', new Set(list.map(v => v.name)).size === list.length)

  const configFile = paths[0] + '.config.json'
  const saved = JSON.parse(fs.readFileSync(configFile, 'utf8'))
  ok('an empty config is read from its copy, not taken for nothing', saved.shell?.key === KEY && saved.timezone === 'Europe/Moscow', JSON.stringify(saved))
  ok('the broken file is kept aside', fs.readdirSync(path.dirname(configFile)).some(f => f.startsWith(path.basename(configFile) + '.broken-')))
  ok('no half-written side file is left', !fs.existsSync(configFile + '.tmp'))

  const fnaf = path.join(disk, 'Заметки/FNAF')
  await page.evaluate(dir => fetch('/api/vaults/forget', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: dir }) }), fnaf)
  ok('a found vault the owner forgets stays off the list', !(await vaults()).some(v => v.path === fnaf))
  ok('and stays off after the config is read again', JSON.parse(fs.readFileSync(configFile, 'utf8')).hidden?.includes(fnaf))
  ok('the copy holds the config before the last write', JSON.parse(fs.readFileSync(configFile + '.bak', 'utf8')).shell?.key === KEY)

  const opened = await page.evaluate(dir => fetch('/api/vaults/open', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: dir }) }).then(r => r.json()), path.join(disk, 'Работа'))
  ok('a found vault opens by its path', opened.name === 'Работа', JSON.stringify(opened))
}
