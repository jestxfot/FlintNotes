import { mount, unmount } from 'svelte'
import { Plugin } from '../../api'
import Desk from './Desk.svelte'
import { continuation } from './continue'
import { ghost } from './ghost'
import { Library } from './library'
import { lore } from './lore'
import { markupDialog } from './markup'
import { modes, type Mode } from './review'
import './style.css'

/**
 * The research plugin has no panel: what the vault knows is drawn in the text being written.
 * - under a paragraph: grey hints, one sentence each, every one from a real note (ghost.ts);
 * - in the text: underlines where a sentence repeats a cancelled position, a caveat or a past video (lore.ts);
 * - the desk for the end of the work: check before recording, chronology, board.
 * The vault speaks through its own marks: see grammar.ts.
 */
export default class Research extends Plugin {
  onload() {
    const { app } = this
    const library = new Library(app)
    this.addSettings([{
      key: 'folders', type: 'lines', name: 'Папки прошлых роликов', default: 'Done',
      desc: 'По одному пути от корня хранилища на строку, с подпапками. Также считаются роликами заметки со ссылкой на одноимённую базу, например [[Done.base]].',
    }])
    const folders = () => {
      library.folders = (this.getSetting<string>('folders') || 'Done').split('\n').map(f => f.trim().replace(/^\/+|\/+$/g, '')).filter(Boolean)
    }
    folders()
    this.onSettingChange(folders)
    this.register(library.watch())

    const hints = ghost(app, library)
    const marks = lore(library)
    const draft = continuation(app, library)
    this.registerEditorExtension([hints.extension, marks.extension, draft.extension])

    const editor = (run: (view: NonNullable<typeof app.workspace.activeEditor>) => unknown) => () => {
      const view = app.workspace.activeEditor
      if (!view) return app.notice('Откройте заметку')
      run(view)
    }
    this.addCommand({ id: 'hints', name: 'Подсказки к абзацу: показать или скрыть', hotkey: 'Alt+Slash', scope: 'note', callback: editor(view => hints.actions.toggle(view)) })
    this.addCommand({ id: 'hint-next', name: 'Подсказки: следующая', callback: editor(view => hints.actions.next(view)) })
    this.addCommand({ id: 'hint-previous', name: 'Подсказки: предыдущая', callback: editor(view => hints.actions.previous(view)) })
    this.addCommand({ id: 'hint-open', name: 'Подсказки: открыть источник', callback: editor(view => hints.actions.open(view)) })
    this.addCommand({ id: 'hint-remark', name: 'Подсказки: записать ремаркой под абзацем', callback: editor(view => hints.actions.remark(view)) })
    this.addCommand({ id: 'hint-dismiss', name: 'Подсказки: больше не показывать эту', callback: editor(view => hints.actions.dismiss(view)) })
    this.addCommand({
      id: 'lore-next', name: 'Следующая пометка в тексте', hotkey: 'F8', scope: 'note',
      callback: editor(async view => { if (!await marks.next(view, 1)) app.notice('Дальше пометок нет') }),
    })
    this.addCommand({
      id: 'lore-previous', name: 'Предыдущая пометка в тексте', hotkey: 'Shift+F8',
      callback: editor(async view => { if (!await marks.next(view, -1)) app.notice('Выше пометок нет') }),
    })

    this.addCommand({ id: 'continue', name: 'Продолжи: следующий абзац (локальная модель)', hotkey: 'Alt+Period', scope: 'note', callback: editor(view => draft.actions.start(view)) })
    this.addCommand({ id: 'continue-accept', name: 'Продолжи: вставить предложенный абзац', callback: editor(view => { if (!draft.actions.accept(view)) app.notice('Нет готового продолжения') }) })
    this.addCommand({ id: 'continue-dismiss', name: 'Продолжи: убрать предложенный абзац', callback: editor(view => draft.actions.dismiss(view)) })
    this.addCommand({ id: 'markup', name: 'Предложить разметку заметки (локальная модель)', scope: 'note', callback: editor(view => markupDialog(app, view)) })

    let close: (() => void) | undefined
    const open = async (initial: Mode) => {
      const file = app.workspace.active?.path
      if (!file?.endsWith('.md')) return app.notice('Откройте заметку для разбора')
      const text = app.workspace.activeEditor?.state.doc.toString() ?? await app.metadata.read(file)
      if (text === undefined || app.workspace.active?.path !== file) return
      close?.()
      const target = document.body.appendChild(document.createElement('div'))
      const dispose = () => {
        if (close === dispose) close = undefined
        void unmount(instance)
        target.remove()
      }
      const instance = mount(Desk, { target, props: { app, file, text, initial, onclose: dispose } })
      close = dispose
    }
    this.register(() => close?.())
    for (const [id, label] of Object.entries(modes)) {
      this.addCommand({ id, name: 'Исследование · ' + label, scope: 'note', callback: () => void open(id as Mode) })
    }
  }
}
