import type { App } from '../../api'

// Offer, never silently substitute, a larger sibling whose filename specifies a matching aspect ratio.
function largerSibling(app:App, src:string, width:number, height:number) {
  const url = new URL(src, location.href)
  if (url.origin !== location.origin || url.pathname !== '/api/file') return
  const path = url.searchParams.get('path')
  if (!path) return
  const folder = path.slice(0,path.lastIndexOf('/')+1)
  const normalize = (name:string) => name.toLowerCase().replace(/[ _.–—-]+/g,'')
  const stem = normalize(path.slice(folder.length).replace(/\.[^.]+$/,'').replace(/[-_ ]\d+x\d+$/i,''))
  if (stem.length < 6) return
  const matches = []
  for (const entry of app.vault.files()) {
    if (!entry.path.startsWith(folder) || entry.path === path) continue
    const name = entry.path.slice(folder.length)
    const m = name.match(/^([^/]+)[-_ ](\d{2,6})[x×](\d{2,6})\.(?:png|jpe?g|webp|avif)$/i)
    if (!m || +m[2] <= width || Math.abs(+m[2]*height/(+m[3]*width)-1) > 0.01) continue
    const base=normalize(m[1])
    if (base === stem || (stem.length >= 12 && base.endsWith(stem) && base.length-stem.length <= 5)) {
      matches.push({path:entry.path, width:+m[2], height:+m[3]})
    }
  }
  return matches.sort((a,b)=>b.width-a.width)[0]
}

const selector = 'img.lp-image, .image-view img, img.base-cover, .embed-card-image img, .docx img'

