import type { App } from '../../api'
import type { SemanticResult } from '../../../shared/protocol'

export function semanticResults(app: App) {
  let answer = $state.raw<SemanticResult>()
  let error = $state('')
  let loading = $state(false)

  function request(query: string, exclude: string, files?: string[]) {
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout>
    answer = undefined
    error = ''
    loading = !!query
    async function run() {
      try {
        const result = await app.vault.searchSemantic({ query, exclude, files }, signal)
        if (signal.aborted) return
        answer = result
        if (result.unavailable) error = 'Модель недоступна. На сервере выполните npm run semantic:install и обновите поиск.'
        else if (result.ready < result.total) timer = setTimeout(run, 2500)
      } catch {
        if (!signal.aborted) error = 'Не удалось получить результаты. Проверьте соединение и обновите поиск.'
      } finally {
        if (!signal.aborted) loading = false
      }
    }
    if (query) timer = setTimeout(run, 480)
    return () => { controller.abort(); clearTimeout(timer) }
  }
  return {
    request,
    get answer() { return answer },
    get error() { return error },
    get loading() { return loading },
  }
}

const normalize = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const years = (text: string) => new Set(text.match(/(?<!\d)(?:19|20)\d\d(?!\d)/g) ?? [])

/** Retrieval finds candidates, not truth. Show only differences a reader can check in both excerpts. */
export function compare(current: string, old: string) {
  const a = normalize(current), b = normalize(old)
  if (a.length >= 24 && b.includes(a)) return 'Дословный повтор'
  const now = years(current), before = years(old)
  if (now.size === 1 && before.size === 1 && !before.has([...now][0])) return 'Сверить годы · ' + [...now][0] + ' и ' + [...before][0]
  if (a.length >= 20 && a !== b && a.replace(/(^| )не /g,'$1') === b.replace(/(^| )не /g,'$1')) return 'Сверить отрицание'
  return 'Близкая тема'
}

// A collection can span several folders. Embedding the collection on a home page doesn't make that page a script.
export function archive(app: App, folders: string[]) {
  const bases = folders.map(folder => folder.split('/').at(-1) + '.base')
  return app.metadata.notes().filter(file => {
    const meta = app.metadata.get(file)
    const links = meta?.links.filter(link => !link.embed).map(link => link.target.split('/').at(-1)) ?? []
    if (links.includes('InProgress.base') || /^(in[- ]?progress|draft|черновик)$/i.test(String(meta?.frontmatter?.status))) return false
    return folders.some(folder => file.startsWith(folder + '/')) || bases.some(base => links.includes(base))
  })
}
