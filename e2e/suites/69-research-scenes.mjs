export const viewport = { width:1280, height:864 }
export const vault = {
  plugins: ['research','links'],
  files: {
    'Выпуск.md': '[[Архив/Письмо]]\n## Начало\nДеталь: Показать конверт\n## Финал\nДеталь: Сверить даты\n',
    'Архив/Письмо.md': 'Факт: На бумаге тёмная печать',
  },
}

export async function run({page,ok}) {
  const panel = page.locator('.research:visible')
  const item = text => panel.locator('article').filter({hasText:text})
  const stamp = item('тёмная печать')
  const status = panel.getByLabel('Статус деталей')
  const scene = panel.getByLabel('Фильтр по сцене')
  const search = panel.getByLabel('Поиск по деталям')
  const assigned = stamp.getByLabel('Сцена для детали')
  const details = () => panel.locator('nav button').filter({hasText:'Детали'}).click()
  async function open() {
    await page.waitForFunction(()=>window.app?.metadata.get('Выпуск.md'))
    await page.evaluate(()=>{app.workspace.openFile('Выпуск.md'); app.panels.reveal('research')})
  }
  await open()
  await panel.getByLabel('Включить архивы').check()
  await stamp.getByText('+ Деталь').click()
  await details()
  await item('конверт').waitFor()
  ok('local detail inherits heading',await item('конверт').locator('option:checked').innerText()==='Начало')
  await assigned.selectOption({label:'Финал'})
  await scene.selectOption({label:'Финал · 2'})
  ok('assigned and inline details together', await panel.locator('article').count()===2 && await item('конверт').count()===0)
  await search.fill('архив ТЕМНАЯ финал')
  ok('combine folder, scene and text',await panel.locator('article').count()===1 && await stamp.count()===1)
  await stamp.getByText('К сцене').click()
  await page.waitForFunction(()=>{const s=app.workspace.activeEditor.state;return s.doc.lineAt(s.selection.main.head).text==='## Финал'})
  await stamp.getByLabel('Использовано').click()
  await status.selectOption('done')
  await stamp.waitFor()
  ok('only used',await panel.locator('article').count()===1)
  await page.evaluate(()=>app.state.flush())
  await page.reload()
  await open()
  await details()
  await status.selectOption('all')
  await stamp.waitFor()
  await assigned.locator('option').filter({hasText:'Финал'}).waitFor({state:'attached'})
  ok('assignment survives reload',await stamp.locator('option:checked').innerText()==='Финал')
  await page.evaluate(()=>{
    const view=app.workspace.activeEditor
    const from=view.state.doc.toString().indexOf('Финал')
    view.dispatch({changes:{from,to:from+5,insert:'Развязка'}})
  })
  await stamp.getByText(/Заголовок изменился/).waitFor()
  await assigned.selectOption({label:'Развязка'})
  await stamp.getByText(/Заголовок изменился/).waitFor({state:'hidden'})
  ok('rename can be repaired',await stamp.getByText(/Заголовок изменился/).count()===0)
}