/** One capture listener covers virtualized editor widgets and nested note embeds. */
export function installInspector(app:App) {
  let close: (() => void) | undefined
  function select(e: MouseEvent) {
    if (e.button || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    const target = e.target
    if (!(target instanceof HTMLImageElement) || !target.matches(selector)) return
    e.preventDefault()
    e.stopImmediatePropagation()
    if (e.type !== 'click' || close) return
    close = inspect(app,target, () => { close = undefined })
  }
  const events = ['mousedown','click'] as const
  for (const type of events) document.addEventListener(type, select, true)
  document.body.classList.add('inspect-images')
  return () => {
    close?.()
    for (const type of events) document.removeEventListener(type, select, true)
    document.body.classList.remove('inspect-images')
  }
}

function inspect(app:App, source: HTMLImageElement, disposed: () => void) {
  const dialog = document.body.appendChild(document.createElement('dialog'))
  dialog.className = 'photo-inspector'
  dialog.setAttribute('aria-label','Просмотр изображения')
  const stage = dialog.appendChild(document.createElement('div'))
  stage.className = 'photo-stage'
  const image = stage.appendChild(document.createElement('img'))
  image.dataset.originalQuality = 'true'
  image.alt = source.alt
  image.draggable = false
  const hint = dialog.appendChild(document.createElement('div'))
  hint.className = 'photo-hint'
  hint.textContent = 'Загружаю оригинал…'
  const bar = dialog.appendChild(document.createElement('div'))
  bar.className = 'photo-tools'
  function button(label: string, title: string, run: () => void) {
    const b = bar.appendChild(document.createElement('button'))
    b.textContent = label
    b.title = title
    b.setAttribute('aria-label',title)
    b.onclick = run
    return b
  }

  let x = 0, y = 0, angle = 0, zoom = 1, fitted = true, ready = false
  let ownsFullscreen = false
  const focus = document.activeElement
  function render() {
    if (!ready) return
    const rad = angle * Math.PI / 180
    const cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad))
    const w = image.naturalWidth*cos + image.naturalHeight*sin
    const h = image.naturalWidth*sin + image.naturalHeight*cos
    const width = stage.clientWidth, height = stage.clientHeight
    if (fitted) {
      zoom = Math.min(width/w, height/h)
      x = y = 0
    }
    const limitX = (width+w*zoom)/2 - Math.min(42,w*zoom/2)
    const limitY = (height+h*zoom)/2 - Math.min(42,h*zoom/2)
    x = Math.max(-limitX,Math.min(limitX,x))
    y = Math.max(-limitY,Math.min(limitY,y))
    image.style.transform = `translate(-50%, -50%) translate(${x}px,${y}px) rotate(${angle}deg) scale(${zoom})`
    percent.textContent = Math.round(zoom*100) + '%'
  }
  function scale(next:number, px=0, py=0) {
    if (!ready) return
    fitted = false
    const value = Math.min(Math.max(32,stage.clientWidth/image.naturalWidth,stage.clientHeight/image.naturalHeight),Math.max(0.001,next))
    x = px + (x-px)*value/zoom
    y = py + (y-py)*value/zoom
    zoom = value
    render()
  }
  function rotate(delta:number) {
    const a = delta*Math.PI/180
    ;[x,y] = [x*Math.cos(a)-y*Math.sin(a), x*Math.sin(a)+y*Math.cos(a)]
    angle = (angle+delta)%360
    render()
  }
  function reset() { fitted = true; angle = 0; render() }
  function original() { x=y=0; scale(1) }
  const resize = new ResizeObserver(render)
  resize.observe(stage)
  function close() {
    if (!dialog.isConnected) return
    resize.disconnect()
    document.removeEventListener('fullscreenchange', fullscreen)
    dialog.close()
    dialog.remove()
    if (ownsFullscreen && document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => {})
    if (focus instanceof HTMLElement && focus.isConnected) focus.focus({preventScroll:true})
    disposed()
  }
  function fullscreen() {
    if (ownsFullscreen && !document.fullscreenElement) close()
  }
  button('−','Уменьшить',()=>scale(zoom/1.3))
  const percent = button('100%','Оригинальный размер 1:1',original)
  button('+','Увеличить',()=>scale(zoom*1.3))
  button('↶','Повернуть влево',()=>rotate(-90))
  button('↷','Повернуть вправо',()=>rotate(90))
  button('Вписать','Сбросить и вписать',reset)
  button('×','Закрыть',close)
  dialog.oncancel = e => { e.preventDefault(); close() }
  dialog.onkeydown = e => {
    const actions: Record<string,()=>void> = { Escape:close, '0':reset, '1':original, '+':()=>scale(zoom*1.3), '=':()=>scale(zoom*1.3), '-':()=>scale(zoom/1.3) }
    const action = actions[e.key]
    if (action) { e.preventDefault(); e.stopPropagation(); action() }
  }
  const center = (e:MouseEvent) => {
    const box = stage.getBoundingClientRect()
    return [e.clientX-box.left-box.width/2,e.clientY-box.top-box.height/2] as const
  }
  stage.addEventListener('wheel',e=>{
    e.preventDefault()
    e.stopPropagation()
    const delta = e.deltaY*(e.deltaMode ? 30 : 1)
    if (e.shiftKey) rotate(Math.sign(delta || e.deltaX)*5)
    else scale(zoom*Math.exp(-Math.max(-300,Math.min(300,delta))*0.002),...center(e))
  },{passive:false})
  stage.ondblclick = e => {
    if (fitted) scale(zoom < 0.99 ? 1 : zoom*2,...center(e))
    else reset()
  }
  let drag: {id:number; x:number; y:number; turn:boolean} | undefined
  stage.oncontextmenu = e => e.preventDefault()
  stage.onpointerdown = e => {
    if (!ready || drag || (e.button !== 0 && e.button !== 2)) return
    stage.setPointerCapture(e.pointerId)
    drag = {id:e.pointerId,x:e.clientX,y:e.clientY,turn:e.button === 2}
  }
  stage.onpointermove = e => {
    if (!drag || e.pointerId !== drag.id) return
    const dx=e.clientX-drag.x, dy=e.clientY-drag.y
    drag.x=e.clientX; drag.y=e.clientY
    if (drag.turn) rotate(dx*0.5)
    else if (dx || dy) { fitted=false; x+=dx; y+=dy; render() }
  }
  stage.onlostpointercapture = () => { drag=undefined }
  const originalSrc = source.dataset.originalSrc || source.currentSrc || source.src
  let alternate = false
  let toggle: HTMLButtonElement | undefined
  image.onload = () => {
    if (!image.naturalWidth || !image.naturalHeight) return
    ready = true
    if (!toggle && dialog.isConnected) {
      const match = largerSibling(app,originalSrc,image.naturalWidth,image.naturalHeight)
      if (match) {
        const label = match.width+' × '+match.height
        toggle = button(label,match.path,()=>{
          alternate = !alternate
          ready = false
          hint.textContent = 'Загрузка…'
          toggle!.textContent = alternate ? 'Исходный файл' : label
          toggle!.title = alternate ? 'Вернуться к исходному файлу' : match.path
          toggle!.setAttribute('aria-label',toggle!.title)
          image.src = alternate ? app.vault.url(match.path) : originalSrc
          reset()
        })
        bar.insertBefore(toggle,bar.lastElementChild)
      }
    }
    image.width=image.naturalWidth
    image.height=image.naturalHeight
    hint.textContent = `${image.naturalWidth} × ${image.naturalHeight}   ·   Колесо — масштаб   ·   ЛКМ — двигать   ·   ПКМ — вращать   ·   Esc — закрыть`
    render()
  }
  image.onerror = () => { hint.textContent = 'Не удалось открыть оригинал' }
  image.src = originalSrc
  dialog.showModal()
  document.addEventListener('fullscreenchange',fullscreen)
  if (!document.fullscreenElement && document.fullscreenEnabled) {
    void document.documentElement.requestFullscreen().then(() => {
      ownsFullscreen = true
      if (!dialog.isConnected && document.fullscreenElement === document.documentElement) void document.exitFullscreen().catch(() => {})
    }).catch(() => {}) // The dialog already covers the viewport when browser fullscreen is unavailable.
  }
  return close
}
