import { mount, unmount } from 'svelte'
import { Plugin } from '../../api'
import { Notebook, tabs } from './notebook.svelte'
import Panel from './Panel.svelte'

export default class Research extends Plugin {
  onload() {
    const { app } = this
    const book = new Notebook(app)
    this.register(app.vault.on('rename', (entry, from) => book.rename(from, entry.path)))
    this.addPanel({
      id: 'research', title: 'Исследование', side: 'right',
      icon: 'M6.5 11.5a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM10 10l4.5 4.5M4 5.5h5M4 8h3',
      mount(target) {
        const panel = mount(Panel, { target, props: { app, book } })
        return () => void unmount(panel)
      },
    })
    const ids = ['facts', 'mentions', 'arguments', 'timeline', 'details']
    tabs.forEach((tab, i) => this.addCommand({ id: ids[i], name: 'Исследование · ' + tab, callback: () => book.show(tab) }))
    this.addCommand({ id: 'pin', name: 'Закрепить или открепить сценарий', callback: () => book.togglePin() })
    this.addCommand({ id: 'save', name: 'Добавить выделение в детали сценария', scope: 'note', callback: () => book.saveSelection() })
    this.addCommand({
      id: 'selection', name: 'Найти упоминания выделенного текста',
      scope: 'note', callback: () => book.searchSelection(),
    })
    for (const [id, label] of Object.entries({ fact: 'Факт', pro: 'За', con: 'Против', event: 'Событие', detail: 'Деталь' })) {
      this.addInsertCommand('insert-' + id, 'Исследование · Вставить «' + label + '»', '- ' + label + ': |')
    }
  }
}
