// ICOR's day in FlintNotes. The inbox: a thought is caught into today's note with #inbox and sorted later (kept,
// linked to a project, put into today's plan, made a note of its own). The focus: one task in front — the plan's
// block that runs now — «Готово» moves on, «Другая» skips, «Завтра» puts off. The object panel's journal: the lines
// of daily notes that mention a project.
import { day } from '../helpers.mjs'

export const viewport = { width: 1400, height: 900 }
const pad = (n) => String(n).padStart(2, '0')
const clock = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
// The app runs on Moscow time.
const msk = new Date(Date.now() + 3 * 3_600_000)
const now = msk.getUTCHours() * 60 + msk.getUTCMinutes()
const START = Math.max(0, now - 30)
const END = Math.min(23 * 60 + 59, now + 60)
const TODAY = day(0)
const YESTERDAY = day(-1)
const TOMORROW = day(1)

export const vault = {
  plugins: ['links', 'properties', 'objects', 'daily-notes', 'day-planner', 'tasks', 'inbox', 'focus'],
  settings: { tasks: { sound: false, remindDue: false, planner: false } },
  files: {
    'Типы/Проект.md': '---\naliases: [Project]\nicon: folder-kanban\ncolor: green\nworld: inner\nfolder: Проекты\nfields: [status]\nmy life: true\nlife part: project\n---\n',
    'Проекты/Запуск.md': '---\ntype: "[[Проект]]"\nstatus:\n---\n',
    [`${YESTERDAY}.md`]: '# День\n\n- Спросить про второй воркшоп #inbox\n- Позвонить в банк #inbox\n- Идея: заметки как объекты, длинная мысль про то, как всё это связать между собой #inbox\n- просто строка\n- Поговорили о [[Запуск]]: сдвигаем на пятницу\n',
    [`${TODAY}.md`]: `# Day planner\n- [ ] ${clock(START)} - ${clock(END)} Написать план запуска [[Запуск]]\n- [ ] Разобрать почту\n`,
    'Дела.md': `- [ ] Оплатить счёт 📅 ${YESTERDAY}\n`,
  },
}

