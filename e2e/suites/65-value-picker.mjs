// A property whose values are notes of one family (the dishes of «Food») offers that family as its base draws it:
// cards or a table with the base's columns, what this property took before first, a new note of the family made from
// what was typed. A note may name the properties it gives values to (`values for`), instead of leaving it to be guessed.
const food = (extra = '') => '---\nlink:\n  - "[[Food]]"\n' + extra + '---\n\ntext of the dish\n\n![[Food.base]]\n'
export const vault = {
  plugins: ['properties'],
  files: {
    'Notes/Food.md': '---\naliases: [Еда]\n---\n\n![[Food.base#Dinner]]\n',
    'Bases/Food.base': 'views:\n  - type: cards\n    name: Еда\n    order: [file.name, star, tags]\n    image: note.img\n  - type: cards\n    name: Dinner\n    filters:\n      and:\n        - file.hasTag("dinner")\n    order: [file.name, star, tags]\n    image: note.img\n    imageAspectRatio: 0.6\n',
    'Food/Pasta.md': food('star: 5\ntags: [dinner]\n'),
    'Food/Soup.md': food('star: 3\n'),
    'Food/Rice.md': food('tags: [dinner]\n'),
    'Food/Pancakes.md': food(),
    'Days/2026-12-01.md': '---\ndinner: "[[Pasta]]"\n---\n',
    'Days/2026-12-02.md': '---\ndinner: "[[Pasta]]"\n---\n',
    'Days/2026-12-03.md': '---\ndinner: "[[Soup]]"\n---\n',
    'Today.md': '---\ndinner: ""\nbook: ""\n---\n\nbody\n',
    'Library.md': '---\nvalues for: [book]\n---\n',
    'Books/Dune.md': '---\nshelf: "[[Library]]"\nauthor: Herbert\n---\n',
    'Books/Solaris.md': '---\nshelf: "[[Library]]"\nauthor: Lem\n---\n',
  },
}

export async function run(t) {
  const { page, ok, wait, read } = t
  await t.open('Today')
  await wait(800)
  const field = (key) => page.locator(t.leaf + ' .props-row[data-key="' + key + '"] input.props-value')
  const popup = page.locator('.props-suggest.pick')
  const names = () => popup.locator('.props-suggest-name').allInnerTexts().then((all) => all.map((one) => one.trim()))

  await field('dinner').click()
  await wait(500)
  ok('values that are notes of one family open its picker', (await popup.count()) === 1, String(await popup.count()))
  ok('named after the base and its view for this property', (await popup.locator('.pick-title').innerText()).replace(/\s+/g, ' ').trim() === 'Food · Dinner', await popup.locator('.pick-title').innerText().catch(() => ''))
  const all = await names()
  ok('the whole family is offered, not only what was written before', ['Pasta', 'Soup', 'Rice', 'Pancakes'].every((n) => all.includes(n)) && !all.includes('Food'), all.join(', '))
  ok('what this property took comes first, the most used first', all[0] === 'Pasta' && all[1] === 'Soup', all.join(', '))
  ok('under a heading of its own', /^было в/i.test((await popup.locator('.pick-section').first().innerText()).trim()), await popup.locator('.pick-section').first().innerText().catch(() => ''))
  ok('cards, as the base draws the family', (await popup.locator('.pick-card').count()) === 4)
  ok('how often and how lately it was used', /×2/.test(await popup.locator('.pick-card', { hasText: 'Pasta' }).innerText()))
  ok('a preview of the note beside the list', /text of the dish/.test(await popup.locator('.pick-preview').innerText().catch(() => '')) || (await wait(400), /text of the dish/.test(await popup.locator('.pick-preview').innerText())))

  await popup.locator('.pick-mode[data-mode="table"]').dispatchEvent('mousedown')
  await popup.locator('.pick-mode[data-mode="table"]').click()
  await wait(300)
  ok('a click switches to a table with the base\'s columns', (await popup.locator('.pick-row:not(.pick-header)').count()) === 4 && /star/.test(await popup.locator('.pick-header').innerText()))
  ok('a rating is drawn as stars', (await popup.locator('.pick-row', { hasText: 'Pasta' }).locator('.pick-stars b').innerText()) === '★★★★★')
  ok('and the field keeps the focus', await field('dinner').evaluate((input) => input === document.activeElement))

  await page.keyboard.type('ri')
  await wait(300)
  ok('typing narrows the family', (await names()).join(',') === 'Rice', (await names()).join(','))
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await wait(900)
  ok('Enter writes the one chosen', /dinner: "?\[\[Rice\]\]"?/.test(read('Today.md')), read('Today.md'))

  // Typed and not there: a new dish, made as the family's dishes are.
  await page.evaluate(() => localStorage.setItem('flint:picker:dinner', 'table'))
  await t.open('Today')
  await wait(500)
  const dinner = page.locator(t.leaf + ' .props-row[data-key="dinner"]')
  await dinner.locator('.props-edit').click().catch(() => {})
  await wait(300)
  ok('the pencil selects the link, so what is typed replaces it', await field('dinner').evaluate((input) => input === document.activeElement && input.selectionStart === 0 && input.selectionEnd === input.value.length))
  await page.keyboard.type('Borscht')
  await wait(400)
  ok('what no dish is called is offered to be made', (await popup.locator('.pick-new').count()) === 1 && /Создать «Borscht»/.test(await popup.locator('.pick-new').innerText()), await page.evaluate(() => document.querySelector('.props-suggest')?.innerText ?? 'no list'))
  await popup.locator('.pick-new').dispatchEvent('mousedown')
  await wait(1200)
  const made = read('Food/Borscht.md')
  ok('the new dish is made where the dishes are, linked and embedding the base as they do', !!made && made.includes('link:\n  - "[[Food]]"') && made.includes('![[Food.base]]'), String(made))
  ok('with the tag the view for this property asks for', !!made && made.includes('tags:\n  - dinner'), String(made))
  ok('and it becomes the value', /dinner: "?\[\[Borscht\]\]"?/.test(read('Today.md')), read('Today.md'))

  // A note that names the property: its family, though no note used the property yet.
  await field('book').click()
  await wait(500)
  ok('a note with «values for» gives the property its family', (await popup.count()) === 1 && (await popup.locator('.pick-title').innerText()).trim() === 'Library', await popup.locator('.pick-title').innerText().catch(() => ''))
  ok('its members are offered with their properties', JSON.stringify((await names()).sort()) === JSON.stringify(['Dune', 'Solaris']) && /Herbert/.test(await popup.innerText()), (await names()).join(','))
  await page.keyboard.press('Escape')
  ok('Escape closes it', (await popup.count()) === 0)
}
