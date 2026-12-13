// The research plugin draws what the vault knows into the text: hints under a paragraph, underlines, remarks.
export const viewport = { width: 1300, height: 850 }
const script = [
  '---', 'tags: [script]', 'link: ["[[Когда умер Эндрю]]"]', '---', '# Вступление', '',
  'Сегодня разберём одну старую загадку о мальчике.', '',
  'Но что, если Эндрю погиб ещё до Укуса 1983 года?', '',
  'Плюш говорит с мальчиком в дни перед праздником, и это голос Эндрю.', '',
].join('\n')
export const vault = {
  plugins: ['research', 'links'],
  files: {
    'Сценарий.md': script,
    'Когда умер Эндрю.md': [
      '---', 'aliases: [Дата смерти Эндрю]', '---', '# Когда умер Эндрю', '## TL;DR',
      '[Т] Если Эндрю погиб после Укуса 1983 года, буквальная версия AndrewPlush не работает. ^after-bite',
      '## Граница доказательства',
      '- Дата смерти Эндрю неизвестна: книги не называют год гибели Эндрю.',
      '- ~~Эндрю погиб после убийств 1985 года~~ → смерть Эндрю до Укуса 1983 года остаётся рабочим условием.',
      '~~Плюш говорит голосом Кэссиди с мальчиком в дни перед праздником.~~',
      '%% Эндрю погиб до Укуса 1983 года — это только моя ремарка %%',
    ].join('\n'),
    'Done/12 Первая ночь.md': 'В прошлый раз мы решили, что Эндрю погиб до Укуса 1983 года и стал плюшем.\n',
    'Рецепт.md': 'Тесто для пирога оставили на два часа, потом добавили сахар.\n',
  },
}

import path from 'node:path'

export async function run(t) {
  const { page, ok } = t
  const shot = async name => { if (process.env.FLINT_DOCS) await page.screenshot({ path: path.join(process.env.FLINT_DOCS, name + '.png') }) }
  const ghost = page.locator('.rs-ghost')
  const hint = text => ghost.locator('.rs-hint').filter({ hasText: text })
  const doc = () => page.evaluate(() => app.workspace.activeEditor.state.doc.toString())
  const head = () => page.evaluate(() => app.workspace.activeEditor.state.selection.main.head)
  const put = line => page.evaluate(line => {
    const view = app.workspace.activeEditor
    view.focus()
    view.dispatch({ selection: { anchor: view.state.doc.line(line).to } })
  }, line)
  await page.waitForFunction(() => app.metadata.get('Сценарий.md') && app.metadata.get('Done/12 Первая ночь.md'))
  await page.evaluate(() => app.workspace.openFile('Сценарий.md'))
  await page.waitForFunction(() => app.workspace.activeEditor?.state.doc.toString().includes('Укуса'))
  ok('no research panel any more', await page.locator('.research').count() === 0)

  await put(9)
  await ghost.waitFor({ timeout: 8000 })
  const text = await ghost.innerText()
  ok('a question opens hints by itself', true)
  await shot('research-ghost')
  ok('condition that breaks the version is red', await hint('буквальная версия AndrewPlush не работает').locator('.rs-glyph').innerText() === '✗', text)
  ok('caveat is yellow', (await hint('Дата смерти Эндрю неизвестна').count()) === 1, text)
  ok('past video is blue', await hint('В прошлый раз мы решили').filter({ hasText: 'Ролик' }).count() === 1, text)
  ok('nothing from unrelated notes, remarks or struck text', !/Тесто|моя ремарка|убийств 1985/.test(text), text)
  ok('one sentence per hint, marks and ids left out', !/\^после|\[Т\]/.test(text), text)
  ok('hints are not in the note', !(await doc()).includes('AndrewPlush'))

  const before = await head()
  await page.keyboard.press('Alt+Shift+Enter')
  await page.waitForFunction(() => app.workspace.activeEditor.state.doc.toString().includes('%% ✗'))
  const written = await doc()
  ok('remark links the exact claim', written.includes('%% ✗ Если Эндрю погиб после Укуса 1983 года, буквальная версия AndrewPlush не работает. — [[Когда умер Эндрю#^after-bite]] %%'), written)
  ok('cursor stays where it was', await head() === before)
  ok('a written hint leaves the list', await hint('AndrewPlush не работает').count() === 0)

  await page.keyboard.press('Alt+ArrowDown')
  await page.keyboard.press('Alt+ArrowDown')
  await ghost.locator('.rs-more').waitFor()
  ok('Alt+Down selects and opens the whole line', await ghost.locator('.rs-selected').count() === 1)
  await page.keyboard.press('Escape')
  await ghost.waitFor({ state: 'hidden' })
  ok('Escape hides hints', true)
  await page.keyboard.press('Alt+Slash')
  await ghost.waitFor()
  ok('Alt+/ brings them back', true)
  await hint('Дата смерти Эндрю неизвестна').hover()
  await hint('Дата смерти Эндрю неизвестна').locator('.rs-tools button').filter({ hasText: '✕' }).click()
  ok('dismissed hint goes away', await hint('Дата смерти Эндрю неизвестна').count() === 0)

  const lore = page.locator('.rs-lore-red')
  await lore.waitFor({ timeout: 8000 })
  ok('a sentence repeating a struck position is underlined red', (await lore.innerText()).startsWith('Плюш говорит с мальчиком'))
  await shot('research-lore')
  ok('underline explains itself', (await lore.getAttribute('title')).includes('Отменено'))
  await page.evaluate(() => app.workspace.activeEditor.dispatch({ selection: { anchor: 0 } }))
  await page.keyboard.press('F8')
  await page.waitForFunction(() => {
    const { state } = app.workspace.activeEditor
    return state.sliceDoc(state.selection.main.from, state.selection.main.to).startsWith('Плюш говорит')
  })
  ok('F8 selects the next underlined sentence', true)
  await page.waitForTimeout(1500)
  ok('a paragraph without a question shows only a count', await page.locator('.rs-badge').count() === 1 && await ghost.count() === 0)

  await page.evaluate(() => app.workspace.openFile('Когда умер Эндрю.md'))
  await page.waitForFunction(() => app.workspace.active?.path === 'Когда умер Эндрю.md')
  await page.evaluate(() => app.workspace.openFile('Сценарий.md'))
  await put(9)
  await page.keyboard.press('Alt+Slash')
  await ghost.waitFor()
  await ghost.locator('.rs-source').first().click()
  await page.waitForFunction(() => app.workspace.active?.path === 'Done/12 Первая ночь.md' || app.workspace.active?.path === 'Когда умер Эндрю.md')
  ok('source opens the note', true)
}
