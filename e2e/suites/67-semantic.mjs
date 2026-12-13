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
  const ghost = page.locator('.rs-ghost')
  const shot = async name => {
    if (process.env.FLINT_DOCS) await page.screenshot({path: path.join(process.env.FLINT_DOCS, name + '.png')})
  }
  await page.waitForFunction(() => window.app?.metadata.get('Ночная смена.md'))
  await page.evaluate(() => app.workspace.openFile('Ночная смена.md'))
  await page.waitForFunction(() => app.workspace.activeEditor)
  const dir = process.env.FLINT_SEMANTIC_DIR ?? '.service/semantic'
  if (!fs.existsSync(path.join(dir, 'model_quantized.onnx'))) {
    const result = await page.evaluate(() => app.vault.searchSemantic({ query: 'сторож', exclude: '' }))
    ok('without the model the server says so and hints stay lexical', result.unavailable === true)
    return
  }
  await page.evaluate(() => {
    const view = app.workspace.activeEditor
    view.focus()
    view.dispatch({ selection: { anchor: view.state.doc.line(3).to } })
    app.commands.run('research:hints')
  })
  const retold = ghost.locator('.rs-hint').filter({ hasText: earlier })
  await retold.waitFor({ timeout: 20000 }).catch(async e => {
    const near = await page.evaluate(() => app.vault.searchSemantic({ query: app.workspace.activeEditor.state.doc.line(3).text, exclude: 'Ночная смена.md' }))
    throw new Error(e.message.slice(0, 80) + ' near=' + JSON.stringify(near.matches.map(m => [m.file, m.line, m.score.toFixed(3)])) + ' ready=' + near.ready + '/' + near.total)
  })
  ok('a retelling in other words is found by meaning', true)
  ok('it is a past video and the year differs', (await retold.innerText()).includes('Другой год · 1983') && await retold.locator('.rs-blue, .rs-glyph').first().innerText() === '↺', await ghost.innerText())
  const text = await ghost.innerText()
  ok('drafts and an embedding page are not past videos', !(await ghost.locator('.rs-hint').filter({ hasText: 'Ролик' }).allInnerTexts()).some(s => /План|Проверка|Обзор|Черновик/.test(s)), text)
  ok('unrelated note is not offered', !text.includes('кастрюле'), text)
  await shot('research-hints')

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
