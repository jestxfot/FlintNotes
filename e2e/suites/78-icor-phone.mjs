// The inbox and the focus on a phone: the capture button waits under «Ещё → Кнопки», a thought is typed into the
// inbox's own field, its sorting buttons fit the screen, and the focus shows one task with buttons for a finger.
import { day } from '../helpers.mjs'

export const phone = true
export const viewport = { width: 390, height: 780 }
export const vault = {
  plugins: ['links', 'objects', 'daily-notes', 'day-planner', 'tasks', 'inbox', 'focus'],
  settings: { tasks: { sound: false, remindDue: false, planner: false } },
  files: { [`${day(0)}.md`]: '# Day planner\n- [ ] Разобрать почту\n' },
}

export async function run(t) {
  const { page, ok, wait, read } = t
  const today = `${day(0)}.md`
  const shot = async (name) => process.env.FLINT_SHOTS && (await page.screenshot({ path: `${process.env.FLINT_SHOTS}/78-${name}.png` }))
  await page.waitForSelector('.phone-top', { timeout: 20000 }).catch(() => {})
  await wait(800)

  await page.locator('.phone-nav button[aria-label="Ещё"]').tap()
  await wait(400)
  const tile = page.locator('.tile', { hasText: 'Записать во входящие' })
  ok('«Записать во входящие» is under «Ещё → Кнопки»', (await tile.count()) === 1)
  await page.keyboard.press('Escape')
  await wait(300)

  await page.evaluate(() => app.commands.run('inbox:open'))
  await page.waitForSelector('.inbox', { timeout: 5000 }).catch(() => {})
  await page.locator('.inbox-capture input').tap()
  await page.keyboard.type('Спросить про второй воркшоп')
  await page.keyboard.press('Enter')
  await page.waitForFunction((f) => (app.metadata.text(f) ?? '').includes('#inbox'), today, { timeout: 5000 }).catch(() => {})
  await page.waitForSelector('.inbox-item', { timeout: 5000 }).catch(() => {})
  await wait(400)
  await shot('inbox')
  ok('a thought typed into the inbox is written to today’s note', read(today).includes('- Спросить про второй воркшоп #inbox'), read(today))
  const widest = await page.locator('.inbox-item').first().evaluate((el) => Math.max(...[...el.querySelectorAll('*')].map((one) => one.getBoundingClientRect().right)))
  ok('the item and its buttons fit the screen', widest <= 390, String(widest))

  await page.evaluate(() => app.commands.run('focus:open'))
  await page.waitForSelector('.focus-card', { timeout: 5000 }).catch(() => {})
  await wait(400)
  await shot('focus')
  ok('focus shows today’s task on a phone', (await page.locator('.focus-card').innerText()).includes('Разобрать почту'))
  const done = await page.locator('.focus-done').boundingBox()
  ok('«Готово» is big enough for a finger', done && done.height >= 36, JSON.stringify(done))
}
