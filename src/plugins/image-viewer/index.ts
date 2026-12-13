import { installInspector } from './inspect'
import { Plugin } from '../../api'
import './style.css'

const EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif']

export default class ImageViewer extends Plugin {
  onload() {
    this.register(installInspector(this.app))
    this.registerView(
      'image',
      ({ app, path, containerEl }) => {
        const box = containerEl.appendChild(document.createElement('div'))
        box.className = 'image-view'
        const img = box.appendChild(document.createElement('img'))
        const show = (file: string) => {
          // The timestamp makes the browser fetch a changed file again.
          img.src = `${app.vault.url(file)}&t=${Date.now()}`
          img.alt = file
          img.dataset.originalSrc = img.src
        }
        show(path)
        let current = path
        return {
          onExternalChange: () => show(current),
          onRename: (renamed) => show((current = renamed)),
          destroy: () => box.remove(),
        }
      },
      EXTENSIONS,
    )
  }
}
