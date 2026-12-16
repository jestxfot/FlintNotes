import type { MenuItem as AppMenuItem } from '../../api'
import { showMenu, type MenuItem } from './menu'
import { columnLetter } from './model'
import { HEADER, TableWidget, type TableHost } from './widget'

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

/** Closes the table that is open on the whole screen, if one is. */
let closeOpen: (() => void) | null = null

/**
 * A table on the whole screen of a phone. In the note a table has the width of the screen and its cells are too
 * small for a finger; here its header row and first column stay in place while it scrolls both ways, the cells
 * are large, and the chosen cell is edited in a big field over the keyboard, with buttons to the cell before and
 * after and a menu of its row and column. Every change goes to the note at once, through the table in the note.
 */
export function openFullTable(inline: TableWidget, host: TableHost, at?: { r: number; c: number }): void {
  closeOpen?.()
  const { app } = host

  const overlay = el('div', 'ft-full')
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', 'Таблица')

  const top = overlay.appendChild(el('header', 'ft-full-top'))
  const done = top.appendChild(el('button', 'ft-full-done', '‹ Готово'))
  done.title = 'Вернуться к заметке'
  const title = top.appendChild(el('div', 'ft-full-title'))
  const addRow = top.appendChild(el('button', 'ft-full-add', '+ Строка'))
  addRow.title = 'Добавить строку в конец'
  const addColumn = top.appendChild(el('button', 'ft-full-add', '+ Столбец'))
  addColumn.title = 'Добавить столбец справа'

  const grid = overlay.appendChild(el('div', 'ft-full-grid'))

  const editor = overlay.appendChild(el('div', 'ft-full-edit'))
  editor.hidden = true
  const label = editor.appendChild(el('div', 'ft-full-label'))
  const place = editor.appendChild(el('div', 'ft-full-place'))
  const actions = editor.appendChild(el('div', 'ft-full-actions'))
  const back = actions.appendChild(el('button', 'ft-full-step', '‹'))
  back.setAttribute('aria-label', 'Предыдущая ячейка')
  const forth = actions.appendChild(el('button', 'ft-full-step', '›'))
  forth.setAttribute('aria-label', 'Следующая ячейка')
  const more = actions.appendChild(el('button', 'ft-full-step', '⋯'))
  more.setAttribute('aria-label', 'Строка и столбец: действия')
  const ok = actions.appendChild(el('button', 'ft-full-ok', 'Готово'))

  let picked: { r: number; c: number } | null = null
  let field: HTMLTextAreaElement | HTMLSelectElement | HTMLInputElement | null = null
  let table: TableWidget | null = null

  /** What the field holds, as the cell's text. */
  const value = () => (field ? field.value.trim().replace(/\r?\n/g, '<br>') : '')

  /** Writes the field to its cell, if it was changed. */
  function commit(): void {
    if (!table) return
    if (picked && field && picked.r < table.rows && picked.c < table.columns && value() !== table.text(picked.r, picked.c)) {
      table.setCell(picked.r, picked.c, value())
    } else table.flush()
  }

  function mark(): void {
    for (const old of grid.querySelectorAll('.ft-picked, .ft-touched')) old.classList.remove('ft-picked', 'ft-touched')
    if (!picked) return
    const cell = grid.querySelector<HTMLElement>(`[data-r="${picked.r}"][data-c="${picked.c}"]`)
    cell?.classList.add('ft-picked')
    cell?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  function leave(): void {
    picked = null
    field = null
    editor.hidden = true
    place.replaceChildren()
    mark()
  }

  /** Shows the cell in the field below; the cell before stays as it was written. */
  function pick(r: number, c: number): boolean {
    if (!table) return true
    commit()
    picked = { r, c }
    const column = table.column(c)
    const current = table.text(r, c)
    const letter = host.extended ? columnLetter(c) : ''
    label.textContent =
      r === HEADER
        ? `Название столбца${letter ? ` ${letter}` : ''}`
        : `${host.extended ? `${letter}${r + 1}` : `Строка ${r + 1}`} · ${column.name || 'без названия'}`
    const typed = host.extended && r !== HEADER && !current.startsWith('=')
    if (typed && column.type === 'select') {
      const select = el('select', 'ft-full-field')
      for (const option of ['', ...new Set([...column.options, current].filter(Boolean))]) select.append(new Option(option || '—', option, false, option === current))
      select.onchange = () => commit()
      field = select
    } else if (typed && column.type === 'date') {
      const date = el('input', 'ft-full-field')
      date.type = 'date'
      date.value = current.slice(0, 10)
      field = date
    } else {
      const area = el('textarea', 'ft-full-field')
      area.rows = 2
      area.value = current.replace(/<br\s*\/?>/gi, '\n')
      area.enterKeyHint = 'next'
      if (typed && column.type === 'number') area.inputMode = 'decimal'
      field = area
    }
    field.onkeydown = (event) => {
      event.stopPropagation()
      if (event.key === 'Escape') leave()
      else if (event.key === 'Enter' && !event.shiftKey && !(field instanceof HTMLSelectElement)) {
        event.preventDefault()
        step(1)
      }
    }
    place.replaceChildren(field)
    editor.hidden = false
    mark()
    field.focus()
    if (field instanceof HTMLTextAreaElement) field.setSelectionRange(field.value.length, field.value.length)
    return true
  }

  /** To the cell after (or before) in reading order; past the last one a row is added. */
  function step(by: 1 | -1): void {
    if (!table || !picked) return
    commit()
    const to = table.neighbour(picked.r, picked.c, by)
    if (to) pick(to.r, to.c)
  }

  /** The menu of a cell as the phone's sheet from the bottom. */
  function menu(event: MouseEvent | { x: number; y: number }, items: MenuItem[]): boolean {
    let section = 0
    const converted: AppMenuItem[] = items.map((item) => ({
      title: (item.checked ? '✓ ' : '') + item.label,
      section: `table-${(section += item.separator ? 1 : 0)}`,
      onClick: () => item.action?.(),
    }))
    if (app.menus.show(event, 'table-cell', null, converted)) return true
    if (event instanceof MouseEvent) showMenu(event, items)
    return true
  }

  const count = () => {
    if (!table) return
    // Only the size: the word «Таблица» did not fit beside the buttons on a narrow phone.
    title.textContent = `${table.rows} × ${table.columns}`
    title.title = `Таблица: строк ${table.rows}, столбцов ${table.columns}`
  }

  table = new TableWidget(
    grid,
    {
      ...host,
      setSource: (source) => {
        // The note was changed or closed under the table: what is here can no longer be put back in its place.
        if (!inline.connected) {
          app.notice('Таблица закрыта: заметка изменилась')
          return close()
        }
        host.setSource(source)
      },
    },
    inline.source,
    {
      pick,
      menu: (event, items) => {
        commit()
        return menu(event, items)
      },
      drawn: () => {
        count()
        // A row or a column deleted from the menu may have taken the chosen cell with it.
        if (picked && table && (picked.r >= table.rows || picked.c >= table.columns)) leave()
        else mark()
      },
    },
  )
  count()

  done.onclick = () => close()
  ok.onclick = () => {
    commit()
    leave()
  }
  back.onclick = () => step(-1)
  forth.onclick = () => step(1)
  more.onclick = (event) => {
    // The click must not reach the window, where a click closes the menu that it has just opened.
    event.stopPropagation()
    if (!table || !picked) return
    commit()
    const box = more.getBoundingClientRect()
    menu({ x: box.left, y: box.top }, table.menuItems(picked.r, picked.c))
  }
  addRow.onclick = () => {
    commit()
    table?.insertRow(table.rows)
  }
  addColumn.onclick = () => {
    commit()
    table?.insertColumn(table.columns)
  }
  // The buttons keep the keyboard up: a press on them does not take the focus from the field.
  for (const button of [back, forth, more, ok]) button.onpointerdown = (event) => event.preventDefault()

  // The phone's back button (and the browser's) closes the table first, before it leaves the note.
  history.pushState({ flintTable: true }, '', location.href)
  const onBack = () => close(true)
  window.addEventListener('popstate', onBack)
  const onKey = (event: KeyboardEvent) => event.key === 'Escape' && !field && (event.stopPropagation(), close())
  window.addEventListener('keydown', onKey, true)

  function close(byBack = false): void {
    if (closeOpen !== close) return
    closeOpen = null
    commit()
    window.removeEventListener('popstate', onBack)
    window.removeEventListener('keydown', onKey, true)
    overlay.remove()
    if (!byBack && history.state?.flintTable) history.back()
  }
  closeOpen = close

  document.body.append(overlay)
  ;(document.activeElement as HTMLElement | null)?.blur?.()
  // The cell that was touched in the note is shown, without the keyboard yet: a second touch edits it.
  if (at) {
    const cell = grid.querySelector<HTMLElement>(`[data-r="${at.r}"][data-c="${at.c}"]`)
    cell?.scrollIntoView({ block: 'center', inline: 'center' })
    cell?.classList.add('ft-touched')
  }
}
