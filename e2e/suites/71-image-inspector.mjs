import { fixture } from '../helpers.mjs'
export const viewport={width:1100,height:800}
export const vault={
  plugins:['image-viewer','links'],
  files:{
    'pic.png':fixture('pic.png'),
    'map.svg':'<svg width="2300" height="300" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="red"/></svg>',
    'Photo.md':'# Photo\n\n![[pic.png|28]]\n\n![Map|260](map.svg)\n\nend\n',
  }
}
export async function run(t) {
  const {page,ok}=t
  const modal=page.locator('.photo-inspector')
  const pic=modal.locator('img')
  const stage=modal.locator('.photo-stage')
  const transform=()=>pic.evaluate(img=>img.style.transform)
  await t.open('Photo')
  await page.locator('img.lp-image').last().click()
  await modal.getByText(/2300 × 300/).waitFor()
  ok('original SVG, not drawn copy', (await pic.getAttribute('src')).includes('/api/file'))
  ok('viewport filled', (await modal.boundingBox()).width===1100)
  await modal.getByLabel('Оригинальный размер 1:1').click()
  ok('one to one',Math.round((await pic.boundingBox()).width)===2300)
  await page.mouse.move(350,250)
  await page.mouse.wheel(0,-150)
  await page.waitForFunction(()=>document.querySelector('.photo-stage img').getBoundingClientRect().width>2300)
  const drag=async button=>{
    const before=await transform()
    await page.mouse.down({button})
    await page.mouse.move(480,350,{steps:5})
    await page.mouse.up({button})
    return before!==await transform()
  }
  ok('drag to pan',await drag('left'))
  await page.mouse.move(350,250)
  ok('free rotation',await drag('right') && (await transform()).includes('rotate(65deg)'))
  await modal.getByLabel('Сбросить и вписать').click()
  await modal.getByLabel('Повернуть вправо').click()
  ok('quarter turn',(await transform()).includes('rotate(90deg)'))
  await page.keyboard.press('Escape')
  await modal.waitFor({state:'detached'})
  await page.waitForFunction(()=>!document.fullscreenElement)
  await page.locator('img.lp-image').first().click()
  await modal.getByText(/40 ×/).waitFor()
  ok('wiki embed opens original',await pic.evaluate(img=>img.naturalWidth===40))
  await modal.getByLabel('Закрыть').click()
  await page.waitForFunction(()=>!document.fullscreenElement)
  await t.row('pic.png').click()
  await page.locator('.image-view img').click()
  await stage.waitFor()
  await modal.getByLabel('Закрыть').click()
  ok('file tab viewer closes',await modal.count()===0)
}
