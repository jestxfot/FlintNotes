// The phone's screen: a table opens on the whole screen and is edited there; a list of tasks gives its text the
// whole width; two fingers resize the text; a long note has no map beside it.
export const phone = true
export const viewport = { width: 390, height: 780 }
export const vault = {
  plugins: ['tables', 'tasks', 'minimap'],
  files: {
    'Table.md': '# Table\n\n| Name | Qty |\n| ---- | --- |\n| apple | 2 |\n| pear | 3 |\n\nafter\n',
    'Tasks.md':
      '# Tasks\n\n- [ ] https://example.com/a/very/long/link/that/goes/on/and/on/and/on 📅 2024-08-06\n- [ ] Кабель шнуры для диска и адаптер телефона 📅 2025-07-02\n\n```tasks\nnot done\n```\n',
    'Links.md': '# Links\n\n| Name | Note |\n| ---- | ---- |\n| kiwi | see [[Fruit|Kiwi]] here |\n| lime | one | two |\n\nend\n',
    'Long.md': `# Long\n\n${Array.from({ length: 120 }, (_, i) => `line ${i}`).join('\n\n')}\n`,
  },
}

export async function run(t) {
  const { page, ok, wait, leaf } = t
  // FLINT_SHOTS=<folder> keeps pictures of the screens, to look at by eye.
  const shot = async (name) => process.env.FLINT_SHOTS && (await page.screenshot({ path: `${process.env.FLINT_SHOTS}/74-${name}.png` }))
  await page.waitForSelector('.phone-top', { timeout: 20000 }).catch(() => {})
  const noteText = () => page.evaluate(() => app.workspace.activeEditor?.state.doc.toString() ?? '')
  const full = page.locator('.ft-full')
  const fullCell = (r, c) => full.locator(`[data-r="${r}"][data-c="${c}"]`)
  const field = full.locator('.ft-full-field')
  const rows = () => full.locator('.ft-full-grid tbody tr').count()

  // ---- a table: a touch opens it on the whole screen
  await page.evaluate(() => app.workspace.openFile('Table.md'))
  await page.waitForSelector(`${leaf} .ft`)
  await wait(400)
  await shot('note-table')
  ok('a table in a note on a phone offers the whole screen', await page.locator(`${leaf} .ft-expand`).isVisible())
  await page.locator(`${leaf} .ft td`, { hasText: 'apple' }).tap()
  await full.waitFor({ timeout: 3000 }).catch(() => {})
  ok('a touch on a cell opens the table on the whole screen', (await full.count()) === 1 && (await full.isVisible()))
  ok('the touched cell is shown, without the keyboard yet', (await full.locator('.ft-touched').count()) === 1 && (await full.locator('.ft-full-edit').isHidden()))
  const sticky = await full.locator('thead th').first().evaluate((th) => getComputedStyle(th).position)
  ok('the header row stays in place while the table scrolls', sticky === 'sticky', sticky)
  const box = await full.boundingBox()
  ok('it covers the screen', box && box.width >= 389 && box.height >= 700, JSON.stringify(box))

  // ---- a cell is edited in the big field below, and goes to the note at once
  await fullCell(0, 0).tap()
  await wait(200)
  ok('a touch on a cell opens the field with its text', (await full.locator('.ft-full-edit').isVisible()) && (await field.inputValue()) === 'apple' && (await full.locator('.ft-picked').count()) === 1)
  await shot('full-editing')
  ok('the field says which cell it is', (await full.locator('.ft-full-label').innerText()).includes('Строка 1') && (await full.locator('.ft-full-label').innerText()).includes('Name'), await full.locator('.ft-full-label').innerText())
  await field.fill('banana')
  await full.locator('.ft-full-step[aria-label="Следующая ячейка"]').tap()
  await wait(300)
  ok('the next button writes the cell to the note and goes to the next one', (await noteText()).includes('| banana') && (await field.inputValue()) === '2', (await noteText()).slice(0, 120))
  ok('the table in the note shows it too', (await page.locator(`${leaf} .ft td`, { hasText: 'banana' }).count()) === 1)
  await field.fill('5')
  await field.press('Enter')
  await wait(300)
  ok('Enter writes and goes on', (await noteText()).includes('| 5') && (await field.inputValue()) === 'pear')

  // ---- rows: added from the bar on top, taken away from the menu of the cell
  await full.locator('.ft-full-add', { hasText: 'Строка' }).tap()
  await wait(300)
  ok('a row is added and its first cell is chosen', (await rows()) === 3 && (await field.inputValue()) === '' && (await full.locator('.ft-full-label').innerText()).includes('Строка 3'))
  ok('the bar on top counts rows and columns', (await full.locator('.ft-full-title').innerText()).includes('3 × 2'), await full.locator('.ft-full-title').innerText())
  await full.locator('.ft-full-step[aria-label="Строка и столбец: действия"]').tap()
  await wait(400)
  const remove = page.locator('.sheet button, .context-menu button, [role="menuitem"]', { hasText: 'Удалить строку' })
  await shot('full-menu')
  ok('the menu of the cell comes up as a sheet', (await remove.count()) >= 1)
  await remove.first().tap()
  await wait(400)
  ok('deleting the row from the menu takes it away and closes the field', (await rows()) === 2 && (await full.locator('.ft-full-edit').isHidden()))

  // ---- done: back to the note
  await full.locator('.ft-full-done').tap()
  await wait(300)
  ok('Done closes the whole-screen table', (await full.count()) === 0)
  const text = await noteText()
  ok('the note has what was written, as a table', text.includes('| banana | 5') && text.includes('| pear') && text.includes('after'), text)
  await page.locator(`${leaf} .ft-expand`).tap()
  await wait(300)
  await page.goBack()
  await wait(400)
  ok("the phone's back button closes the table and stays in the note", (await full.count()) === 0 && (await page.locator('.phone-name').innerText()) === 'Table')

  // ---- a link with its own name ([[a|b]]) keeps its cell whole, and writing the table loses no word
  await page.evaluate(() => app.workspace.openFile('Links.md'))
  await page.waitForSelector(`${leaf} .ft`)
  await wait(300)
  await page.locator(`${leaf} .ft-expand`).tap()
  await full.waitFor({ timeout: 3000 }).catch(() => {})
  ok('a pipe inside [[…]] does not cut the cell', (await fullCell(0, 1).innerText()).includes('Kiwi') && (await fullCell(0, 1).innerText()).includes('here'), await fullCell(0, 1).innerText())
  await fullCell(0, 0).tap()
  await field.fill('kiwis')
  await full.locator('.ft-full-ok').tap()
  await wait(300)
  await full.locator('.ft-full-done').tap()
  await wait(300)
  const links = await noteText()
  ok('written back, the link keeps its name (as [[a\\|b]]) and the extra cell its words', links.includes('| kiwis') && links.includes('see [[Fruit\\|Kiwi]] here') && links.includes('one \\| two'), links)

  // ---- a list of tasks: the text takes the whole width, its dates go below it
  await page.evaluate(() => app.workspace.openFile('Tasks.md'))
  await page.waitForSelector(`${leaf} .tasks-block .task-row`, { timeout: 8000 }).catch(() => {})
  await wait(500)
  const widths = await page.locator(`${leaf} .tasks-block .task-row`).evaluateAll((list) =>
    list.map((row) => Math.round((row.querySelector('.task-text').getBoundingClientRect().width / row.getBoundingClientRect().width) * 100)),
  )
  await shot('tasks')
  ok('in a narrow list the text of a task takes the whole line', widths.length >= 2 && widths.every((share) => share >= 80), JSON.stringify(widths))

  // ---- two fingers resize the text
  const before = await page.evaluate(() => app.settings.get('core', 'fontSize'))
  await page.evaluate(() => {
    const target = document.querySelector('.content .cm-content')
    const touches = (spread) => [
      new Touch({ identifier: 1, target, clientX: 195 - spread / 2, clientY: 400 }),
      new Touch({ identifier: 2, target, clientX: 195 + spread / 2, clientY: 400 }),
    ]
    target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: touches(100), changedTouches: touches(100) }))
    for (let i = 1; i <= 6; i++) target.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: touches(100 + i * 20), changedTouches: touches(100 + i * 20) }))
    target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: touches(220) }))
  })
  await wait(300)
  const after = await page.evaluate(() => app.settings.get('core', 'fontSize'))
  const css = await page.evaluate(() => document.documentElement.style.getPropertyValue('--editor-font-size'))
  ok('two fingers drawn apart make the text larger', after > before && css === `${after}px`, `${before} -> ${after}, ${css}`)
  await page.evaluate((size) => app.settings.set('core', 'fontSize', size), before)

  // ---- a long note opened in a new tab has no map beside it
  await page.evaluate(() => app.workspace.openFile('Long.md', { newTab: true }))
  await page.waitForSelector(`${leaf} .cm-content`)
  await wait(1500)
  const map = await page.locator(`${leaf} .note-map`).evaluateAll((list) => list.map((one) => getComputedStyle(one).display))
  ok('a long note has no map on a phone', map.every((display) => display === 'none') && (await page.locator(`${leaf} .cm-editor.has-note-map`).count()) === 0, JSON.stringify(map))
}
