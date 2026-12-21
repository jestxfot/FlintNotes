// The strip of tabs: readable names, pinned tabs apart, buttons apart, scrolling and the list of all tabs.
export const viewport = { width: 1100, height: 700 }
export const vault = { plugins: ['inbox'], files: {"Азитромицин.md":"# Азитромицин\n","2026-12-21.md":"# 2026-12-21\n","YouTube идеи.md":"# YouTube идеи\n","Задачи.md":"# Задачи\n","Проект Запуск.md":"# Проект Запуск\n","Книга про привычки.md":"# Книга про привычки\n","Рецепт борща.md":"# Рецепт борща\n","Планы на неделю.md":"# Планы на неделю\n","Сценарий ролика.md":"# Сценарий ролика\n","Финансы.md":"# Финансы\n","Тренировки.md":"# Тренировки\n","Покупки.md":"# Покупки\n","Заметка без имени.md":"# Заметка без имени\n","Чтение.md":"# Чтение\n"} }

export async function run(t) {
  const { page, ok, wait } = t
  const shot = async (name) => process.env.FLINT_SHOTS && (await page.screenshot({ path: `${process.env.FLINT_SHOTS}/79-${name}.png`, clip: { x: 0, y: 0, width: 1100, height: 120 } }))
  const names = ["Азитромицин","2026-12-21","YouTube идеи","Задачи","Проект Запуск","Книга про привычки","Рецепт борща","Планы на неделю","Сценарий ролика","Финансы","Тренировки","Покупки","Заметка без имени","Чтение"]
  for (const name of names) await page.evaluate((n) => app.workspace.openFile(n + '.md', { newTab: true }), name)
  await wait(800)
  await page.evaluate(() => { const l = app.workspace.leaves; app.workspace.togglePin(l[0]); app.workspace.togglePin(l[2]) })
  await page.evaluate(() => app.toolbars.add('tab-bar', { id: 'test:yt', icon: 'youtube', title: 'YouTube', onClick() {} }))
  await wait(600)
  await shot('before')
  ok('all tabs are there', (await page.locator('.tab').count()) === 14)

  const widths = await page.locator('.tabs > .tab').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().width))
  ok('a tab keeps a readable width instead of shrinking to a few letters', Math.min(...widths) >= 118, widths.map(Math.round).join(','))
  ok('pinned tabs stand apart, as signs', (await page.locator('.tabs-pinned .tab.pinned').count()) === 2 && (await page.locator('.tabs .tab.pinned').count()) === 0)
  ok('plugins’ buttons sit in a group of their own', (await page.locator('.tabbar-tools .toolbar button').count()) >= 2 && (await page.locator('.tabs .toolbar').count()) === 0)
  const strip = page.locator('.tabbar .tabs')
  ok('the strip scrolls sideways when the tabs do not fit, its hidden end faded', await strip.evaluate((el) => el.scrollWidth > el.clientWidth) && (await strip.getAttribute('class')).includes('fade'))
  await wait(400)
  const active = await page.locator('.tabs .tab.active').evaluate((el) => { const a = el.getBoundingClientRect(); const s = el.parentElement.getBoundingClientRect(); return a.left >= s.left - 1 && a.right <= s.right + 1 })
  ok('the open tab is in sight', active)
  const before = await strip.evaluate((el) => el.scrollLeft)
  await strip.hover()
  await page.mouse.wheel(0, -400)
  await wait(400)
  ok('the wheel scrolls the strip sideways', (await strip.evaluate((el) => el.scrollLeft)) < before, String(before))

  await page.locator('.tabs-count').click()
  await wait(300)
  await shot('list')
  ok('the count opens the list of all tabs', (await page.locator('.tabs-pop-row').count()) === 14 && (await page.locator('.tabs-count').innerText()).includes('14'))
  await page.keyboard.type('борщ')
  await wait(200)
  ok('…which is searched as one types', (await page.locator('.tabs-pop-row').count()) === 1)
  await page.keyboard.press('Enter')
  await wait(500)
  ok('…and Enter opens the tab found', (await page.evaluate(() => app.workspace.active?.path)) === 'Рецепт борща.md' && (await page.locator('.tabs-pop').count()) === 0)
  await page.locator('.tabs-count').click()
  await wait(200)
  await page.locator('.tabs-pop-row', { hasText: 'Финансы' }).hover()
  await page.locator('.tabs-pop-row', { hasText: 'Финансы' }).locator('.tabs-pop-close').click()
  await wait(300)
  ok('a tab is closed from the list', (await page.locator('.tab').count()) === 13)
  await page.keyboard.press('Escape')
  await wait(200)
  ok('Escape closes the list', (await page.locator('.tabs-pop').count()) === 0)

  await page.evaluate(() => app.workspace.setActive(app.workspace.leaves.find((l) => l.path === 'Сценарий ролика.md')))
  await page.evaluate(() => app.commands.run('core:close-tabs-right'))
  await wait(400)
  const left = await page.evaluate(() => app.workspace.leaves.map((l) => l.path.replace('.md', '')))
  ok('«Закрыть вкладки справа» closes the tabs after the open one', left[left.length - 1] === 'Сценарий ролика' && left.includes('Азитромицин'), left.join(', '))
  await wait(400)
  await shot('after')
}
