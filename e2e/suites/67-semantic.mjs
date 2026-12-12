import path from 'node:path'
import fs from 'node:fs'

export const viewport = { width: 1240, height: 800 }
const claim = 'В 1987 году ночной сторож заметил, что роботы сами покидают сцену.'
const earlier = 'В 1983 году охранник впервые увидел, как механические персонажи после полуночи уходят со сцены.'
export const vault = {
  plugins: ['research', 'links', 'word-count'],
  settings: { core: { theme: 'dark', fontSize: 17 } },
  files: {
    'Ночная смена.md': '# Когда ожили персонажи?\n\n' + claim + '\n\n## Что проверить перед записью\n\n- Сверить дату с прошлым выпуском\n- Найти источник для сцены с камерой\n- Отделить показания очевидца от догадки\n\n## Рабочая версия\n\nКамера в зале выключается за секунду до того, как пустеет сцена. Возможно, дело в самой записи.\n',
    'Мои видео/12 · Первая ночь.md': '---\nlink: ["[[Done.base]]"]\n---\n' + earlier,
    'Done/План.md': '[[InProgress.base]]\n' + claim,
    'Мои видео/Проверка.md': '---\nstatus: in-progress\nlink: ["[[Done.base]]"]\n---\n' + claim,
    'Обзор.md': '![[Done.base]]\n' + claim,
    'Done/08 · Тайна кассеты.md': 'На старой плёнке слышно, как кто-то перематывает запись и выключает микрофон.',
    'Заметки/Свидетель.md': 'Сотрудник службы безопасности рассказал, что после закрытия заведения аниматроники начали бродить по залу.',
    'Заметки/Рецепт.md': 'В кастрюле смешали муку, сахар и молоко. Тесто оставили на два часа.',
    'Done extra/Черновик.md': claim,
  },
}

export async function run(t) {
  const { page, ok } = t
  const panel = page.locator('.research:visible')
  const shot = async name => {
    if (process.env.FLINT_DOCS) await page.screenshot({path: path.join(process.env.FLINT_DOCS, name + '.png')})
  }
  await page.waitForFunction(() => window.app?.metadata.get('Ночная смена.md'))
  await page.evaluate(() => app.workspace.openFile('Ночная смена.md'))
  await page.waitForFunction(() => app.workspace.activeEditor)
  await page.evaluate(() => {
    const view = app.workspace.activeEditor
    view.dispatch({ selection: { anchor: view.state.doc.line(3).to } })
    app.commands.run('research:videos')
  })
  await panel.getByText(claim, {exact: true}).waitFor()
  const dir = process.env.FLINT_SEMANTIC_DIR ?? '.service/semantic'
  if (!fs.existsSync(path.join(dir, 'model_quantized.onnx'))) {
    await panel.getByText(/Модель недоступна/).waitFor()
    ok('uninstalled model gives local setup instructions', true)
    return
  }
  await panel.getByText(earlier).waitFor()
  ok('only previous scripts, not other drafts', await panel.locator('article').count() === 1 && await panel.getByText('Менее похожие · 1').count() === 1)
  ok('the top hit is a paraphrase and points out different years', (await panel.locator('article').first().innerText()).includes('Сверить годы · 1987 и 1983'))
  await shot('research-videos')
  await panel.locator('article').first().getByText('+ Деталь').click()
  await panel.getByText('По смыслу', {exact:true}).click()
  await panel.getByLabel('Тема исследования').fill('Кто заметил движение роботов ночью?')
  await panel.getByText(/Сотрудник службы/).waitFor()
  ok('weak matches are collapsed', await panel.getByText(/кастрюле/).count() === 0)
  await shot('research-meaning')
  await panel.getByText(/Менее похожие/).click()
  const hits = await panel.locator('.body').allTextContents()
  ok('semantic query finds unnamed source before unrelated text', hits.findIndex(text => text.includes('Сотрудник службы')) < hits.findIndex(text => text.includes('кастрюле')))
  ok('never returns the active note', !((await panel.locator('.source').allTextContents()).some(text => text.includes('Ночная смена'))))
  await panel.locator('nav button').filter({ hasText: 'Детали' }).click()
  ok('remembered excerpt kept across modes', await panel.getByText(earlier).count() === 1)
  await panel.getByText('Ролики', {exact:true}).click()
  await panel.getByLabel('Тема исследования').fill('')
  await panel.getByText(earlier).waitFor()
  await page.evaluate(() => {
    const view = app.workspace.activeEditor
    view.dispatch({ selection: { anchor: view.state.doc.line(13).from } })
  })
  await panel.locator('.context').filter({ hasText:'Камера в зале' }).waitFor()
  ok('follows cursor with blank query', true)

  const empty = await page.evaluate(() => app.vault.searchSemantic({ query:'Страж', exclude:'', files:[] }))
  ok('empty archive stays empty', empty.notes === 0 && !empty.matches.length)
  const file = 'Мои видео/12 · Первая ночь.md'
  const replacement = 'Плёнку со старой записью нашли в ящике письменного стола.'
  t.write(file, replacement)
  await page.waitForFunction(async ({ file, replacement }) => {
    const result = await app.vault.searchSemantic({ query: 'старая запись', exclude: '', files: [file] })
    return result.matches.length === 1 && result.matches[0].text === replacement
  }, {file, replacement}, {polling: 600})
  ok('edited passage replaces the old result', true)
  fs.unlinkSync(path.join(t.vault, file))
  await page.waitForFunction(async file => {
    const result = await app.vault.searchSemantic({ query: 'старая запись', exclude: '', files: [file] })
    return !result.notes && !result.matches.length
  }, file, {polling: 600})
  ok('deleted script is not served from cache', true)
}