export async function run(t) {
  const { page, ok, wait, read, exists } = t
  const shot = async (name) => process.env.FLINT_SHOTS && (await page.screenshot({ path: `${process.env.FLINT_SHOTS}/77-${name}.png` }))
  const today = `${TODAY}.md`
  const yesterday = `${YESTERDAY}.md`
  await page.waitForFunction(() => app.services.get('inbox')?.items().length === 3, null, { timeout: 15000 }).catch(() => {})
  ok('lines with #inbox are the inbox', (await page.evaluate(() => app.services.get('inbox').items().map((i) => i.text).join(' | '))).includes('Позвонить в банк'))

  // Capture: a thought goes under «Входящие» of today's note.
  await page.evaluate(() => app.commands.run('inbox:capture'))
  await wait(300)
  await page.keyboard.type('Купить батарейки')
  await page.keyboard.press('Enter')
  await page.waitForFunction((f) => (app.metadata.text(f) ?? '').includes('#inbox'), today, { timeout: 5000 }).catch(() => {})
  await wait(500)
  ok('a caught thought is written under «Входящие» of today’s note', read(today).includes('## Входящие\n- Купить батарейки #inbox'), read(today))

  await page.evaluate(() => app.commands.run('inbox:open'))
  await page.waitForSelector('.inbox', { timeout: 5000 }).catch(() => {})
  await page.waitForFunction(() => document.querySelectorAll('.inbox-item').length >= 4, null, { timeout: 5000 }).catch(() => {})
  await wait(400)
  await shot('inbox')
  const inbox = await page.locator('.inbox').innerText()
  ok('the inbox lists them by day', /сегодня[\s\S]*Купить батарейки[\s\S]*вчера[\s\S]*Позвонить в банк/i.test(inbox), inbox)
  const item = (text) => page.locator('.inbox-item', { hasText: text })

  await item('Позвонить в банк').locator('button', { hasText: 'Оставить' }).click()
  await page.waitForFunction((f) => !(app.metadata.text(f) ?? '').includes('банк #inbox'), yesterday, { timeout: 5000 }).catch(() => {})
  await wait(300)
  ok('«Оставить» takes the tag off and keeps the line', read(yesterday).includes('- Позвонить в банк\n'), read(yesterday))

  await item('второй воркшоп').locator('button', { hasText: 'К проекту' }).click()
  await wait(300)
  await page.keyboard.type('Запуск')
  await wait(200)
  await page.keyboard.press('Enter')
  await page.waitForFunction((f) => (app.metadata.text(f) ?? '').includes('воркшоп [[Запуск]]'), yesterday, { timeout: 5000 }).catch(() => {})
  await wait(300)
  ok('«К проекту» links the line to the project and sorts it', read(yesterday).includes('- Спросить про второй воркшоп [[Запуск]]\n'), read(yesterday))

  await item('Купить батарейки').locator('button', { hasText: 'В план' }).click()
  await page.waitForFunction((f) => !(app.metadata.text(f) ?? '').includes('#inbox'), today, { timeout: 5000 }).catch(() => {})
  await wait(300)
  ok('«В план» moves the thought into today’s plan as a task', /# Day planner\n[^#]*- \[ \] Купить батарейки\n/.test(read(today)) && !read(today).includes('#inbox'), read(today))

  await item('Идея').locator('button', { hasText: 'В заметку' }).click()
  await page.waitForFunction((f) => !(app.metadata.text(f) ?? '').includes('#inbox'), yesterday, { timeout: 5000 }).catch(() => {})
  await wait(600)
  const made = await page.evaluate(() => app.metadata.notes().find((n) => n.startsWith('Внутренний мир/Заметки/')))
  ok('«В заметку» makes a note of it…', !!made && exists(made) && read(made).includes('как всё это связать между собой'), made ?? 'none')
  ok('…and leaves a link in its place', /\n- \[\[Идея заметки как объекты[^\]]*\]\]\n/.test(read(yesterday)), read(yesterday))
  await wait(500)
  const after = await page.locator('.inbox').innerText()
  ok('the inbox is empty then, the new note waits for a place', after.includes('Всё разобрано') && /Объекты без места[\s\S]*Идея заметки/i.test(after), after)

  // Focus: the block that runs now, done, another one, put off.
  await page.evaluate(() => app.commands.run('focus:open'))
  await page.waitForSelector('.focus-card', { timeout: 5000 }).catch(() => {})
  await wait(300)
  const card = () => page.locator('.focus-card').innerText().catch(() => '')
  await wait(1200)
  await shot('focus')
  const first = await card()
  ok('focus shows the plan’s block that runs now', first.includes('Написать план запуска') && first.includes('Сейчас по плану'), first)
  ok('…with the project it belongs to, told by its type', (await page.locator('.focus-chip', { hasText: 'Запуск' }).innerText().catch(() => '')).includes('Проект'))
  const big = () => page.locator('.focus-ring-text b').innerText().catch(() => '')
  const before = await big()
  await wait(2300)
  const later = await big()
  ok('…and a ring with the time left, to the second', /^\d+:\d\d(:\d\d)?$/.test(before) && later !== before, `${before} → ${later}`)
  const hand = await page.evaluate(() => {
    const deg = Number(/rotate\((\d+)deg\)/.exec(document.querySelector('.focus-ring .hand')?.getAttribute('style') ?? '')?.[1])
    const now = new Date()
    return { deg, want: ((now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) % 86400) * 6 }
  })
  ok('…its second hand goes round with the seconds', Math.min((hand.deg - hand.want + 3600) % 360, (hand.want - hand.deg + 3600) % 360) <= 12, JSON.stringify(hand))

  // A focus timer: started, paused, stopped; it lives in the settings.
  await page.evaluate(() => app.commands.run('focus:timer'))
  await wait(1300)
  const running = await page.locator('.focus-ring-text').innerText()
  ok('the timer counts down from 25 minutes', /^24:5\d/.test(running) && running.includes('таймер'), running)
  await page.locator('.focus-timer button', { hasText: 'Пауза' }).click()
  await wait(300)
  const paused = await big()
  await wait(1600)
  ok('…stands still on pause', paused === (await big()) && (await page.locator('.focus-ring-text').innerText()).includes('пауз'), paused)
  ok('…and is kept in the settings', await page.evaluate(() => app.settings.get('focus', 'timer')?.paused === true))
  await page.locator('.focus-timer button', { hasText: 'Стоп' }).click()
  await wait(300)
  ok('«Стоп» takes it away', (await page.locator('.focus-timer').innerText()).includes('Таймер 25 мин'))
  ok('…and how the day goes', (await page.locator('.focus-day').innerText()).includes('из'))
  ok('…and what comes after', (await page.locator('.focus-next').innerText()).includes('Разобрать почту'))
  const whys = await page.evaluate(() => app.services.get('focus')?.list().map((c) => c.why) ?? null)
  if (whys) ok('an overdue task of another note is among today’s', whys.includes('overdue'), JSON.stringify(whys))

  await page.locator('.focus-buttons button', { hasText: 'Готово' }).click()
  await page.waitForFunction((f) => (app.metadata.text(f) ?? '').includes('- [x]'), today, { timeout: 5000 }).catch(() => {})
  await wait(500)
  ok('«Готово» ticks the task in its note', new RegExp(`- \\[x\\] ${clock(START)} - ${clock(END)} Написать план запуска \\[\\[Запуск\\]\\] ✅ ${TODAY}`).test(read(today)), read(today))
  ok('…and the next of the plan comes in front', (await card()).includes('Разобрать почту'), await card())

  await page.locator('.focus-buttons button', { hasText: 'Другая' }).click()
  await wait(900)
  ok('«Другая» puts the next one in front', (await card()).includes('Купить батарейки'), await card())

  await page.locator('.focus-buttons button', { hasText: 'Завтра' }).click()
  await page.waitForFunction((f) => (app.metadata.text(f) ?? '').includes('⏳'), today, { timeout: 5000 }).catch(() => {})
  await wait(500)
  ok('«Завтра» schedules the task for tomorrow', read(today).includes(`- [ ] Купить батарейки ⏳ ${TOMORROW}`), read(today))
  ok('…and it leaves today’s focus', !(await page.locator('.focus').innerText()).includes('Купить батарейки'), await page.locator('.focus').innerText())

  // The journal of a project in the object panel.
  await page.evaluate(() => app.panels.reveal('object'))
  await page.evaluate(() => app.workspace.openFile('Проекты/Запуск.md'))
  await page.waitForFunction(() => document.querySelector('.obj-journal')?.textContent.includes('пятницу'), null, { timeout: 6000 }).catch(() => {})
  const journal = await page.locator('.obj-journal').innerText().catch(() => '')
  ok('the object panel shows the journal lines that mention the project', journal.includes('сдвигаем на пятницу') && journal.includes('Спросить про второй воркшоп'), journal)
  ok('…newest day first', journal.indexOf('Написать план запуска') >= 0 ? journal.indexOf('Написать план запуска') < journal.indexOf('пятницу') : true, journal)
}
