// «Выполнено» on a reminder's notification on the phone: the server ticks the task's line in its note as the page does
// (the date it was done, the next one of a repeating task), and only the line that was sent.
export const vault = {
  plugins: ['tasks'],
  files: {
    'Todo.md': '# Todo\n\n- [ ] call mom ⏰ 2026-12-16 15:00\n- [ ] water plants 🔁 every week 📅 2026-12-16\n- [ ] moved away\nplain (@2026-12-16 10:00)\n',
  },
}

export async function run(t) {
  const { page, ok, read } = t
  await page.waitForFunction(() => window.app?.vault?.urlName, null, { timeout: 15000 }).catch(() => {})
  const origin = new URL(page.url()).origin
  const name = await page.evaluate(() => app.vault.urlName)
  const done = (body) => fetch(`${origin}/api/reminders/done`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ vault: name, path: 'Todo.md', ...body }) })
  const day = await page.evaluate(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` })

  const first = await done({ line: 2, raw: '- [ ] call mom ⏰ 2026-12-16 15:00' })
  ok('the task of the reminder is ticked, with the day it was done', first.status === 200 && read('Todo.md').split('\n').some((l) => l.startsWith('- [x] call mom') && l.includes(`✅ ${day}`) && l.includes('⏰ 2026-12-16 15:00')), first.status + ' ' + read('Todo.md'))

  const repeat = await done({ line: 3, raw: '- [ ] water plants 🔁 every week 📅 2026-12-16' })
  const lines = read('Todo.md').split('\n')
  ok('a repeating one gets its next time on the line above, as the page does it', repeat.status === 200 && lines.some((l) => l.startsWith('- [ ] water plants') && l.includes('2026-12-23')) && lines.some((l) => l.startsWith('- [x] water plants')), read('Todo.md'))

  const stale = await done({ line: 4, raw: '- [ ] moved and changed' })
  ok('a line that is no longer as it was sent is left alone, and the phone is told why', stale.status === 409 && /изменилась/.test(await stale.text()) && read('Todo.md').includes('- [ ] moved away'))

  const plain = await done({ line: 5, raw: 'plain (@2026-12-16 10:00)' })
  ok('a reminder with no checkbox has nothing to tick', plain.status === 400 && read('Todo.md').includes('plain (@2026-12-16 10:00)'))

  const outside = await fetch(`${origin}/api/reminders/done`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ vault: name, path: '../outside.md', line: 0, raw: '- [ ] x' }) })
  ok('a path outside the vault is refused', outside.status === 400)
  const nowhere = await fetch(`${origin}/api/reminders/done`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ vault: 'no-such-vault', path: 'Todo.md', line: 2, raw: '- [ ] x' }) })
  ok('a vault the server does not know is refused', nowhere.status === 404)
}
