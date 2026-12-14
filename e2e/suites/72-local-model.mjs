// The local model's two jobs, against e2e/fake-llama-server.mjs: «Продолжи» offers a paragraph as grey text,
// «Предложить разметку» offers marks for the lines of a note. Nothing is written without the author.
export const viewport = { width: 1300, height: 850 }
export const llm = true
export const vault = {
  plugins: ['research', 'links'],
  files: {
    'Сценарий.md': ['# Вступление', '', 'Но что, если Эндрю погиб ещё до Укуса 1983 года?', '', ''].join('\n'),
    'Когда умер Эндрю.md': [
      '# Когда умер Эндрю',
      '[Т] Если Эндрю погиб после Укуса 1983 года, буквальная версия AndrewPlush не работает. ^after-bite',
      '- Дата смерти Эндрю неизвестна: книги не называют год гибели Эндрю.',
    ].join('\n'),
    'Заметка.md': [
      '# Заметка',
      '- Плюш говорит с мальчиком в дни перед праздником, это прямо видно в игре FNAF 4.',
      '- Эндрю погиб до Укуса, если читать книги буквально и не верить датам на газетах.',
      '- Раньше я думал, что Эндрю погиб в 1985 году, но отказался от этого после новой книги.',
      'Коротко.',
    ].join('\n'),
  },
}

import path from 'node:path'

export async function run(t) {
  const { page, ok } = t
  const shot = async name => { if (process.env.FLINT_DOCS) await page.screenshot({ path: path.join(process.env.FLINT_DOCS, name + '.png') }) }
  const doc = () => page.evaluate(() => app.workspace.activeEditor.state.doc.toString())
  const draft = page.locator('.rs-draft')
  await page.waitForFunction(() => app.metadata.get('Сценарий.md') && app.metadata.get('Когда умер Эндрю.md'))
  ok('the server says a model is there', await page.evaluate(() => fetch('/api/llm').then(r => r.json())).then(r => r.available === true))

  await page.evaluate(() => app.workspace.openFile('Сценарий.md'))
  await page.waitForFunction(() => app.workspace.activeEditor?.state.doc.toString().includes('Укуса'))
  await page.evaluate(() => {
    const view = app.workspace.activeEditor
    view.focus()
    view.dispatch({ selection: { anchor: view.state.doc.length } })
  })
  await page.keyboard.type('…')
  await draft.waitFor({ timeout: 8000 })
  ok('a lone … and a pause ask for a paragraph', true)
  await draft.locator('.rs-draft-head').filter({ hasText: 'Tab' }).waitFor({ timeout: 15000 })
  await shot('research-continue')
  const body = await draft.locator('.rs-draft-body').innerText()
  ok('the paragraph streams into a grey draft', body.includes('Эндрю погиб ещё до Укуса'), body)
  ok('its sources are numbered marks', await draft.locator('.rs-cite').count() === 2)
  ok('a year and a name no source has are marked', (await draft.locator('.rs-unsupported').innerText()).includes('1979'))
  ok('the draft is not in the note', !(await doc()).includes('Фредди'))
  await page.keyboard.press('Tab')
  await page.waitForFunction(() => app.workspace.activeEditor.state.doc.toString().includes('Фредди'))
  const written = await doc()
  ok('Tab puts it in place of …, without the marks', written.includes('Если так, то Эндрю погиб ещё до Укуса. А в 1979') && !written.includes('…') && !/\[\d\]/.test(written), written)
  ok('and names its sources in a remark', written.includes('%% 💡 опоры: [[Когда умер Эндрю#^after-bite]]'), written)
  ok('the draft is gone', await draft.count() === 0)

  const before = await doc()
  await page.evaluate(() => {
    const view = app.workspace.activeEditor
    view.dispatch({ selection: { anchor: view.state.doc.line(3).to } })
  })
  await page.keyboard.press('Alt+Period')
  await draft.waitFor()
  await page.keyboard.press('Escape')
  await draft.waitFor({ state: 'hidden' })
  ok('Alt+. asks after any paragraph; Escape throws it away', await doc() === before)
  await page.keyboard.press('Tab')
  ok('without a draft Tab is an ordinary key', (await doc()) !== before)

  await page.evaluate(() => app.workspace.openFile('Заметка.md'))
  await page.waitForFunction(() => app.workspace.activeEditor?.state.doc.toString().includes('FNAF 4'))
  await page.evaluate(() => app.commands.run('research:markup'))
  const dialog = page.locator('.rs-markup')
  await dialog.locator('.rs-status').filter({ hasText: 'Готово' }).waitFor({ timeout: 10000 })
  await shot('research-markup')
  const rows = dialog.locator('.rs-list section')
  ok('a proposal per line, short lines left out', await rows.count() === 3, await dialog.innerText())
  ok('a class from the model is checked', await rows.nth(0).locator('label').filter({ hasText: '[К]' }).count() === 1)
  ok('an id that is not latin is refused', await rows.nth(1).locator('label').filter({ hasText: '^' }).count() === 0)
  ok('strike only where the note says it is outdated', await rows.nth(1).locator('label').filter({ hasText: 'зачеркнуть' }).count() === 0
    && await rows.nth(2).locator('label').filter({ hasText: 'зачеркнуть' }).count() === 1)
  ok('nothing is written before the author applies', !(await doc()).includes('^claim-1'))
  await rows.nth(2).locator('label').filter({ hasText: 'зачеркнуть' }).locator('input').check()
  await rows.nth(1).locator('label').filter({ hasText: '[Т]' }).locator('input').uncheck()
  await dialog.locator('.rs-apply').click()
  await page.waitForFunction(() => app.workspace.activeEditor.state.doc.toString().includes('^claim-1'))
  const marked = await doc()
  ok('ticked marks are written around the same words', marked.includes('- [К] Плюш говорит с мальчиком в дни перед праздником, это прямо видно в игре FNAF 4. ^claim-1'), marked)
  ok('an unticked mark is not', marked.includes('\n- Эндрю погиб до Укуса, если читать книги буквально и не верить датам на газетах.\n'), marked)
  ok('an outdated line is struck whole', marked.includes('- [Т] ~~Раньше я думал, что Эндрю погиб в 1985 году, но отказался от этого после новой книги.~~ ^claim-3'), marked)
  await page.keyboard.press('Control+z')
  ok('one undo takes it all back', !(await doc()).includes('^claim'))
}
