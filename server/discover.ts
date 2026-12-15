import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

/**
 * The vaults on the server's disk, found by their marks: a folder with `.obsidian` (Obsidian's) or `.flint` (ours) is a
 * vault. The server is where the notes live, so it says which vaults there are; the window and the phones only show them.
 * Vaults inside vaults count (`obsidian/FNAF` beside `obsidian`). Dot-folders, `node_modules` and the program's own
 * folders are passed over; the walk stops at a depth and a number of folders, so a big vault costs a few hundred reads.
 */
export interface DiscoverOptions {
  roots: string[]
  /** Folders not to look into (the program, its state). */
  skip: string[]
  depth?: number
  budget?: number
}

const SKIP_NAMES = new Set(['node_modules', '$RECYCLE.BIN', 'System Volume Information', 'lost+found'])

export const isVault = (dir: string) => existsSync(path.join(dir, '.obsidian')) || existsSync(path.join(dir, '.flint'))

export async function discoverVaults({ roots, skip, depth = 4, budget = 4000 }: DiscoverOptions): Promise<string[]> {
  const found: string[] = []
  const skipped = skip.map(s => path.resolve(s))
  const inside = (dir: string) => skipped.some(s => dir === s || dir.startsWith(s + path.sep))
  let left = budget
  const queue: { dir: string; level: number }[] = roots.map(dir => ({ dir: path.resolve(dir), level: 0 }))
  while (queue.length && left > 0) {
    const { dir, level } = queue.shift()!
    if (inside(dir)) continue
    left--
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => null)
    if (!entries) continue
    if (entries.some(e => e.isDirectory() && (e.name === '.obsidian' || e.name === '.flint'))) found.push(dir)
    if (level >= depth) continue
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP_NAMES.has(e.name)) continue
      queue.push({ dir: path.join(dir, e.name), level: level + 1 })
    }
  }
  return found.sort((a, b) => a.localeCompare(b, 'ru'))
}
