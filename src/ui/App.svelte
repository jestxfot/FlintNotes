<script lang="ts">
  import { mount, onMount, unmount } from 'svelte'
  import { formatHotkey, type Command } from '../core/commands'
  import { cssColor, desktop } from '../core/desktop'
  import { errorMessage } from '../core/notice'
  import { connection } from '../core/vault'
  import { basename, dirname, extname, stripExt } from '../core/path'
  import { app } from '../instance'
  import FileTree from './FileTree.svelte'
  import HelpModal from './HelpModal.svelte'
  import AboutModal from './AboutModal.svelte'
  import MainMenu from './MainMenu.svelte'
  import VaultsModal from './VaultsModal.svelte'
  import ContextMenu from './ContextMenu.svelte'
  import Toolbar from './Toolbar.svelte'
  import Ribbon from './Ribbon.svelte'
  import { TOOLBAR_PLACES } from '../core/toolbars'
  import { drag } from './drag.svelte'
  import { watch } from './reactive.svelte'
  import SettingsModal from './SettingsModal.svelte'
  import Sidebar from './Sidebar.svelte'
  import SuggestModal from './SuggestModal.svelte'
  import KeyboardBar from './KeyboardBar.svelte'
  import { layout, toggleLayout } from './layout.svelte'
  import Sheet from './Sheet.svelte'
  import type { SuggestOptions } from '../core/suggest'
  import type { MenuItem } from '../core/menu'

  let settingsOpen = $state(false)
  let vaultsOpen = $state(false)
  let helpOpen = $state(false)
  let aboutOpen = $state(false)
  let menu = $state.raw<{ x: number; y: number; items: MenuItem[] } | null>(null)
  let suggest = $state.raw<SuggestOptions<any> | null>(null)
  let leftOpen = $state(true)
  let rightOpen = $state(true)
  // Floating sidebars (a setting): they stay out of the way and slide over the note
  // while the pointer is at that edge of the window or on the sidebar itself.
  const peek = $state({ left: false, right: false })
  const peekTimers: Partial<Record<'left' | 'right', ReturnType<typeof setTimeout>>> = {}
  /** Sidebars the user has pinned open with their button: those do not leave with the pointer. */
  const pinned = $state({ left: false, right: false })
  function pin(side: 'left' | 'right') {
    pinned[side] = !pinned[side]
    peek[side] = pinned[side]
  }
  function hover(side: 'left' | 'right', on: boolean) {
    clearTimeout(peekTimers[side])
    if (!on && pinned[side]) return
    // A short wait both ways: a pointer passing by opens nothing, and leaving for a moment closes nothing.
    peekTimers[side] = setTimeout(() => {
      // A menu opened from the sidebar keeps it in place, and so do dragging its edge and typing a name in it.
      // A button that was merely clicked there does not: the focus it keeps would hold the sidebar for ever.
      if (!on && (menu || document.querySelector('aside.resizing') || document.querySelector('aside input:focus'))) return hover(side, false)
      // The pointer came back meanwhile: the sidebar stays.
      if (!on && over[side]) return
      peek[side] = on
    }, on ? 30 : 260)
  }
  // Whether the pointer is on a floating sidebar is worked out from where the pointer is, not from
  // enter and leave events: a sidebar that appears under a pointer standing still gets no "enter".
  const over = { left: false, right: false }
  $effect(() => {
    // A window opened over the app (settings, vaults, help) sends the floating sidebars away.
    if (!(settingsOpen || vaultsOpen || helpOpen || aboutOpen) || !floating) return
    for (const side of ['left', 'right'] as const) {
      if (!floats[side]) continue
      clearTimeout(peekTimers[side])
      over[side] = false
      if (!pinned[side]) peek[side] = false
    }
  })
  function trackPointer(event: MouseEvent) {
    if (!floating || settingsOpen || vaultsOpen || helpOpen || aboutOpen) return
    for (const side of ['left', 'right'] as const) {
      if (!floats[side]) continue
      const box = document.querySelector(`aside.${side}.floating`)?.getBoundingClientRect()
      // A generous strip: the pointer thrown at the edge of the window does not have to hit a hairline.
      const atEdge = side === 'left' ? event.clientX <= 14 : event.clientX >= innerWidth - 14
      const inside = atEdge || (!!box && event.clientX >= box.left - 10 && event.clientX <= box.right + 10 && event.clientY >= box.top - 10 && event.clientY <= box.bottom + 10)
      if (inside === over[side]) continue
      over[side] = inside
      hover(side, inside)
    }
  }

  const { workspace, settings } = app
  const tabs = watch(workspace, ['layout-change'], () => workspace.leaves.filter((leaf) => !leaf.host).map(({ id, path, title, pinned }) => ({ id, path, title, pinned: !!pinned })))
  type TabInfo = (typeof tabs.current)[number]
  const pinnedTabs = $derived(tabs.current.filter((tab) => tab.pinned))
  const plainTabs = $derived(tabs.current.filter((tab) => !tab.pinned))

  // ---- the strip of tabs: it scrolls sideways (the wheel scrolls it), its edges fade where more tabs are hidden,
  // the open tab is brought into sight, and the count at its end opens the list of all tabs.
  let strip = $state<HTMLElement>()
  let edges = $state({ left: false, right: false })
  function measureStrip() {
    const el = strip
    if (!el) return
    const left = el.scrollLeft > 2
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    if (left !== edges.left || right !== edges.right) edges = { left, right }
  }
  function stripWheel(node: HTMLElement) {
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || node.scrollWidth <= node.clientWidth) return
      event.preventDefault()
      node.scrollLeft += event.deltaY * (event.deltaMode === 1 ? 32 : 1)
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    const sized = new ResizeObserver(() => (revealActive(), measureStrip()))
    sized.observe(node)
    return {
      destroy() {
        node.removeEventListener('wheel', onWheel)
        sized.disconnect()
      },
    }
  }
  // Scrolls only the strip (scrollIntoView would move the page too), keeping the open tab clear of the faded edges.
  function revealActive() {
    const tab = strip?.querySelector<HTMLElement>('.tab.active')
    if (!strip || !tab) return
    const room = 40
    const from = tab.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft
    const left = from - room
    const right = from + tab.offsetWidth + room - strip.clientWidth
    const to = strip.scrollLeft > left ? left : strip.scrollLeft < right ? right : strip.scrollLeft
    if (to !== strip.scrollLeft) strip.scrollTo({ left: Math.max(0, to), behavior: Math.abs(to - strip.scrollLeft) < strip.clientWidth ? 'smooth' : 'instant' })
  }
  $effect(() => {
    void activeId.current
    void tabs.current
    // After the strip is drawn: the open tab in sight, and the faded edges for what is left out.
    requestAnimationFrame(() => {
      revealActive()
      measureStrip()
      setTimeout(measureStrip, 350)
    })
  })

  let tabsOpen = $state(false)
  let tabsQuery = $state('')
  let tabsPick = $state(0)
  const listedTabs = $derived.by(() => {
    const wanted = tabsQuery.trim().toLowerCase()
    return tabs.current.filter((tab) => !wanted || `${tab.title ?? ''} ${tab.path}`.toLowerCase().includes(wanted))
  })
  $effect(() => {
    if (!tabsOpen) tabsQuery = ''
  })
  $effect(() => {
    void tabsQuery
    tabsPick = 0
  })
  function pickTab(id: number) {
    workspace.setActive(leafById(id))
    tabsOpen = false
  }
  function tabsKey(event: KeyboardEvent) {
    if (event.key === 'ArrowDown') tabsPick = Math.min(listedTabs.length - 1, tabsPick + 1)
    else if (event.key === 'ArrowUp') tabsPick = Math.max(0, tabsPick - 1)
    else if (event.key === 'Enter' && listedTabs[tabsPick]) pickTab(listedTabs[tabsPick].id)
    else return
    event.preventDefault()
  }
  /** A list that closes on Escape or a click anywhere outside it (its own button toggles it). */
  function popover(node: HTMLElement) {
    const down = (event: PointerEvent) => {
      const target = event.target as Element
      if (!node.contains(target) && !target.closest?.('.tabs-count')) tabsOpen = false
    }
    const key = (event: KeyboardEvent) => event.key === 'Escape' && (tabsOpen = false)
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('keydown', key)
    return {
      destroy() {
        document.removeEventListener('pointerdown', down, true)
        document.removeEventListener('keydown', key)
      },
    }
  }
  const focusOnMount = (node: HTMLElement) => void requestAnimationFrame(() => node.focus())

  /** The tab another tab is being dragged over, and on which side of it. */
  let dropTab = $state<{ id: number; after: boolean } | null>(null)
  const compactPins = watch(settings, ['change'], () => settings.get<boolean>('core', 'pinnedCompact') !== false)
  /** What a pinned tab shows when it is only a sign: the first emoji of its name, or its first letter. */
  const sign = (name: string) => /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/u.exec(name)?.[0] ?? [...name.trim()][0]?.toUpperCase() ?? '•'
  function tabMenu(event: MouseEvent, id: number) {
    const leaf = leafById(id)
    if (!leaf) return
    app.menus.show(event, 'tab', leaf, [
      { section: 'open', icon: leaf.pinned ? 'pin-off' : 'pin', title: leaf.pinned ? 'Открепить вкладку' : 'Закрепить вкладку', onClick: () => workspace.togglePin(leaf) },
      { section: 'action', icon: 'x', title: 'Закрыть', onClick: () => workspace.close(leaf, true) },
      { section: 'action', icon: 'copy-x', title: 'Закрыть остальные', onClick: () => workspace.leaves.filter((one) => one !== leaf).forEach((one) => workspace.close(one)) },
      { section: 'action', icon: 'arrow-right-to-line', title: 'Закрыть вкладки справа', onClick: () => closeRightOf(leaf) },
    ])
  }
  const activeId = watch(workspace, ['active-change'], () => workspace.active?.id ?? null)
  /** Closes the tabs after this one in the strip (not the pinned ones). */
  function closeRightOf(leaf: (typeof workspace.leaves)[number]) {
    const strip = workspace.leaves.filter((one) => !one.host)
    strip.slice(strip.indexOf(leaf) + 1).forEach((one) => workspace.close(one))
  }
  /** Whether the open tab is being read rather than edited; `null` for a tab that has no such choice. */
  const readable = watch(workspace, ['active-change'], () => (workspace.active?.view?.setReading ? !!workspace.active.view.reading : null))
  const hasRightPanels = watch(app.panels, ['change'], () => app.panels.has('right'))
  const theme = watch(settings, ['change'], () => settings.get<string>('core', 'theme'))
  const fontSize = watch(settings, ['change'], () => settings.get<number>('core', 'fontSize'))
  // Each sidebar floats or stays in place on its own: a setting of each, also switched with a right click.
  const floatOf = (side: 'left' | 'right') => !!settings.get<boolean>('core', side === 'left' ? 'floatingLeft' : 'floatingRight')
  const floatSetting = watch(settings, ['change'], () => ({ left: floatOf('left'), right: floatOf('right') }))
  const floats = $derived(floatSetting.current)
  const floating = $derived(floats.left || floats.right)
  function setFloating(side: 'left' | 'right', on: boolean) {
    settings.set('core', side === 'left' ? 'floatingLeft' : 'floatingRight', on)
    clearTimeout(peekTimers[side])
    pinned[side] = false
    // Made floating, it is left out on the screen until the pointer leaves it; fixed in place, it stays open.
    peek[side] = on
    over[side] = on
    if (!on) {
      if (side === 'left') leftOpen = true
      else rightOpen = true
    }
  }
  function fromCommonSetting() {
    const both = settings.get<boolean | undefined>('core', 'floatingSidebars')
    if (both === undefined) return
    settings.set('core', 'floatingSidebars', undefined)
    settings.set('core', 'floatingLeft', both)
    settings.set('core', 'floatingRight', both)
  }
  fromCommonSetting()
  const toggleSide = (side: 'left' | 'right') => (layout.mobile ? (drawer = drawer === side ? null : side) : floats[side] ? pin(side) : side === 'left' ? (leftOpen = !leftOpen) : (rightOpen = !rightOpen))
  function hideSide(side: 'left' | 'right') {
    if (floats[side]) {
      clearTimeout(peekTimers[side])
      peek[side] = pinned[side] = over[side] = false
    } else if (side === 'left') leftOpen = false
    else rightOpen = false
  }
  /** The menu of a sidebar and of its button: whether it floats over the note or stays in place beside it. */
  function sideMenu(event: MouseEvent, side: 'left' | 'right') {
    // Fields and notes in a sidebar keep their own menus (spelling, copy and paste).
    if ((event.target as Element | null)?.closest?.('input, textarea, [contenteditable], .cm-editor')) return
    const floats_ = floats[side]
    const name = side === 'left' ? 'левую' : 'правую'
    app.menus.show(event, 'sidebar', side, [
      { section: 'open', icon: floats_ ? `panel-${side}` : `panel-${side}-dashed`, title: floats_ ? 'Прикрепить панель' : 'Сделать панель плавающей', onClick: () => setFloating(side, !floats_) },
      { section: 'action', icon: `panel-${side}-close`, title: `Скрыть ${name} панель`, onClick: () => hideSide(side) },
    ])
  }
  const readableWidth = watch(settings, ['change'], () => settings.get<boolean>('core', 'readableWidth'))
  const inlineTitle = watch(settings, ['change'], () => settings.get<boolean>('core', 'inlineTitle'))
  const look = watch(settings, ['change'], () => ({
    header: settings.get<boolean>('core', 'viewHeader'),
    ribbon: settings.get<boolean>('core', 'ribbon'),
    zoom: settings.get<number>('core', 'zoom'),
    properties: settings.get<string>('core', 'properties'),
  }))
  /** Folders and name of the open file, for the path shown above it. */
  const crumbs = watch(workspace, ['active-change', 'layout-change'], () => {
    const path = workspace.active?.path
    if (!path || path.startsWith('view:')) return workspace.active?.title ? [{ text: workspace.active.title, folder: '' }] : []
    const parts = path.split('/')
    return [...parts.slice(0, -1).map((text, i) => ({ text, folder: parts.slice(0, i + 1).join('/') })), { text: title(parts[parts.length - 1]), folder: '' }]
  })
  // A folder in the path may look and act as plugins say (a folder with a note of its own opens it).
  const explorer = watch(app.explorer, ['change'], () => ({}))
  const crumbEntry = (folder: string) => (folder ? app.vault.get(folder) : undefined)

  const root = document.documentElement
  $effect(() => {
    if (theme.current === 'system') delete root.dataset.theme
    else root.dataset.theme = theme.current
    paintTitleBar()
  })
  /** In the desktop app the window's own buttons lie on the bar of tabs, in its colours. */
  const paintTitleBar = () => desktop?.setTitleBarColors({ color: cssColor('var(--bg-alt)'), symbolColor: cssColor('var(--text)') })
  $effect(() => {
    root.style.setProperty('--editor-font-size', `${fontSize.current}px`)
  })
  $effect(() => {
    root.classList.toggle('wide', !readableWidth.current)
  })
  $effect(() => {
    workspace.touch = layout.mobile
  })
  $effect(() => {
    root.classList.toggle('no-inline-title', !inlineTitle.current)
  })
  $effect(() => {
    // While a tab, a widget or a button is dragged, the places that move the window are places to drop on (see app.css).
    root.classList.toggle('dragging', !!(drag.note || drag.panel || drag.button))
  })
  $effect(() => {
    root.classList.toggle('no-properties', look.current.properties === 'hidden')
    root.style.zoom = look.current.zoom && look.current.zoom !== 100 ? String(look.current.zoom / 100) : ''
  })

  const title = (path: string) => (extname(path) === 'md' ? stripExt(basename(path)) : basename(path))
  /** A button's hint with the shortcut of its command, if it has one; drawn again when commands or their keys change. */
  const commandsNow = watch(app.commands, ['change'], () => ({}))
  const tip = (text: string, id: string) => {
    void commandsNow.current
    const command = app.commands.get(id)
    const hotkey = command && app.commands.hotkeyOf(command)
    return hotkey ? `${text} (${formatHotkey(hotkey)})` : text
  }
  const leafById = (id: number) => workspace.leaves.find((leaf) => leaf.id === id)!
  // The strips along the edges take room only when something was put on them.
  const ribbons = watch(app.toolbars, ['change'], () => ({
    left: app.toolbars.list('left-ribbon').length + app.toolbars.list('left-ribbon-end').length > 0,
    right: app.toolbars.list('right-ribbon').length + app.toolbars.list('right-ribbon-end').length > 0,
  }))
  const looks = watch(app.icons, ['change'], () => ({}))
  const tabLook = (path: string) => (looks.current && !path.startsWith('view:') ? app.icons.look('file', path) : undefined)
  /** An icon of the app's set inside a button of the phone's frame. */
  function iconOf(node: HTMLElement, name: string) {
    node.append(app.icons.draw(name))
  }
  function drawIcon(node: HTMLElement, [icon, path, plain]: [string | undefined, string, boolean?]) {
    // On a pinned tab the icon is the whole tab: a click on it must open the tab, not the choice of icons.
    if (icon) node.append(plain ? app.icons.draw(icon) : app.icons.clickable(app.icons.draw(icon), 'file', path))
  }

  // Ctrl+wheel resizes the note's text, like in a text editor, instead of zooming the whole page.
  let wheel = 0
  function onWheel(event: WheelEvent) {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    // A mouse wheel sends one big step per notch, a touchpad many small ones.
    wheel += event.deltaY
    if (Math.abs(wheel) < 40) return
    const size = settings.get<number>('core', 'fontSize') + (wheel < 0 ? 1 : -1)
    wheel = 0
    settings.set('core', 'fontSize', Math.min(32, Math.max(10, size)))
  }

  const stepFont = (by: number) => settings.set('core', 'fontSize', Math.min(32, Math.max(10, settings.get<number>('core', 'fontSize') + by)))
  /** Runs `action` for the open file, if a file is open. */
  function withFile(action: (path: string) => unknown) {
    const path = workspace.active?.path
    if (path && !path.startsWith('view:')) action(path)
    else app.notice('Откройте файл')
  }
  // What the frame's own commands act on; plugins say the same about theirs with `scope`.
  const NOTE_SCOPE = new Set(['core:rename-active', 'core:dock-active', 'core:copy-path', 'core:toggle-readable-width', 'core:delete-active'])
  const VAULT_SCOPE = new Set(['core:vaults', 'core:about'])
  const SIDEBAR_SCOPE = new Set<string>()
  /** Where a core command goes in the note's menu; commands of plugins go to their own section. */
  const NOTE_SECTIONS: Record<string, string> = { 'core:toggle-reading': 'open', 'core:toggle-editor-mode': 'open', 'core:find': 'copy', 'core:replace': 'copy', 'core:toggle-readable-width': 'open', 'core:dock-active': 'open', 'core:rename-active': 'action', 'core:copy-path': 'copy', 'core:delete-active': 'danger' }

  /**
   * The menu of the open note ("⋮"). Nothing is listed here by hand: it is made of
   * every command that says it acts on a note, of the commands that insert
   * something (as one list), and of what plugins add to the menu of a file.
   */
  function noteMenu(event: MouseEvent) {
    const path = workspace.active?.path
    const entry = path && !path.startsWith('view:') ? app.vault.get(path) : null
    if (!entry) return
    const commands = app.commands.list()
    const item = (command: Command): MenuItem => ({ icon: command.icon, title: command.name, command: command.id, onClick: () => command.callback() })
    const items: MenuItem[] = commands
      .filter((command) => command.scope === 'note')
      .map((command) => ({ ...item(command), section: NOTE_SECTIONS[command.id] ?? 'plugin', danger: NOTE_SECTIONS[command.id] === 'danger' }))
    const inserts = commands.filter((command) => command.scope === 'insert').sort((a, b) => a.name.localeCompare(b.name))
    if (inserts.length && extname(entry.path) === 'md') items.push({ section: 'new', icon: 'plus', title: 'Вставить', submenu: inserts.map((command) => ({ ...item(command), title: command.name.replace(/^Вставить\s+/, '').replace(/^./, (c) => c.toUpperCase()) })) })
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
    app.menus.show({ x: box.right - 4, y: box.bottom + 4 }, 'file', entry, items)
  }

  function stepTab(by: number) {
    const { leaves, active } = workspace
    if (leaves.length > 1 && active) workspace.setActive(leaves[(leaves.indexOf(active) + by + leaves.length) % leaves.length])
  }

  /** The folder new notes go to, as chosen in the settings. */

  /** Makes a note and opens it. `inNewTab` is for the tab strip's "+", which always opens a tab of its own. */
  async function newNote(inNewTab = false) {
    // The "+" of the tabs may open a home page instead of a new note, if a plugin provides one.
    if (inNewTab && workspace.newTabPage?.()) return
    try {
      // Where it goes is the main settings' word, or a plugin's (the note-place plugin chooses for every way of making notes).
      const path = await app.creation.place({ origin: 'new', name: 'Без названия', folder: app.creation.defaultFolder(), explicit: false })
      // The user backed out of the question of where.
      if (!path) return
      const folder = dirname(path)
      if (folder && !app.vault.get(folder)) await app.vault.createFolder(folder)
      const entry = await app.creation.create(path)
      // No template was chosen, or one was not filled in to the end: there is no note.
      if (!entry) return
      workspace.openFile(entry.path, inNewTab || settings.get<string>('core', 'newNoteTab') === 'new' ? { newTab: true } : {})
      // The name is selected, ready to be typed over.
      setTimeout(() => document.querySelector<HTMLInputElement>('.leaf:not([hidden]) > .leaf-view:not([hidden]) .inline-title')?.select(), 250)
    } catch (err) {
      app.notice(`Не удалось создать заметку: ${errorMessage(err)}`)
    }
  }

  /** The open tabs as a list to choose from (on a phone, a sheet of its own). */
  function openTabList() {
    app.suggest<(typeof workspace.leaves)[number]>({
      placeholder: 'Вкладка…',
      items: (query) => workspace.leaves.filter((leaf) => !leaf.host && (leaf.title ?? leaf.path).toLowerCase().includes(query.toLowerCase())),
      label: (leaf) => leaf.title ?? title(leaf.path),
      detail: (leaf) => (leaf.path.startsWith('view:') ? '' : dirname(leaf.path)),
      onChoose: (leaf) => workspace.setActive(leaf),
    })
  }

  function openPalette() {
    const commands = app.commands.list().sort((a, b) => a.name.localeCompare(b.name))
    app.suggest<Command>({
      placeholder: 'Команда…',
      items: (query) => {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean)
        return commands.filter((c) => words.every((word) => c.name.toLowerCase().includes(word)))
      },
      label: (command) => command.name,
      detail: (command) => {
        const hotkey = app.commands.hotkeyOf(command)
        return hotkey && formatHotkey(hotkey)
      },
      onChoose: (command) => command.callback(),
    })
  }

  /** Places an element owned by the core inside this component's markup. */
  function host(node: HTMLElement, child: HTMLElement) {
    node.append(child)
    // The frame changed (the phone's and the computer's): the other one may have taken the element already.
    return { destroy: () => child.parentNode === node && child.remove() }
  }

  // ---- the phone's frame (see layout.svelte.ts)
  /** The sidebar pulled out as a drawer over the note. */
  let drawer = $state<'left' | 'right' | null>(null)
  /** The sheet up from the bottom: the open tabs, or more actions. */
  let sheet = $state<'tabs' | 'more' | null>(null)
  /** A note is being typed in: the bar over the keyboard replaces the bar of buttons. */
  let typing = $state(false)
  /** Some field has the keyboard up: the bar of buttons steps aside. */
  let keyboardUp = $state(false)
  const DRAWER_WIDTH = () => Math.min(innerWidth * 0.86, 360)
  /** A drawer being pulled by a finger: how far out it is. */
  let pull = $state<{ side: 'left' | 'right'; px: number } | null>(null)
  let swipe: { x: number; y: number; side: 'left' | 'right' | null; closing: boolean; on: boolean } | null = null
  const ribbonButtons = watch(app.toolbars, ['change'], () => TOOLBAR_PLACES.filter((place) => place !== 'keyboard' && place !== 'explorer').flatMap((place) => app.toolbars.list(place)))

  function onFocusChange() {
    // Focus moves in two steps (out of one thing, into another): what has it is read once both are done.
    setTimeout(() => {
      const focused = document.activeElement
      const inNote = !!focused && workspace.containerEl.contains(focused)
      typing = inNote && !!focused.closest('.cm-content')
      keyboardUp = !!focused?.matches('input:not([type=checkbox]):not([type=radio]):not([type=button]), textarea, [contenteditable=""], [contenteditable="true"]')
    })
  }

  /** Whether something under the finger scrolls sideways itself (a wide table, a long line of code). */
  function scrollsSideways(target: Element | null): boolean {
    for (let el = target; el && el !== document.body; el = el.parentElement) {
      if (el.scrollWidth > el.clientWidth + 2 && /(auto|scroll)/.test(getComputedStyle(el).overflowX)) return true
    }
    return false
  }

  // A finger drawn sideways across the note pulls out a drawer: from the left the files, from the right the
  // right sidebar; drawn back across an open drawer, it sends it away.
  // Two fingers drawn apart or together over a note resize its text, as Ctrl with the wheel or a touchpad's pinch
  // does on a computer. The size follows the fingers at once and is kept when they lift.
  let pinch: { distance: number; from: number; size: number } | null = null
  const spread = (touches: TouchList) => Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY)
  function touchStart(event: TouchEvent) {
    swipe = null
    pinch = null
    const target = event.target as Element
    // Pictures, drawings and a table opened on the whole screen keep two fingers for themselves.
    if (layout.mobile && event.touches.length === 2 && target.closest?.('.content') && !target.closest('img, canvas, svg, iframe, video, .ft-full')) {
      const from = settings.get<number>('core', 'fontSize')
      pinch = { distance: Math.max(1, spread(event.touches)), from, size: from }
      return
    }
    if (!layout.mobile || event.touches.length !== 1 || sheet || menu || suggest || settingsOpen || vaultsOpen || helpOpen || aboutOpen) return
    const touch = event.touches[0]
    if (!drawer) {
      if (!target.closest?.('.content') || scrollsSideways(target)) return
      // Picking text: its handles are dragged sideways too.
      if (target.closest('.cm-content') && !(window.getSelection()?.isCollapsed ?? true)) return
    }
    swipe = { x: touch.clientX, y: touch.clientY, side: drawer, closing: !!drawer, on: false }
  }
  function touchMove(event: TouchEvent) {
    if (pinch && event.touches.length === 2) {
      event.preventDefault()
      pinch.size = Math.min(32, Math.max(10, Math.round((pinch.from * spread(event.touches)) / pinch.distance)))
      root.style.setProperty('--editor-font-size', `${pinch.size}px`)
      return
    }
    if (!swipe) return
    const touch = event.touches[0]
    let dx = touch.clientX - swipe.x
    const dy = touch.clientY - swipe.y
    if (!swipe.on) {
      if (Math.abs(dx) < 12) return
      if (Math.abs(dx) < Math.abs(dy) * 1.5) return void (swipe = null)
      const side = swipe.closing ? swipe.side! : dx > 0 ? 'left' : 'right'
      const towards = side === 'left' ? dx > 0 : dx < 0
      if (swipe.closing === towards || (side === 'right' && !hasRightPanels.current)) return void (swipe = null)
      swipe = { ...swipe, x: touch.clientX, side, on: true }
      dx = 0
    }
    event.preventDefault()
    const width = DRAWER_WIDTH()
    const out = swipe.side === 'left' ? dx : -dx
    pull = { side: swipe.side!, px: Math.min(width, Math.max(0, swipe.closing ? width + out : out)) }
  }
  function touchEnd() {
    if (pinch) {
      if (pinch.size !== pinch.from) settings.set('core', 'fontSize', pinch.size)
      pinch = null
    }
    if (swipe?.on && pull) {
      const out = pull.px > DRAWER_WIDTH() * (swipe.closing ? 0.6 : 0.35)
      drawer = out ? pull.side : null
      if (out) (document.activeElement as HTMLElement | null)?.blur?.()
    }
    swipe = null
    pull = null
  }
  /** Where a drawer is drawn: out, in, or where the finger holds it. */
  const drawerShift = (side: 'left' | 'right') => {
    if (pull?.side === side) return `${(side === 'left' ? -1 : 1) * (DRAWER_WIDTH() - pull.px)}px 0`
    return drawer === side ? '0 0' : `${side === 'left' ? -100 : 100}% 0`
  }
  const shade = $derived(pull ? pull.px / DRAWER_WIDTH() : drawer ? 1 : 0)

  /** Finding a note by its name: the quick switcher when it is on, a plain list of notes when not. */
  function findNote() {
    if (app.commands.get('quick-switcher:open')) return void app.commands.run('quick-switcher:open')
    const notes = app.vault.files().filter((file) => extname(file.path) === 'md')
    app.suggest<(typeof notes)[number]>({
      placeholder: 'Имя заметки…',
      items: (query) => {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean)
        return notes.filter((file) => words.every((word) => file.path.toLowerCase().includes(word))).slice(0, 200)
      },
      label: (file) => title(file.path),
      detail: (file) => dirname(file.path),
      onChoose: (file) => workspace.openFile(file.path),
    })
  }

  const runTile = (action: () => unknown) => () => {
    sheet = null
    void action()
  }
  /** What the sheet of more actions offers, in that order; a command missing (its plugin off) leaves no tile. */
  const tiles = $derived.by(() => {
    void sheet
    const list: { icon: string; title: string; run: () => unknown }[] = [
      { icon: 'search', title: 'Поиск по заметкам', run: () => (app.commands.get('search:open') ? app.commands.run('search:open') : findNote()) },
      { icon: 'terminal', title: 'Команды', run: openPalette },
      ...(hasRightPanels.current ? [{ icon: 'panel-right', title: 'Правая панель', run: () => (drawer = 'right') }] : []),
      { icon: 'settings', title: 'Настройки', run: () => (settingsOpen = true) },
      { icon: 'info', title: 'О программе', run: () => app.commands.run('core:about') },
      { icon: 'vault', title: 'Хранилища', run: () => (vaultsOpen = true) },
      { icon: 'sun-moon', title: 'Тема', run: () => app.commands.run('core:toggle-theme') },
      { icon: 'monitor', title: 'Вид компьютера', run: toggleLayout },
    ]
    return list
  })


  onMount(() => {
    const offs = [
      app.ui.on('suggest', (options) => (suggest = options)),
      app.panels.on('reveal', (id) => {
        const side = app.panels.sideOf(id) === 'left' ? 'left' : 'right'
        // Shown on request, it stays until the pointer has been on it and left, or Esc is pressed; it is not pinned.
        if (floats[side]) {
          peek[side] = true
          over[side] = true
        }
        else if (side === 'left') leftOpen = true
        else rightOpen = true
      }),
      app.panels.add({
        id: 'files',
        title: 'Файлы',
        side: 'left',
        icon: 'M2 4.5h4l1.5 1.5H14v6.5H2z',
        mount: (target) => {
          const tree = mount(FileTree, { target })
          return () => void unmount(tree)
        },
      }),
      app.commands.add({
        id: 'core:command-palette',
        name: 'Палитра команд',
        hotkey: 'Mod+P',
        callback: openPalette,
      }),
      app.commands.add({
        id: 'core:settings',
        name: 'Открыть настройки',
        hotkey: 'Mod+Comma',
        callback: () => (settingsOpen = true),
      }),
      app.commands.add({
        id: 'core:toggle-sidebar',
        name: 'Показать или скрыть левую панель',
        hotkey: 'Mod+Backslash',
        callback: () => toggleSide('left'),
      }),
      app.commands.add({
        id: 'core:toggle-right-sidebar',
        name: 'Показать или скрыть правую панель',
        hotkey: 'Mod+Shift+Backslash',
        callback: () => toggleSide('right'),
      }),
      // A widget's tab in a sidebar has the sidebar's choice too.
      app.menus.register('panel', (id: string, add) => {
        const side = app.panels.sideOf(id) === 'left' ? 'left' : 'right'
        add({ section: 'system', icon: floats[side] ? `panel-${side}` : `panel-${side}-dashed`, title: floats[side] ? 'Прикрепить панель' : 'Сделать панель плавающей', onClick: () => setFloating(side, !floats[side]) })
      }),
      // The one setting for both sidebars of earlier versions becomes the setting of each.
      settings.on('change', (scope, key) => scope === 'core' && key === 'floatingSidebars' && fromCommonSetting()),
      app.commands.add({ id: 'core:float-left-sidebar', name: 'Левая панель: плавающая или прикреплённая', icon: 'panel-left-dashed', callback: () => setFloating('left', !floats.left) }),
      app.commands.add({ id: 'core:float-right-sidebar', name: 'Правая панель: плавающая или прикреплённая', icon: 'panel-right-dashed', callback: () => setFloating('right', !floats.right) }),
      app.commands.add({ id: 'core:new-note', name: 'Новая заметка', hotkey: 'Alt+N', callback: () => void newNote() }),
      app.commands.add({ id: 'core:show-tabs', name: 'Открытые вкладки списком', icon: 'layers', callback: () => (layout.mobile ? (sheet = 'tabs') : tabs.current.length > 1 ? (tabsOpen = true) : openTabList()) }),
      app.commands.add({ id: 'core:toggle-mobile-layout', name: 'Вид телефона или компьютера на этом устройстве', icon: 'monitor-smartphone', callback: toggleLayout }),
      // Opening a note from a drawer puts the note on screen: the drawer goes.
      workspace.on('active-change', () => layout.mobile && drawer && (drawer = null)),
      app.commands.add({
        id: 'core:close-tab',
        name: 'Закрыть вкладку',
        hotkey: 'Alt+W',
        callback: () => workspace.active && workspace.close(workspace.active),
      }),
      app.commands.add({
        id: 'core:save',
        name: 'Сохранить сейчас',
        hotkey: 'Mod+S',
        callback: () => void workspace.flushAll(),
      }),
      // Every action of the frame is a command, so it can be bound to a shortcut or a button.
      ...(
        [
          ['core:go-back', 'Назад', 'arrow-left', () => history.back()],
          ['core:go-forward', 'Вперёд', 'arrow-right', () => history.forward()],
          ['core:help', 'Справка и сочетания клавиш', 'circle-help', () => (helpOpen = true)],
          ['core:about', 'О программе FlintNotes', 'info', () => (aboutOpen = true)],
          ['core:vaults', 'Управление хранилищами', 'vault', () => (vaultsOpen = true)],
          ['core:toggle-pin-tab', 'Закрепить или открепить вкладку', 'pin', () => workspace.active && workspace.togglePin(workspace.active)],
          ['core:next-tab', 'Следующая вкладка', 'chevron-right', () => stepTab(1)],
          ['core:previous-tab', 'Предыдущая вкладка', 'chevron-left', () => stepTab(-1)],
          ['core:close-other-tabs', 'Закрыть остальные вкладки', 'copy-x', () => workspace.leaves.filter((leaf) => leaf !== workspace.active).forEach((leaf) => workspace.close(leaf))],
          ['core:close-tabs-right', 'Закрыть вкладки справа от открытой', 'arrow-right-to-line', () => workspace.active && closeRightOf(workspace.active)],
          ['core:close-all-tabs', 'Закрыть все вкладки', 'square-x', () => [...workspace.leaves].forEach((leaf) => workspace.close(leaf))],
          ['core:copy-path', 'Копировать путь открытого файла', 'clipboard', () => withFile((path) => void navigator.clipboard.writeText(path).then(() => app.notice('Скопировано')))],
          ['core:rename-active', 'Переименовать открытую заметку', 'pencil', () => document.querySelector<HTMLInputElement>('.leaf:not([hidden]) > .leaf-view:not([hidden]) .inline-title')?.select()],
          ['core:delete-active', 'Удалить открытый файл', 'trash', () => withFile((path) => (!settings.get<boolean>('core', 'confirmDelete') || confirm(`Переместить «${basename(path)}» в корзину?`)) && void app.vault.trash(path).catch((err) => app.notice(errorMessage(err))))],
          ['core:dock-active', 'Перенести открытую заметку в боковую панель', 'panel-right', () => withFile((path) => app.docked.dock(path, 'right'))],
          ['core:toggle-theme', 'Переключить светлую и тёмную тему', 'sun-moon', () => settings.set('core', 'theme', (root.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark' ? 'light' : 'dark')],
          ['core:font-bigger', 'Увеличить шрифт заметки', 'a-arrow-up', () => stepFont(1)],
          ['core:font-smaller', 'Уменьшить шрифт заметки', 'a-arrow-down', () => stepFont(-1)],
          ['core:toggle-readable-width', 'Переключить удобную ширину строки', 'chevrons-left-right', () => settings.set('core', 'readableWidth', !settings.get<boolean>('core', 'readableWidth'))],
        ] as [string, string, string, () => unknown][]
      ).map(([id, name, icon, callback]) => app.commands.add({ id, name, icon, scope: NOTE_SCOPE.has(id) ? 'note' : VAULT_SCOPE.has(id) ? 'vault' : SIDEBAR_SCOPE.has(id) ? 'sidebar' : undefined, callback: () => void callback() })),
    ]
    // In full screen the browser lets a page have its own Ctrl+W, Ctrl+T and Ctrl+Tab (the
    // Keyboard Lock API of Chrome and Edge); outside it those keys never reach the page.
    const keyboard = (navigator as Navigator & { keyboard?: { lock?: (keys: string[]) => Promise<void>; unlock?: () => void } }).keyboard
    const onFullscreen = () => {
      if (document.fullscreenElement) void keyboard?.lock?.(['KeyW', 'KeyT', 'KeyN', 'Tab', 'Escape']).catch(() => {})
      else keyboard?.unlock?.()
    }
    document.addEventListener('fullscreenchange', onFullscreen)
    offs.push(
      () => document.removeEventListener('fullscreenchange', onFullscreen),
      app.commands.add({
        id: 'core:fullscreen',
        name: 'Во весь экран (в нём Ctrl+W закрывает вкладку заметки)',
        icon: 'maximize',
        hotkey: 'Alt+Enter',
        callback: () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch((err) => app.notice(errorMessage(err))),
      }),
    )
    const LOCKED: Record<string, string> = { 'Mod+W': 'core:close-tab', 'Mod+T': 'core:new-note', 'Mod+Tab': 'core:next-tab', 'Mod+Shift+Tab': 'core:previous-tab' }
    // Capture phase: app shortcuts take priority over the focused editor's keymap.
    const onKey = (event: KeyboardEvent) => {
      // Esc always sends the floating sidebars away, pinned or not, whatever was keeping them.
      if (event.key === 'Escape' && ((floats.left && peek.left) || (floats.right && peek.right)) && !menu && !document.querySelector('dialog[open]')) {
        for (const side of ['left', 'right'] as const) {
          if (!floats[side]) continue
          clearTimeout(peekTimers[side])
          peek[side] = pinned[side] = over[side] = false
        }
        ;(document.activeElement as HTMLElement | null)?.blur?.()
        workspace.active?.view?.focus?.()
        event.preventDefault()
        return
      }
      // The desktop app has no browser around it to keep these keys: they are always the app's.
      if ((document.fullscreenElement || desktop) && (event.ctrlKey || event.metaKey) && !event.altKey) {
        const id = LOCKED[`Mod+${event.shiftKey ? 'Shift+' : ''}${event.code === 'Tab' ? 'Tab' : event.code.replace(/^Key/, '')}`]
        if (id) {
          event.preventDefault()
          event.stopPropagation()
          return void app.commands.run(id)
        }
      }
      void app.commands.handleKey(event)
    }
    // A slip of the hand (Ctrl+W, which the browser keeps for itself) must not close the app
    // with its tabs: the browser asks first. It only does so after the page has been used.
    let updating = false
    const onLeave = (event: BeforeUnloadEvent) => {
      if (updating || !settings.get<boolean>('core', 'confirmLeave') || !workspace.leaves.length) return
      event.preventDefault()
      event.returnValue = ''
    }
    // The desktop app has no such slip: Ctrl+W is the app's own, and it saves before it closes.
    if (!desktop) window.addEventListener('beforeunload', onLeave)
    offs.push(() => window.removeEventListener('beforeunload', onLeave))
    // A button drawn as a sign alone (×, ‹, an icon) that has a name for screen readers but no hint shows that name as its hint.
    const hint = (event: PointerEvent) => {
      const button = (event.target as Element | null)?.closest?.('button, [role="button"]')
      const name = button?.getAttribute('aria-label')
      if (button && name && !button.hasAttribute('title') && !button.textContent?.match(/[A-Za-zА-Яа-яЁё]{2}/)) button.setAttribute('title', name)
    }
    document.addEventListener('pointerover', hint, true)
    offs.push(() => document.removeEventListener('pointerover', hint, true))
    // Buttons may be put into the status bar too: its first item.
    const statusButtons = mount(Toolbar, { target: app.statusBar.buttons, props: { place: 'status-bar' } })
    offs.push(() => void unmount(statusButtons))
    // The server was replaced by a newer build (the launcher does it after `npm run release`): this page
    // is from the old one and may ask for files that are gone. It saves what it has and loads the new one.
    offs.push(
      connection.on('build', (build) => {
        if (build === __FLINT_BUILD__ || build === 'dev' || __FLINT_BUILD__ === 'dev' || updating) return
        // Once per build: should the page still come out older (its files were not replaced), it stays as it is.
        try {
          if (sessionStorage.getItem('flint-reloaded-for') === build) return
          sessionStorage.setItem('flint-reloaded-for', build)
        } catch {
          return
        }
        updating = true
        void Promise.all([workspace.flushAll(), app.state.flush()]).finally(() => location.reload())
      }),
    )
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return
      void workspace.flushAll(true)
      void app.state.flush(true)
    }
    if (desktop) {
      // A theme set to «system» changes with the system's light and dark.
      const scheme = matchMedia('(prefers-color-scheme: dark)')
      scheme.addEventListener('change', paintTitleBar)
      offs.push(() => scheme.removeEventListener('change', paintTitleBar))
      // The app saves through the page before it quits or loads a new build; the tray menu runs commands.
      // The answer says whether everything was saved: with the server away it was not, and the app asks before it quits.
      desktop.onFlush(async () => {
        await Promise.all([workspace.flushAll(), app.state.flush()])
        return !workspace.hasUnsaved()
      })
      desktop.onCommand((id) => void app.commands.run(id))
    }
    offs.push(app.menus.on('show', (shown) => (menu = shown)))
    const closeMenu = () => (menu = null)
    window.addEventListener('click', closeMenu)
    window.addEventListener('blur', closeMenu)
    offs.push(() => (window.removeEventListener('click', closeMenu), window.removeEventListener('blur', closeMenu)))
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousemove', trackPointer)
    offs.push(() => window.removeEventListener('mousemove', trackPointer))
    window.addEventListener('wheel', onWheel, { passive: false })
    document.addEventListener('visibilitychange', onHide)
    document.addEventListener('focusin', onFocusChange)
    document.addEventListener('focusout', onFocusChange)
    window.addEventListener('touchstart', touchStart, { passive: true })
    window.addEventListener('touchmove', touchMove, { passive: false })
    window.addEventListener('touchend', touchEnd)
    window.addEventListener('touchcancel', touchEnd)
    offs.push(() => {
      document.removeEventListener('focusin', onFocusChange)
      document.removeEventListener('focusout', onFocusChange)
      window.removeEventListener('touchstart', touchStart)
      window.removeEventListener('touchmove', touchMove)
      window.removeEventListener('touchend', touchEnd)
      window.removeEventListener('touchcancel', touchEnd)
    })
    return () => {
      offs.forEach((off) => off())
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('wheel', onWheel)
      document.removeEventListener('visibilitychange', onHide)
    }
  })
</script>

{#if layout.mobile}
  <!-- The phone's frame: a bar on top, the note, a bar of buttons below (the bar over the keyboard while typing),
       the sidebars as drawers pulled out from the sides. -->
  <div class="app phone">
    <header class="phone-top">
      <button class="phone-button" aria-label="Файлы" title="Файлы" onclick={() => (drawer = 'left')} use:iconOf={'menu'}></button>
      <div class="phone-title">
        {#if crumbs.current.length}
          <span class="phone-name">{crumbs.current[crumbs.current.length - 1].text}</span>
          {#if crumbs.current.length > 1}<span class="phone-folder">{crumbs.current.slice(0, -1).map((part) => part.text).join(' / ')}</span>{/if}
        {:else}
          <span class="phone-name">{app.vault.name}</span>
        {/if}
      </div>
      {#if readable.current !== null}
        <button
          class="phone-button reading-toggle"
          class:on={readable.current}
          aria-label={readable.current ? 'Чтение — нажмите, чтобы править' : 'Правка — нажмите, чтобы только читать'}
          aria-pressed={readable.current}
          onclick={() => app.commands.run('core:toggle-reading')}
        >
          {#key readable.current}<span class="phone-icon" use:iconOf={readable.current ? 'book-open' : 'square-pen'}></span>{/key}
        </button>
      {/if}
      {#if crumbs.current.length}
        <button class="phone-button" aria-label="Действия с заметкой" title="Действия с заметкой" onclick={(event) => (event.stopPropagation(), noteMenu(event))} use:iconOf={'ellipsis-vertical'}></button>
      {/if}
    </header>

    <div class="content" use:host={workspace.containerEl}>
      {#if !tabs.current.length}
        <div class="empty phone-empty">
          <img src="/favicon.svg" width="56" height="56" alt="" />
          <button class="phone-wide accent" onclick={() => newNote()}><span use:iconOf={'plus'}></span>Новая заметка</button>
          <button class="phone-wide" onclick={findNote}><span use:iconOf={'search'}></span>Найти заметку</button>
          <button class="phone-wide" onclick={() => (drawer = 'left')}><span use:iconOf={'folder-open'}></span>Все файлы</button>
        </div>
      {/if}
    </div>

    {#if typing}
      <KeyboardBar />
    {:else if !keyboardUp}
      <nav class="phone-nav" aria-label="Главное">
        <button aria-label="Назад" onclick={() => history.back()}><span use:iconOf={'arrow-left'}></span></button>
        <button aria-label="Найти заметку" onclick={findNote}><span use:iconOf={'search'}></span></button>
        <button class="phone-new" aria-label="Новая заметка" onclick={() => newNote()}><span use:iconOf={'plus'}></span></button>
        <button aria-label="Вкладки" onclick={() => (sheet = 'tabs')}>
          <span class="phone-count">{tabs.current.length}</span>
        </button>
        <button aria-label="Ещё" onclick={() => (sheet = 'more')}><span use:iconOf={'layout-grid'}></span></button>
      </nav>
    {/if}

    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (a swipe or the back button closes it too) -->
    <div class="drawer-shade" style:opacity={shade} style:pointer-events={drawer ? 'auto' : 'none'} onclick={() => (drawer = null)}></div>
    <div class="drawer left" class:held={pull?.side === 'left'} style:translate={drawerShift('left')} inert={drawer !== 'left' && pull?.side !== 'left'}>
      <Sidebar side="left" drawer>
        {#snippet footer()}
          <MainMenu onvaults={() => (vaultsOpen = true)} onhelp={() => (helpOpen = true)} onsettings={() => (settingsOpen = true)} />
        {/snippet}
      </Sidebar>
    </div>
    {#if hasRightPanels.current}
      <div class="drawer right" class:held={pull?.side === 'right'} style:translate={drawerShift('right')} inert={drawer !== 'right' && pull?.side !== 'right'}>
        <Sidebar side="right" drawer />
      </div>
    {/if}
  </div>

  {#if sheet === 'tabs'}
    <Sheet label="Вкладки" onclose={() => (sheet = null)}>
      {#snippet header()}
        <div class="sheet-head">
          <span class="sheet-title">Вкладки <span class="sheet-muted">{tabs.current.length}</span></span>
          {#if tabs.current.length > 1}<button class="sheet-link" onclick={runTile(() => app.commands.run('core:close-all-tabs'))}>Закрыть все</button>{/if}
          <button class="sheet-link" onclick={runTile(() => newNote(true))}>Новая</button>
        </div>
      {/snippet}
      <div class="tab-list">
        {#each tabs.current as tab (tab.id)}
          <div class="tab-row" class:active={tab.id === activeId.current}>
            <button class="tab-open" onclick={runTile(() => workspace.setActive(leafById(tab.id)))}>
              <span class="tab-row-name">{#if tab.pinned}📌 {/if}{tab.title ?? title(tab.path)}</span>
              {#if !tab.path.startsWith('view:') && dirname(tab.path)}<span class="tab-row-folder">{dirname(tab.path)}</span>{/if}
            </button>
            <button class="tab-row-close" aria-label="Закрыть вкладку" onclick={() => workspace.close(leafById(tab.id))} use:iconOf={'x'}></button>
          </div>
        {:else}
          <p class="sheet-empty">Открытых вкладок нет</p>
        {/each}
      </div>
    </Sheet>
  {:else if sheet === 'more'}
    <Sheet label="Ещё" onclose={() => (sheet = null)}>
      <div class="tiles">
        {#each tiles as tile (tile.title)}
          <button class="tile" onclick={runTile(tile.run)}><span class="tile-icon" use:iconOf={tile.icon}></span>{tile.title}</button>
        {/each}
      </div>
      {#if ribbonButtons.current.length}
        <div class="tiles-title">Кнопки</div>
        <div class="tiles">
          {#each ribbonButtons.current as button (button.id)}
            <button class="tile" onclick={(event) => ((sheet = null), button.onClick(event))}><span class="tile-icon" style:color={button.color ? app.icons.css(button.color) : null} use:iconOf={button.icon}></span>{button.title}</button>
          {/each}
        </div>
      {/if}
    </Sheet>
  {/if}
{:else}
  {#snippet tabItem(tab: TabInfo)}
        <div
          class="tab"
          class:active={tab.id === activeId.current}
          class:pinned={tab.pinned}
          class:compact={tab.pinned && compactPins.current}
          class:drop-before={dropTab?.id === tab.id && !dropTab.after}
          class:drop-after={dropTab?.id === tab.id && dropTab.after}
          oncontextmenu={(event) => tabMenu(event, tab.id)}
          ondragover={(event) => {
            // A tab dragged over another shows where it would land: before it or after it.
            if (!drag.note) return
            event.preventDefault()
            const box = event.currentTarget.getBoundingClientRect()
            dropTab = { id: tab.id, after: event.clientX > box.left + box.width / 2 }
          }}
          ondragleave={() => (dropTab = null)}
          ondrop={(event) => {
            event.preventDefault()
            const moved = workspace.leaves.find((leaf) => leaf.path === drag.note)
            const target = leafById(tab.id)
            if (moved && target && dropTab) workspace.moveLeaf(moved, dropTab.after ? (workspace.leaves[workspace.leaves.indexOf(target) + 1] ?? null) : target)
            dropTab = null
            drag.note = null
          }}
          role="presentation"
        >
            <button
              class="tab-title"
              role="tab"
              aria-selected={tab.id === activeId.current}
              title={tab.path.startsWith('view:') ? (tab.title ?? '') : tab.path}
              onclick={() => workspace.setActive(leafById(tab.id))}
              onauxclick={(event) => event.button === 1 && workspace.close(leafById(tab.id))}
              draggable="true"
              ondragstart={(event) => {
                event.dataTransfer?.setData('text/plain', tab.path)
                // The sidebars change to show where the note can go; Chrome cancels a drag
                // whose surroundings change while it is starting. So: a moment later.
                setTimeout(() => (drag.note = tab.path))
              }}
              ondragend={() => (drag.note = null)}
            >
              {#key `${tabLook(tab.path)?.icon}|${tab.pinned}`}
                {#if tabLook(tab.path)?.icon}<span class="tab-icon" style:color={app.icons.css(tabLook(tab.path)?.color)} use:drawIcon={[tabLook(tab.path)?.icon, tab.path, tab.pinned]}></span>{/if}
              {/key}
              {#if tab.pinned && compactPins.current}
                <!-- A pinned tab is only a sign: the note's icon, or the emoji or first letter of its name. -->
                {#if !tabLook(tab.path)?.icon}<span class="tab-sign">{sign(tab.title ?? title(tab.path))}</span>{/if}
              {:else}
                <span class="tab-name">{tab.title ?? title(tab.path)}</span>
              {/if}
            </button>
            {#if !tab.pinned}
              <button class="tab-close" aria-label="Закрыть вкладку" title="Закрыть (средняя кнопка мыши — тоже)" onclick={() => workspace.close(leafById(tab.id))}>
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" /></svg>
              </button>
            {/if}
          </div>
  {/snippet}

<div class="app">
  <!-- The strips show while they have buttons, and while something is dragged that could become one. -->
  {#if (ribbons.current.left || drag.note || drag.panel || drag.button) && look.current.ribbon}<Ribbon side="left" floating={!ribbons.current.left} />{/if}
  {#if floats.left}
    <!-- A thin strip along the edge of the window: the pointer on it brings the sidebar out over the note. -->
    <div class="edge left" role="presentation"></div>
  {/if}
  {#if floats.left ? peek.left : leftOpen}
    <Sidebar side="left" floating={floats.left} onmenu={(event) => sideMenu(event, 'left')}>
      {#snippet footer()}
        <MainMenu onvaults={() => (vaultsOpen = true)} onhelp={() => (helpOpen = true)} onsettings={() => (settingsOpen = true)} />
      {/snippet}
    </Sidebar>
  {/if}

  <main>
    <div class="tabbar">
      <button class="bar-button" title={`${tip('Показать или скрыть левую панель', 'core:toggle-sidebar')}. Правый щелчок — плавающая или закреплённая`} aria-label="Левая панель" aria-pressed={floats.left ? peek.left : leftOpen} onclick={() => toggleSide('left')} oncontextmenu={(event) => sideMenu(event, 'left')}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M6 2.5v11" /></svg>
      </button>
      <!-- Pinned tabs stand apart, as small signs; the others keep a readable width and scroll sideways. -->
      {#if pinnedTabs.length}
        <div class="tabs-pinned" role="tablist" aria-label="Закреплённые вкладки">
          {#each pinnedTabs as tab (tab.id)}{@render tabItem(tab)}{/each}
        </div>
      {/if}
      <div class="tabs" class:fade-left={edges.left} class:fade-right={edges.right} role="tablist" aria-label="Вкладки" bind:this={strip} onscroll={measureStrip} use:stripWheel>
        {#each plainTabs as tab (tab.id)}{@render tabItem(tab)}{/each}
      </div>
      <button class="bar-button new-tab" title="Новая заметка в новой вкладке" aria-label="Новая вкладка" onclick={() => newNote(true)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" /></svg>
      </button>
      {#if tabs.current.length > 1}
        <div class="tabs-more">
          <button class="bar-button tabs-count" class:open={tabsOpen} title={tip('Все вкладки списком', 'core:show-tabs')} aria-label="Все вкладки" aria-expanded={tabsOpen} onclick={() => (tabsOpen = !tabsOpen)}>
            <span>{tabs.current.length}</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 6.5L8 10l3.5-3.5" /></svg>
          </button>
          {#if tabsOpen}
            <div class="tabs-pop" role="dialog" aria-label="Все вкладки" use:popover>
              <input class="tabs-pop-search" placeholder="Найти вкладку…" bind:value={tabsQuery} use:focusOnMount onkeydown={tabsKey} />
              <div class="tabs-pop-list">
                {#each listedTabs as tab, i (tab.id)}
                  <div class="tabs-pop-row" class:active={tab.id === activeId.current} class:picked={i === tabsPick}>
                    <button class="tabs-pop-open" onclick={() => pickTab(tab.id)}>
                      <span class="tabs-pop-icon" style:color={app.icons.css(tabLook(tab.path)?.color)}>{#if tabLook(tab.path)?.icon}<span use:iconOf={tabLook(tab.path)?.icon ?? 'file-text'}></span>{:else}<span use:iconOf={tab.path.startsWith('view:') ? 'layout-panel-top' : 'file-text'}></span>{/if}</span>
                      <span class="tabs-pop-name">{tab.title ?? title(tab.path)}</span>
                      {#if !tab.path.startsWith('view:') && dirname(tab.path)}<span class="tabs-pop-folder">{dirname(tab.path)}</span>{/if}
                    </button>
                    <button class="tabs-pop-pin" class:on={tab.pinned} title={tab.pinned ? 'Открепить' : 'Закрепить'} aria-label={tab.pinned ? 'Открепить' : 'Закрепить'} onclick={() => { const leaf = leafById(tab.id); if (leaf) workspace.togglePin(leaf) }}><span use:iconOf={'pin'}></span></button>
                    <button class="tabs-pop-close" title={tab.pinned ? 'Закрыть закреплённую' : 'Закрыть'} aria-label="Закрыть" onclick={() => { const leaf = leafById(tab.id); if (leaf) workspace.close(leaf, true) }}><span use:iconOf={'x'}></span></button>
                  </div>
                {:else}
                  <p class="tabs-pop-empty">Нет таких вкладок</p>
                {/each}
              </div>
              <div class="tabs-pop-foot">
                <button onclick={() => app.commands.run('core:close-other-tabs')}>Закрыть остальные</button>
                <button onclick={() => (app.commands.run('core:close-all-tabs'), (tabsOpen = false))}>Закрыть все, кроме закреплённых</button>
              </div>
            </div>
          {/if}
        </div>
      {/if}
      <div class="tabbar-gap"></div>
        <div class="tabbar-tools"><Toolbar place="tab-bar" /></div>
      <button class="bar-button" title={`${tip('Показать или скрыть правую панель', 'core:toggle-right-sidebar')}. Правый щелчок — плавающая или закреплённая`} aria-label="Правая панель" aria-pressed={floats.right ? peek.right : rightOpen} onclick={() => toggleSide('right')} oncontextmenu={(event) => sideMenu(event, 'right')}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M10 2.5v11" /></svg>
      </button>
    </div>
    {#if crumbs.current.length && look.current.header}
      <div class="view-header">
        <button class="bar-button" title={tip('Назад, к прежнему месту', 'core:go-back')} aria-label="Назад" onclick={() => history.back()}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 8H3M7 4L3 8l4 4" /></svg>
        </button>
        <button class="bar-button" title={tip('Вперёд', 'core:go-forward')} aria-label="Вперёд" onclick={() => history.forward()}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" /></svg>
        </button>
        <div class="crumbs">
          {#each crumbs.current as part, i (i)}
            {#if i}<span class="sep">/</span>{/if}
            {@const entry = explorer.current && crumbEntry(part.folder)}
            <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (the same folders are reachable from the list of files) -->
            <span class="crumb {entry ? app.explorer.classes(entry) : ''}" class:last={i === crumbs.current.length - 1} onclick={(event) => entry && app.explorer.folderClick(entry, event)}>{part.text}</span>
          {/each}
        </div>
        <Toolbar place="page-header" />
        {#if readable.current !== null}
          <button
            class="bar-button reading-toggle"
            class:on={readable.current}
            title={readable.current ? 'Сейчас чтение — щёлкните, чтобы редактировать (Ctrl+Shift+E)' : 'Сейчас редактирование — щёлкните, чтобы только читать (Ctrl+Shift+E)'}
            aria-label="Чтение или редактирование"
            aria-pressed={readable.current}
            onclick={() => app.commands.run('core:toggle-reading')}
          >
            {#if readable.current}
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 4.2C6.500 3 4.500 2.700 2 3v9c2.500-.300 4.500 0 6 1.200 1.500-1.200 3.500-1.500 6-1.200V3c-2.500-.300-4.500 0-6 1.200zM8 4.200v9" /></svg>
            {:else}
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11 2.500l2.500 2.500L6 12.500l-3 .500.500-3zM9.500 4l2.500 2.500" /></svg>
            {/if}
          </button>
        {/if}
        <button class="bar-button note-menu" title="Меню заметки: вставить, переименовать, история, удалить и другое" aria-label="Действия с заметкой" onclick={(event) => (event.stopPropagation(), noteMenu(event))}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.2v.01M8 8v.01M8 12.800v.01" stroke-width="2.200" /></svg>
        </button>
      </div>
    {/if}

    <div class="content" use:host={workspace.containerEl}>
      {#if !tabs.current.length}
        <div class="empty">
          <p>Откройте заметку в боковой панели</p>
          <button onclick={() => newNote()}>Новая заметка <kbd>Alt+N</kbd></button>
          <button onclick={openPalette}>Палитра команд <kbd>Ctrl+P</kbd></button>
        </div>
      {/if}
    </div>

    <div use:host={app.statusBar.el}></div>
  </main>

  <!-- An empty right sidebar appears while a widget is dragged, so it can be dropped there. -->
  {#if (floats.right ? peek.right : rightOpen) && (hasRightPanels.current || drag.panel || drag.note)}
    <Sidebar side="right" floating={floats.right} onmenu={(event) => sideMenu(event, 'right')} />
  {/if}
  {#if floats.right}
    <div class="edge right" role="presentation"></div>
  {/if}
  {#if (ribbons.current.right || drag.note || drag.panel || drag.button) && look.current.ribbon}<Ribbon side="right" floating={!ribbons.current.right} />{/if}
</div>
{/if}

{#if settingsOpen}
  <SettingsModal onclose={() => (settingsOpen = false)} />
{/if}
{#if vaultsOpen}
  <VaultsModal onclose={() => (vaultsOpen = false)} />
{/if}
{#if helpOpen}
  <HelpModal onclose={() => (helpOpen = false)} />
{/if}
{#if aboutOpen}
  <AboutModal onclose={() => (aboutOpen = false)} />
{/if}
{#if menu}
  {#key menu}
    <ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
  {/key}
{/if}
{#if suggest}
  {#key suggest}
    <SuggestModal options={suggest} onclose={() => (suggest = null)} />
  {/key}
{/if}

<style>
  .app {
    position: relative;
    display: flex;
    height: 100%;
  }

  /* Where the pointer calls a floating sidebar out. */
  .edge {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 30;
    width: 14px;
  }

  .edge.left {
    left: 0;
  }

  .edge.right {
    right: 0;
  }

  main {
    position: relative;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }

  /* The strip of tabs, as in Obsidian: a darker band with no lines in it. The
     open tab is a piece of the page rising into the band, joined to the page
     by small inward curves; the other tabs are plain text set apart by hairlines. */
  .tabbar {
    position: relative;
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 40px;
    padding: 0 6px;
    background: var(--bg-alt);
  }

  /* Pinned tabs: small signs at the left, apart from the rest by a line. */
  .tabs-pinned {
    position: relative;
    display: flex;
    align-items: center;
    gap: 2px;
    align-self: stretch;
    flex: none;
    padding: 6px 8px 0 4px;
  }

  .tabs-pinned::after {
    content: '';
    position: absolute;
    right: 0;
    top: 13px;
    bottom: 7px;
    width: 1px;
    background: var(--border);
  }

  .tabs-pinned .tab.compact {
    align-self: center;
    height: 28px;
    margin-top: 0;
    border-radius: var(--radius-m);
  }

  .tabs-pinned .tab.compact::before,
  .tabs-pinned .tab.compact::after {
    display: none;
  }

  .tabs-pinned .tab.compact.active {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent);
    box-shadow: inset 0 -2px 0 var(--accent);
  }

  .tabs-pinned .tab.compact:not(.active):hover {
    background: var(--bg-hover);
  }

  /* The other tabs: a readable width each, scrolled sideways when they do not fit, the hidden ends faded. */
  .tabs {
    display: flex;
    align-items: flex-end;
    flex: 0 1 auto;
    align-self: stretch;
    min-width: 0;
    padding: 6px 10px 0;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    overscroll-behavior-x: contain;
  }

  .tabs::-webkit-scrollbar {
    display: none;
  }

  .tabs.fade-left {
    mask-image: linear-gradient(to right, transparent 0, #000 36px);
  }

  .tabs.fade-right {
    mask-image: linear-gradient(to left, transparent 0, #000 36px);
  }

  .tabs.fade-left.fade-right {
    mask-image: linear-gradient(to right, transparent 0, #000 36px, #000 calc(100% - 36px), transparent 100%);
  }

  .tab {
    position: relative;
    display: flex;
    align-items: center;
    flex: 0 1 200px;
    align-self: stretch;
    min-width: 120px;
    border-radius: var(--radius-l) var(--radius-l) 0 0;
    color: var(--text-muted);
    animation: tab-in 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  @keyframes tab-in {
    from {
      opacity: 0;
      translate: 0 8px;
    }
  }

  /* A hairline between two tabs that are both at rest. */
  .tab:not(.active) + .tab:not(.active)::before {
    content: '';
    position: absolute;
    left: 0;
    top: 10px;
    bottom: 8px;
    width: 1px;
    background: var(--border);
  }

  .tab:not(.active):hover {
    color: var(--text);
  }

  .tab:not(.active):hover::after {
    content: '';
    position: absolute;
    inset: 3px 3px 4px;
    z-index: 0;
    border-radius: var(--radius-m);
    background: var(--bg-hover);
  }

  .tab > :global(*) {
    position: relative;
    z-index: 1;
  }

  .tab.active {
    background: var(--bg);
    color: var(--text);
    box-shadow: 0 -1px 0 color-mix(in srgb, var(--border) 70%, transparent);
  }

  /* The curves that join the open tab to the page below it. */
  .tab.active::before,
  .tab.active::after {
    content: '';
    position: absolute;
    bottom: 0;
    width: 8px;
    height: 8px;
    pointer-events: none;
  }

  .tab.active::before {
    left: -8px;
    background: radial-gradient(circle at 0 0, transparent 8px, var(--bg) 8.5px);
  }

  .tab.active::after {
    right: -8px;
    background: radial-gradient(circle at 100% 0, transparent 8px, var(--bg) 8.5px);
  }

  /* The cross shows on the open tab, and on another when the pointer is over it. */
  .tab:not(.active):not(:hover) .tab-close {
    opacity: 0;
    pointer-events: none;
  }

  .tabbar > .bar-button,
  .tabs-more > .bar-button {
    align-self: center;
  }

  .new-tab {
    margin-left: 2px;
  }

  /* How many tabs are open; it opens the list of them all. */
  .tabs-more {
    position: relative;
    display: flex;
    align-self: center;
  }

  .tabbar-gap {
    flex: 1 1 0;
    min-width: 0;
  }

  .tabs-count {
    width: auto;
    gap: 2px;
    padding: 0 6px;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .tabs-count svg {
    width: 13px;
    height: 13px;
    transition: rotate 0.2s;
  }

  .tabs-count.open {
    background: var(--bg-hover);
    color: var(--text);
  }

  .tabs-count.open svg {
    rotate: 180deg;
  }

  .tabs-pop {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 60;
    display: flex;
    flex-direction: column;
    width: min(380px, 80vw);
    max-height: min(520px, 70vh);
    border: 1px solid var(--border);
    border-radius: var(--radius-l);
    background: var(--bg);
    box-shadow: var(--shadow);
    animation: tabs-pop 0.16s cubic-bezier(0.2, 0.8, 0.2, 1);
    transform-origin: top right;
  }

  @keyframes tabs-pop {
    from {
      opacity: 0;
      scale: 0.97;
      translate: 0 -4px;
    }
  }

  .tabs-pop-search {
    margin: 8px;
    padding: 7px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-m);
    background: var(--bg-alt);
    color: var(--text);
    font: inherit;
  }

  .tabs-pop-search:focus {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }

  .tabs-pop-list {
    flex: 1;
    min-height: 0;
    padding: 0 6px 6px;
    overflow-y: auto;
  }

  .tabs-pop-row {
    display: flex;
    align-items: center;
    border-radius: var(--radius-m);
  }

  .tabs-pop-row:hover,
  .tabs-pop-row.picked {
    background: var(--bg-hover);
  }

  .tabs-pop-row.active .tabs-pop-name {
    color: var(--accent);
    font-weight: 600;
  }

  .tabs-pop-open {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
    padding: 6px 8px;
    text-align: left;
  }

  .tabs-pop-icon {
    display: inline-flex;
    flex: none;
    color: var(--text-muted);
  }

  .tabs-pop-icon :global(svg) {
    width: 15px;
    height: 15px;
  }

  .tabs-pop-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tabs-pop-folder {
    margin-left: auto;
    padding-left: 8px;
    overflow: hidden;
    color: var(--text-faint);
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex-shrink: 1;
    max-width: 45%;
  }

  .tabs-pop-pin,
  .tabs-pop-close {
    display: inline-flex;
    flex: none;
    padding: 5px;
    border-radius: var(--radius-s);
    color: var(--text-faint);
    opacity: 0;
  }

  .tabs-pop-pin.on {
    opacity: 1;
    color: var(--accent);
  }

  .tabs-pop-row:hover :is(.tabs-pop-pin, .tabs-pop-close),
  .tabs-pop-row.picked :is(.tabs-pop-pin, .tabs-pop-close) {
    opacity: 1;
  }

  .tabs-pop-pin:hover,
  .tabs-pop-close:hover {
    background: var(--bg);
    color: var(--text);
  }

  .tabs-pop-pin :global(svg),
  .tabs-pop-close :global(svg) {
    width: 14px;
    height: 14px;
  }

  .tabs-pop-empty {
    padding: 10px;
    color: var(--text-muted);
    text-align: center;
  }

  .tabs-pop-foot {
    display: flex;
    gap: 4px;
    justify-content: flex-end;
    padding: 6px 8px;
    border-top: 1px solid var(--border);
  }

  .tabs-pop-foot button {
    padding: 4px 8px;
    border-radius: var(--radius-m);
    color: var(--text-muted);
    font-size: 12px;
  }

  .tabs-pop-foot button:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  /* Plugins' buttons: a group of their own at the right, apart from the tabs. */
  .tabbar-tools {
    display: flex;
    align-items: center;
    align-self: center;
    margin: 0 2px 0 6px;
    padding: 0 4px 0 6px;
    border-left: 1px solid var(--border);
  }

  .tabbar-tools:empty {
    display: none;
  }

  .bar-button {
    display: flex;
    flex: none;
    align-items: center;
    align-self: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: var(--radius-m);
    color: var(--text-muted);
  }

  .bar-button:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  .bar-button svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.4;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .view-header {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 36px;
    padding: 0 10px;
  }

  .crumbs {
    flex: 1;
    min-width: 0;
    padding-left: 10px;
    overflow: hidden;
    color: var(--text-muted);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .crumbs .sep {
    padding: 0 6px;
    color: var(--text-faint);
  }

  .crumbs .last {
    color: var(--text);
  }

  .reading-toggle.on {
    color: var(--accent);
  }

  /* Where a dragged tab would land. */
  .tab.drop-before {
    box-shadow: inset 2px 0 0 var(--accent);
  }

  .tab.drop-after {
    box-shadow: inset -2px 0 0 var(--accent);
  }

  /* A pinned tab takes only the room of its sign. */
  .tab.compact {
    flex: 0 0 auto;
    min-width: 32px;
    max-width: none;
  }

  .tab.compact .tab-title {
    justify-content: center;
    margin-top: 0;
    padding: 0 9px;
  }

  .tab-sign {
    font-size: 14px;
    font-weight: 600;
    line-height: 1;
  }

  .tab.pinned:not(.compact) .tab-title::before {
    content: '📌';
    margin-right: 5px;
    font-size: 11px;
  }

  /* The name has the whole tab: the close button lies over its end and only where it is shown.
     A name too long for the tab fades out at the edge instead of losing three letters to dots.
     The whole height of the tab is its button, and the strip's edge above it too: a click there does not move the window. */
  .tab-title {
    display: flex;
    flex: 1;
    align-items: center;
    align-self: stretch;
    min-width: 0;
    margin-top: -6px;
    padding: 6px 8px 0 12px;
    overflow: hidden;
    text-align: left;
    white-space: nowrap;
    mask-image: linear-gradient(to right, #000 calc(100% - 18px), transparent calc(100% - 4px));
  }

  .tab-name {
    overflow: hidden;
  }

  .tab.active .tab-title,
  .tab:hover .tab-title {
    mask-image: linear-gradient(to right, #000 calc(100% - 40px), transparent calc(100% - 24px));
  }

  .tab.compact .tab-title {
    mask-image: none;
  }

  .tab-icon {
    display: inline-flex;
    flex: none;
    margin-right: 7px;
    font-size: 14px;
  }

  .tab.compact .tab-icon {
    margin-right: 0;
  }

  .tab-close {
    position: absolute;
    top: 50%;
    right: 6px;
    display: inline-flex;
    padding: 3px;
    translate: 0 -50%;
    border-radius: var(--radius-s);
    color: var(--text-faint);
    transition: opacity 0.12s, background 0.12s;
  }

  .tab-close svg {
    width: 13px;
    height: 13px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
  }

  .tab-close:hover {
    background: var(--bg-hover);
    color: var(--text);
  }

  @media (prefers-reduced-motion: reduce) {
    .tab,
    .tabs-pop {
      animation: none;
    }
  }

  .content {
    position: relative;
    flex: 1;
    min-height: 0;
  }

  .empty {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-muted);
  }

  .empty button {
    color: var(--accent);
  }

  /* ---- the phone's frame */
  .phone {
    flex-direction: column;
    height: var(--visible-height, 100%);
    padding-top: env(safe-area-inset-top);
    overflow: hidden;
    background: var(--bg);
  }

  .phone-top {
    display: flex;
    flex: none;
    align-items: center;
    gap: 2px;
    height: 52px;
    padding: 0 6px;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  }

  .phone-button {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    border-radius: 12px;
    color: var(--text-muted);
    font-size: 21px;
  }

  .phone-button:active {
    background: var(--bg-hover);
  }

  .phone-button.on {
    color: var(--accent);
  }

  .phone-icon {
    display: flex;
  }

  .phone-title {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: center;
    min-width: 0;
    padding: 0 6px;
    line-height: 1.2;
  }

  .phone-name {
    overflow: hidden;
    font-size: 16.5px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .phone-folder {
    overflow: hidden;
    color: var(--text-faint);
    font-size: 12.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .phone .content {
    flex: 1;
  }

  .phone-nav {
    display: grid;
    flex: none;
    grid-template-columns: repeat(5, 1fr);
    align-items: center;
    height: calc(60px + env(safe-area-inset-bottom));
    padding: 0 8px env(safe-area-inset-bottom);
    border-top: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
    background: var(--bg-alt);
  }

  .phone-nav button {
    display: flex;
    align-items: center;
    justify-content: center;
    justify-self: center;
    width: 52px;
    height: 44px;
    border-radius: 14px;
    color: var(--text-muted);
    font-size: 22px;
  }

  .phone-nav button:active {
    background: var(--bg-hover);
    color: var(--text);
  }

  .phone-nav span {
    display: flex;
  }

  .phone-nav .phone-new {
    width: 50px;
    height: 50px;
    border-radius: 50%;
    background: var(--accent);
    color: #fff;
    box-shadow: 0 4px 14px color-mix(in srgb, var(--accent) 45%, transparent);
    font-size: 24px;
  }

  .phone-nav .phone-new:active {
    background: var(--accent);
    color: #fff;
    scale: 0.94;
  }

  /* The open tabs: their number in a rounded square, as in a phone's browser. */
  .phone-count {
    align-items: center;
    justify-content: center;
    min-width: 23px;
    height: 23px;
    padding: 0 4px;
    border: 2px solid currentColor;
    border-radius: 7px;
    font-size: 12px;
    font-weight: 700;
    line-height: 1;
  }

  .phone-empty {
    gap: 12px;
  }

  .phone-empty img {
    margin-bottom: 10px;
    opacity: 0.8;
  }

  .phone-wide {
    display: flex;
    align-items: center;
    gap: 12px;
    width: min(300px, 80vw);
    height: 50px;
    padding: 0 18px;
    border-radius: 14px;
    background: var(--bg-alt);
    color: var(--text) !important;
    font-size: 16px;
  }

  .phone-wide span {
    display: flex;
    color: var(--text-muted);
    font-size: 20px;
  }

  .phone-wide.accent {
    background: var(--accent);
    color: #fff !important;
  }

  .phone-wide.accent span {
    color: inherit;
  }

  .drawer-shade {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: rgb(0 0 0 / 0.42);
    transition: opacity 0.26s ease;
  }

  .drawer {
    position: fixed;
    top: 0;
    bottom: 0;
    z-index: 41;
    display: flex;
    width: min(86vw, 360px);
    padding: env(safe-area-inset-top) 0 env(safe-area-inset-bottom);
    overflow: hidden;
    background: var(--bg-alt);
    transition: translate 0.28s cubic-bezier(0.2, 0.9, 0.3, 1);
  }

  .drawer.left {
    left: 0;
    border-radius: 0 20px 20px 0;
  }

  .drawer.right {
    right: 0;
    border-radius: 20px 0 0 20px;
  }

  .drawer:not([inert]) {
    box-shadow: 0 0 40px rgb(0 0 0 / 0.25);
  }

  .drawer.held {
    transition: none;
  }

  .sheet-head {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 18px 10px;
  }

  .sheet-title {
    flex: 1;
    font-size: 18px;
    font-weight: 650;
  }

  .sheet-muted {
    margin-left: 4px;
    color: var(--text-faint);
    font-weight: 500;
  }

  .sheet-link {
    color: var(--accent);
    font-size: 15px;
  }

  .sheet-empty {
    padding: 24px;
    color: var(--text-muted);
    text-align: center;
  }

  .tab-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .tab-row {
    display: flex;
    align-items: center;
    border-radius: 14px;
  }

  .tab-row.active {
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .tab-open {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    padding: 10px 14px;
    text-align: left;
  }

  .tab-row-name {
    overflow: hidden;
    font-size: 16px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tab-row.active .tab-row-name {
    color: var(--accent);
    font-weight: 600;
  }

  .tab-row-folder {
    overflow: hidden;
    color: var(--text-faint);
    font-size: 12.5px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tab-row-close {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    color: var(--text-faint);
    font-size: 18px;
  }

  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
    gap: 8px;
    padding: 4px 8px 8px;
  }

  .tiles-title {
    padding: 10px 16px 4px;
    color: var(--text-faint);
    font-size: 13px;
  }

  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    min-height: 84px;
    padding: 14px 6px 10px;
    border-radius: 16px;
    background: var(--bg-alt);
    font-size: 13px;
    line-height: 1.2;
    text-align: center;
  }

  .tile:active {
    background: var(--bg-hover);
  }

  .tile-icon {
    display: flex;
    color: var(--accent);
    font-size: 24px;
  }

  kbd {
    margin-left: 6px;
    padding: 1px 5px;
    border: 1px solid var(--border);
    border-radius: var(--radius-s);
    color: var(--text-muted);
    font: 11px var(--font-mono);
  }
</style>
