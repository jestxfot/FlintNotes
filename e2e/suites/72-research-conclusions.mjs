export const viewport={width:1450,height:1000}
export const vault={
  plugins:['research','links'],
  files:{
    'Расследование.md':[
      '---','link: ["[[Письмо]]"]','---','# Расследование',
      'Дата не установлена. По актуальному решению автора показываем встречу. Прежний порядок отменён.',
      'Формулы ниже «Письмо было потеряно» не являются текущими выводами.',
      'Факт: Письмо было потеряно.',
      'Актуально: Год встречи — 1983.',
      '## Опровергнуто','- Конверт был пуст. Нашли фотографию.',
      '## Наблюдения','Факт: На столе лежит ключ.',
      'Если найдём печать, версия будет опровергнута.',
      'Версия не опровергнута.',
      '## Архивный пример','~~~','Актуально: Внутри кода','~~~',
    ].join('\r\n'),
    'Письмо.md':'Текущий вывод: Год встречи — 1985.\nУстарело: Год встречи — 1980.\n',
  }
}
export async function run({page,ok}){
  const panel=page.locator('.research:visible')
  const heading=name=>panel.locator('.heading').filter({hasText:name})
  const first=name=>heading(name).evaluate(el=>el.nextElementSibling.nextElementSibling.innerText)
  const item=text=>panel.locator('article').filter({hasText:text})
  const open=async()=>{
    await page.waitForFunction(()=>window.app?.metadata.get('Расследование.md'))
    await page.evaluate(()=>{app.workspace.openFile('Расследование.md');app.panels.reveal('research')})
    await heading('Актуальная версия').waitFor()
    await panel.locator('.pair').waitFor()
  }
  await open()
  ok('CRLF frontmatter preserves linked source',await panel.locator('section').getByText('Письмо').count()===1)
  ok('linked conclusions require opt in',await heading('Актуальная версия').innerText().then(s=>s.includes('2')))
  await panel.getByLabel('Выводы из связанных заметок').check()
  ok('opt in brings source conclusion',await heading('Актуальная версия').innerText().then(s=>s.includes('3')))
  await panel.getByLabel('Выводы из связанных заметок').uncheck()
  ok('mixed paragraph split', (await first('Актуальная версия')).includes('показываем встречу') && !(await first('Актуальная версия')).includes('отменён') && (await first('Спорное')).includes('Дата не установлена'))
  ok('explicit rejection only', (await first('Опровергнуто')).includes('пуст') && await heading('Опровергнуто').getByRole('button').count()===0)
  ok('withdrawn quote not promoted',await item('На столе лежит ключ').count()===1 && (await first('Устарело')).includes('не являются текущими выводами'))
  await heading('Устарело').getByRole('button').click()
  ok('old sentence split and repeated quote retired',await item('отменён').count()===1 && await item('Письмо было потеряно').count()===2 && await item('показываем встречу').count()===0)
  await panel.getByText('Вернуться к обзору').click()
  ok('two incompatible active values', (await first('Противоречия')).includes('1983') && (await first('Противоречия')).includes('1985') && !(await first('Противоречия')).includes('1980'))
  await heading('Актуальная версия').getByRole('button').click()
  ok('no fenced conclusions',await item('Внутри кода').count()===0)
  await panel.getByText('Вернуться к обзору').click()
  await item('На столе лежит ключ').getByLabel('Статус вывода').selectOption({label:'Устарело'})
  ok('manual retirement hides observation',await heading('Наблюдения и источники').count()===0)
  await page.evaluate(()=>app.state.flush())
  await page.reload()
  await open()
  await heading('Устарело').getByRole('button').click()
  await item('На столе лежит ключ').waitFor()
  ok('manual override persisted',await item('На столе лежит ключ').getByLabel('Статус вывода').inputValue()==='Устарело')
  await item('На столе лежит ключ').getByLabel('Статус вывода').selectOption('')
  await heading('Наблюдения и источники').waitFor()
  await panel.locator('.pair').click()
  await page.waitForFunction(()=>{const s=app.workspace.activeEditor?.state;return s?.doc.lineAt(s.selection.main.head).text.includes('1983')})
  ok('jump to opposite note',true)
}
