export const viewport = { width: 1300, height: 850 }
export const vault = {
  plugins: ['buttons', 'research', 'links'],
  files: {
    'Материал — письмо.md': 'Факт: Внешний материал',
    'Сценарий.md': [
      '# Проверка', '', '```button', 'name Открыть разбор', 'type command', 'action research:check', '```', '',
      '**Факт:** Письмо [[Материал — письмо|Оригинал]]', 'Тезис: Его прислали вчера.',
      'За: Есть дата. [[Материал — письмо]]', 'Против: Нет подписи.', 'Ответ: Автор неизвестен.',
      'Деталь: Показать штамп', 'Гипотеза: Это точно подделка', '[[Утеряно]]',
      '## Версия А', '- Событие: Утром — Почта', '- Событие: Днём — Встреча',
      '## Версия Б', '- Событие: Утром — Почта', '- Событие: Вечером — Встреча',
      '[[Материал — письмо|Назад]]', '',
    ].join('\n'),
  },
}

export async function run({ page, ok }) {
  await page.waitForFunction(() => app.metadata.get('Сценарий.md'))
  await page.evaluate(() => app.workspace.openFile('Сценарий.md', {line: 0}))
  await page.locator('.button-block button').filter({hasText:'Открыть разбор'}).first().click()
  const desk = page.locator('dialog.research-desk:visible')
  const click = (root, text) => root.getByText(text, {exact:true}).click()
  await desk.getByText('Где источник?').waitFor()
  ok('checks source, missing link, detail and certainty but accepts reply', await desk.locator('.issue').count() === 4, await desk.innerText())
  await desk.getByLabel('Закрыть').click()
  await page.evaluate(() => {
    const view = app.workspace.activeEditor
    const at = view.state.doc.toString().indexOf('Деталь: Показать штамп')
    view.dispatch({ changes: { from: at, to: at + 'Деталь: Показать штамп'.length, insert: '~~Деталь: Показать штамп~~' } })
    app.commands.run('research:check')
  })
  await desk.getByText('Где источник?').waitFor()
  ok('a struck detail is done: the text says so', await desk.locator('.issue').count() === 3, await desk.innerText())
  await click(desk, 'Хронология')
  ok('dash in wiki path is not an event', await desk.locator('strong').count() === 4)
  await desk.getByText('Встреча',{exact:true}).first().click()
  ok('pair highlighted', await desk.locator('section.highlight').count() === 2)
  await click(desk, 'Только различия')
  ok('unchanged pair hidden', await desk.locator('strong').count() === 2)
  await click(desk, 'Доска')
  const pro = desk.locator('[data-kind="За"]')
  const con = desk.locator('[data-kind="Против"]')
  await pro.click()
  await click(desk, 'Связать с другой карточкой')
  await con.click()
  const {x,y} = await pro.boundingBox()
  await page.mouse.move(x+15,y+15)
  await page.mouse.down()
  await page.mouse.move(x+50,y+30,{steps:5})
  await page.mouse.up()
  await desk.getByLabel('Закрыть').click()
  await page.evaluate(() => app.commands.run('research:board'))
  ok('board remembers drag and connection', (await pro.boundingBox()).x > x+25 && await desk.locator('line.manual').count() === 1)
  await pro.click()
  await click(desk,'Связать с другой карточкой')
  await con.click()
  ok('repeat removes connection', await desk.locator('line.manual').count() === 0)
  await click(desk,'Перед записью')
  await click(desk,'Где источник?')
  await page.waitForFunction(() => {
    const state = app.workspace.activeEditor?.state
    return state?.doc.lineAt(state.selection.main.head).text.startsWith('Тезис:')
  })
  ok('warning jumps to claim', true)
}
