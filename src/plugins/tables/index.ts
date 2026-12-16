import { Plugin, type CodeBlockProcessor } from '../../api'
import './style.css'
import { openFullTable } from './fullscreen'
import { TableWidget, type TableHost } from './widget'

/** The phone's frame is on: its screen is too small to edit a table in the note. */
const phone = () => document.documentElement.classList.contains('mobile')

const PLAIN = `| Столбец 1 | Столбец 2 |
| --------- | --------- |
|           |           |
|           |           |`

const EXTENDED = `\`\`\`table
| Товар      | Цена {number} | Кол-во {number} | Сумма {number} | Готово {checkbox} |
| ---------- | ------------- | --------------- | -------------- | ----------------- |
| Клавиатура | 3500          | 2               | =B1*C1         | x                 |
| Мышь       | 1200          | 1               | =B2*C2         |                   |
| Итого      | <             | <               | =sum(D1:D2)    |                   |
\`\`\``

/**
 * A table of the note. On a phone a touch on it opens it on the whole screen, at the touched cell, instead of
 * editing the small cell in place; on a computer it is edited where it is.
 */
const processor =
  (extended: boolean): CodeBlockProcessor =>
  (source, el, ctx) => {
    const host: TableHost = { app: ctx.app, path: ctx.path, extended, setSource: ctx.setSource }
    const table: TableWidget = new TableWidget(el, host, source, {
      pick: (r, c) => phone() && (openFullTable(table, host, { r, c }), true),
      menu: (event, _items, r, c) => {
        if (!phone()) return false
        event.preventDefault()
        openFullTable(table, host, { r, c })
        return true
      },
      expand: () => openFullTable(table, host),
    })
    return table
  }

export default class Tables extends Plugin {
  onload() {
    // Ordinary Markdown tables stay ordinary text; they only get a table editor.
    this.registerBlockRenderer('Table', processor(false))
    // A ```table block is the same table with formulas, column types and merged cells.
    this.registerCodeBlockProcessor('table', processor(true))

    const insert = (text: string) => {
      const editor = this.app.workspace.activeEditor
      if (!editor) {
        this.app.notice('Откройте заметку, чтобы вставить таблицу')
        return
      }
      const { doc } = editor.state
      const line = doc.lineAt(editor.state.selection.main.head)
      const br = editor.state.lineBreak
      // A table is only recognised after an empty line; the cursor ends up below it.
      const above = line.number > 1 ? doc.line(line.number - 1).text.trim() : ''
      const gap = line.text.trim() ? br + br : above ? br : ''
      const block = gap + text.replace(/\n/g, br) + br + br
      const at = line.text.trim() ? line.to : line.from
      editor.dispatch({ changes: { from: at, to: line.to, insert: block }, selection: { anchor: at + block.length } })
      editor.focus()
    }
    this.addCommand({ id: 'insert', name: 'Вставить таблицу', callback: () => insert(PLAIN) })
    this.addCommand({
      id: 'full-screen',
      name: 'Открыть таблицу на весь экран',
      icon: 'maximize-2',
      scope: 'note',
      callback: () => {
        // The table the cursor is in, or the first one on screen.
        const editor = this.app.workspace.activeEditor
        const root = editor?.dom
        if (!root) return this.app.notice('Откройте заметку с таблицей')
        const near = editor.domAtPos(editor.state.selection.main.head).node
        const inside = (near instanceof Element ? near : near.parentElement)?.closest('.lp-block')?.querySelector<HTMLElement>('.ft-expand')
        const button = inside ?? root.querySelector<HTMLElement>('.ft-expand')
        if (!button) return this.app.notice('В заметке не видно таблицы')
        button.click()
      },
    })
    this.addCommand({
      id: 'insert-extended',
      name: 'Вставить расширенную таблицу (формулы, типы, объединение)',
      callback: () => insert(EXTENDED),
    })
  }
}
