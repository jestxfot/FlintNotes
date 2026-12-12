export const viewport = { width: 1300, height: 850 }
export const vault = {
  plugins: ['research', 'links'],
  files: {
    'Сценарий.md': '---\naliases: [Маска]\n---\n[[Сцены]]\n\nТекст\n',
    'Сцены.md': '# Источники\nФакт: На столе лежала записка\n## За\n- Рядом след\n## Против\n- Нет подписи\n## Хронология\n### 1987 — Второй эпизод [Т]\n### 1983 — Первый эпизод [К]\n### 26 июня — спорный день\n',
    'Без ссылок.md': 'Маска лежит в ящике\nМаскарад\n[[Маска]]\n`Маска`\n~~~\nМаска\n~~~\n',
    ...Object.fromEntries(Array.from({ length: 26 }, (_, i) => ['Лист ' + i + '.md', 'Механизм ' + i])),
    'Другой.md': 'Черновик выпуска\n',
  },
}

export async function run(t) {
  const { page, ok } = t
  const panel = page.locator('.research:visible')
  const tab = name => panel.locator('nav button').filter({ hasText: name }).click()
  const item = text => panel.locator('article').filter({ hasText: text })
  const open = file => page.evaluate(file => { app.workspace.openFile(file); app.panels.reveal('research') }, file)
  await page.waitForFunction(() => app.metadata.get('Сценарий.md'))
  await open('Сценарий.md')
  const fact = item('На столе')
  await fact.waitFor()
  await fact.getByText('+ Деталь').click()
  await fact.getByText('За', { exact: true }).click()
  await tab('Упоминания')
  await item('в ящике').waitFor()
  ok('aliases found outside links, code and longer words', await panel.locator('article').count() === 1, await panel.innerText())
  await tab('Аргументы')
  ok('author decisions and both sections', await panel.locator('article').count() === 3)
  await panel.getByText('Против · 1').click()
  ok('opposing evidence only', await item('Нет подписи').count() === 1 && await panel.locator('article').count() === 1, await panel.innerText())
  await tab('Хронология')
  const events = await panel.locator('.body').allTextContents()
  ok('orders years, leaves undated event last', events.length === 3 && events[0].includes('1983') && events[2].includes('26 июня'), JSON.stringify(events))
  await tab('Детали')
  await fact.locator('.source').click()
  await page.waitForFunction(() => app.workspace.active?.path === 'Сцены.md')
  ok('source keeps script pinned', await panel.getByText('Открепить').count() === 1)
  await panel.locator('header .name').click()
  await page.waitForFunction(() => app.workspace.active?.path === 'Сценарий.md' && app.workspace.activeEditor)
  await page.evaluate(() => {
    const view = app.workspace.activeEditor
    view.dispatch({ selection: { anchor: view.state.doc.length } })
  })
  await fact.getByText('Вставить').click()
  await page.waitForFunction(() => app.workspace.activeEditor.state.doc.toString().includes('записка [[Сцены]]'))
  await fact.waitFor({ state: 'hidden' })
  ok('inserted text automatically counts as used', await panel.getByText('Все детали использованы.').count() === 1)
  await panel.getByText('Показать использованные').click()
  await fact.locator('input').click()
  await fact.waitFor({state:'hidden'})
  await panel.getByText('Открепить').click()
  await open('Другой.md')
  await panel.getByText('Другой', { exact: true }).waitFor()
  ok('separate script has no saved detail', await fact.count() === 0)
  await page.evaluate(() => app.state.flush())
  await page.reload()
  await page.waitForFunction(() => app.metadata.get('Сценарий.md'))
  await open('Сценарий.md')
  await tab('Детали')
  await fact.waitFor()
  ok('manual override survives restart', !(await fact.locator('input').isChecked()))
  await tab('Упоминания')
  await panel.getByLabel('Тема исследования').fill('Механизм')
  await panel.getByText(/Проверить ещё 3/).click()
  await page.waitForFunction(() => document.querySelectorAll('.research article').length === 26)
  ok('second batch extends results without duplicates', new Set(await panel.locator('.body').allTextContents()).size === 26)
  await page.evaluate(() => app.commands.run('research:pin'))
  await open('Сцены.md')
  await page.waitForFunction(() => app.workspace.active?.path === 'Сцены.md' && app.workspace.activeEditor?.state.doc.toString().startsWith('# Источники'))
  await page.evaluate(() => {
    const view = app.workspace.activeEditor
    const anchor = view.state.doc.toString().indexOf('Нет подписи')
    view.dispatch({ selection: { anchor, head: anchor + 'Нет подписи'.length } })
    app.commands.run('research:save')
  })
  await item('Нет подписи').waitFor()
  ok('selection saved to pinned script', await fact.count() === 1 && await item('Нет подписи').count() === 1)
}
