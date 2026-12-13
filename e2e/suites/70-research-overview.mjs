export const viewport = {width:1400,height:960}
export const vault = {
  plugins: ['research','links'],
  files:{
    'Выпуск.md':'---\nlink:\n  - "[[Когда пришло письмо]]"\n---\n## Вводная\n> **Монтаж · не озвучивать.** Показать штемпель\n[[Соседняя версия]]\n## Где всё это может развалиться\n1. [serious] Неясно, кто видел адресата.\n',
    'Когда пришло письмо.md':[
      '## Что приводят за раннюю доставку','- В письме указан понедельник.', '- Цвет не доказывает дату.',
      '## Главные уязвимости','1. **Ошибка в дате.** Автор мог ошибиться.',
      '## Карта доказательности','| Материал | Что даёт |','|---|---|','| Письмо | [К] Видна дата |',
      '| Конверт | [Т] Цвет выгорел |','## Карта доказательности','| Материал | Статус | Что даёт | Чего не даёт |','|---|---|---|---|',
      '| Штемпель | Сверено | Место отправки | Имя адресата |','## Вопросы для дальнейшей проверки','- Проверить чернила.', '- Найти оригинал.',
    ].join('\n'),
    'Соседняя версия.md':'## Против\n- Постороннее возражение\nФакт: Иной источник',
    'archive/Дубль.md':'Письмо из старой редакции\n'.repeat(40),
    'Другой.md':'Письмо содержит помарку.\nПисьмо содержит помарку.\nПисьмо содержит ещё одну строку.',
  }
}
export async function run({page,ok}) {
  await page.waitForFunction(()=>window.app?.metadata.get('Выпуск.md'))
  await page.evaluate(()=>{app.workspace.openFile('Выпуск.md');app.panels.reveal('research')})
  const panel=page.locator('.research:visible')
  const tab=name=>panel.locator('nav button').filter({hasText:name}).click()
  const item=text=>panel.locator('article').filter({hasText:text})
  await item('Автор мог ошибиться').waitFor()
  ok('primary sources only for overview arguments',await item('Постороннее').count()===0 && await item('понедельник').count()===1)
  ok('editing cues and questions',await item('Показать штемпель').count()===1 && await item('Неясно').count()===0)
  ok('weak evidence goes to limitations',await panel.locator('.heading').filter({hasText:'Ограничения'}).evaluate(el=>el.nextElementSibling.innerText.includes('не доказывает')))
  ok('theory and evidence separate',await panel.locator('.heading').filter({hasText:'Предположения'}).evaluate(el=>el.nextElementSibling.innerText.includes('Цвет выгорел')) && await panel.locator('.heading').filter({hasText:'Наблюдения и источники'}).evaluate(el=>el.nextElementSibling.innerText.includes('Видна дата')))
  for(const [label,yes,no] of [['Наблюдения и источники','Место отправки','Имя адресата'],['Ограничения','Имя адресата','Место отправки']]){
    await panel.locator('.heading').filter({hasText:label}).getByRole('button').click()
    ok('split evidence column '+label,await item(yes).count()===1 && await item(no).count()===0)
    await panel.getByText('Вернуться к обзору').click()
  }
  await panel.locator('.heading').filter({hasText:'Проверить'}).getByRole('button').click()
  await item('Проверить чернила').waitFor()
  await panel.getByText('Вернуться к обзору').click()
  await panel.getByLabel('Тема исследования').fill('письмо')
  await tab('Факты')
  await item('помарку').waitFor()
  ok('archive excluded and table first',await item('старой редакции').count()===0 && (await panel.locator('article').first().innerText()).includes('Видна дата'))
  await item('помарку').getByText(/Ещё из заметки/).click()
  ok('duplicates removed when expanded',await item('помарку').count()===1 && await item('ещё одну').count()===1)
  await panel.getByLabel('Включить архивы').check()
  await item('старой редакции').waitFor()
  ok('archive opt-in',await item('старой редакции').count()===1)
  await item('Видна дата').locator('.source').click()
  await page.waitForFunction(()=>{const s=app.workspace.activeEditor?.state;return s?.doc.lineAt(s.selection.main.head).text.includes('Видна дата')})
  ok('table jump pins script',await panel.getByText('Открепить').count()===1)
}
