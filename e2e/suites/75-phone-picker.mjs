// The value of a property on a phone (dinner, a mood): chosen on the whole screen, with a search field of its own,
// the family's cards two in a row, and a value of one's own written as typed.
export const phone = true
export const viewport = { width: 390, height: 780 }
const food = (extra = '') => '---\nlink:\n  - "[[Food]]"\n' + extra + '---\n\ntext of the dish\n\n![[Food.base]]\n'
export const vault = {
  plugins: ['properties'],
  files: {
    'Notes/Food.md': '---\naliases: [Еда]\n---\n\n![[Food.base#Dinner]]\n',
    'Bases/Food.base': 'views:\n  - type: cards\n    name: Еда\n    order: [file.name, star, tags]\n    image: note.img\n  - type: cards\n    name: Dinner\n    order: [file.name, star, tags]\n    image: note.img\n',
    'Food/Pasta.md': food('star: 5\n'),
    'Food/Soup.md': food('star: 3\n'),
    'Food/Rice.md': food(),
    'Food/Pancakes.md': food(),
    'Days/2026-12-01.md': '---\ndinner: "[[Pasta]]"\nmood: happy\n---\n',
    'Days/2026-12-02.md': '---\ndinner: "[[Soup]]"\nmood: tired\n---\n',
    'Today.md': '---\ndinner: ""\nmood: ""\n---\n\nbody\n',
  },
}

export async function run(t) {
  const { page, ok, wait, read, leaf } = t
  await page.waitForSelector('.phone-top', { timeout: 20000 }).catch(() => {})
  await page.evaluate(() => app.workspace.openFile('Today.md'))
  await page.waitForSelector(leaf + ' .props-row[data-key="dinner"]', { timeout: 8000 }).catch(() => {})
  await wait(600)
  const field = (key) => page.locator(leaf + ' .props-row[data-key="' + key + '"] input.props-value')
  const full = page.locator('.props-suggest.pick-full')
  const search = full.locator('.pick-full-search')
  const names = () => full.locator('.props-suggest-name').allInnerTexts().then((all) => all.map((one) => one.trim()))
  const shot = async (name) => process.env.FLINT_SHOTS && (await page.screenshot({ path: `${process.env.FLINT_SHOTS}/75-${name}.png` }))

  // ---- a family's value: the whole screen, cards two in a row
  await field('dinner').tap()
  await full.waitFor({ timeout: 4000 }).catch(() => {})
  await wait(400)
  await shot('dinner')
  const box = await full.boundingBox()
  ok('a touch on the value opens the choice on the whole screen', box && box.width >= 389 && box.height >= 700, JSON.stringify(box))
  ok('the note\'s field gives way: no keyboard for it', await field('dinner').evaluate((input) => input !== document.activeElement))
  const family = await names()
  ok('the whole family is there, what was used first', ['Pasta', 'Soup'].every((n) => family.slice(0, 2).includes(n)) && ['Rice', 'Pancakes'].every((n) => family.includes(n)), family.join(', '))
  const columns = await full.locator('.pick-grid').first().evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length)
  ok('cards, two in a row', columns === 2 && (await full.locator('.pick-card').count()) === 4, String(columns))
  ok('no preview beside the list and no keys to press', (await full.locator('.pick-preview').count()) === 0 && !(await full.innerText()).includes('Enter'))

  // ---- searching in its own field, and a touch writes the value
  await search.tap()
  await page.keyboard.type('ri')
  await wait(300)
  ok('the search field narrows the family', (await names()).join(',') === 'Rice', (await names()).join(','))
  await full.locator('.pick-card', { hasText: 'Rice' }).tap()
  await wait(900)
  ok('a touch on a card writes it and closes the screen', /dinner: "?\[\[Rice\]\]"?/.test(read('Today.md')) && (await full.count()) === 0, read('Today.md'))

  // ---- a plain value: the values used before, and one's own written as typed
  await field('mood').tap()
  await full.waitFor({ timeout: 4000 }).catch(() => {})
  await wait(400)
  const moods = await names()
  ok('a plain value opens the same screen with the values used before', ['happy', 'tired'].every((n) => moods.includes(n)) && moods.length === 2, moods.join(', '))
  await search.tap()
  await page.keyboard.type('calm')
  await wait(300)
  await shot('mood')
  const write = full.locator('.pick-new', { hasText: 'calm' })
  ok('what is typed and not there can be written as it is', (await write.count()) === 1)
  await write.tap()
  await wait(900)
  ok('and it is written', /mood: calm/.test(read('Today.md')) && (await full.count()) === 0, read('Today.md'))

  // ---- back: nothing chosen, still in the note
  await field('mood').tap()
  await full.waitFor({ timeout: 4000 }).catch(() => {})
  await wait(300)
  await page.goBack()
  await wait(500)
  ok("the phone's back button closes the choice and stays in the note", (await full.count()) === 0 && (await page.locator('.phone-name').innerText()) === 'Today' && /mood: calm/.test(read('Today.md')))
  // A value that is a link is shown as one; the pencil beside it, always there on a phone, opens the choice.
  const pencil = page.locator(leaf + ' .props-row[data-key="dinner"] .props-edit')
  ok('a link value has a pencil to be seen on a phone', (await pencil.isVisible()) && (await pencil.evaluate((b) => getComputedStyle(b).opacity)) === '1')
  await pencil.tap()
  await full.waitFor({ timeout: 4000 }).catch(() => {})
  ok('the pencil opens the choice on the whole screen', (await full.count()) === 1)
  await full.locator('.pick-full-back').tap()
  await wait(300)
  ok('the arrow on top closes it too', (await full.count()) === 0 && /dinner: "?\[\[Rice\]\]"?/.test(read('Today.md')))
}
