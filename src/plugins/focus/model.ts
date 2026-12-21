// Which task is in front of you. Pure: no page, no vault, so it can be checked on its own.
//
// The candidates are today's: the tasks of today's note (with a time they are blocks of the day plan) and the
// tasks of other notes that are scheduled or due today or earlier. They are ordered as a day is lived: what runs
// now, what comes next by the clock, the rest of today's plan, what is due today, what is overdue, what was missed.

/** The fields of a task the focus reads (the Tasks plugin's task has them all). */
export interface FocusTask {
  path: string
  line: number
  raw: string
  description: string
  status: string
  priority: number
  due?: string
  scheduled?: string
  start?: string
  /** The day it was ticked. */
  done?: string
}

export type Why = 'now' | 'next' | 'plan' | 'today' | 'overdue' | 'missed'

export interface Candidate {
  task: FocusTask
  /** How the task is known again after its note changes: its note and its words. */
  key: string
  why: Why
  /** Minutes from midnight, for a block of the plan. */
  start?: number
  end?: number
  /** The words of the task, without the time in front. */
  text: string
}

const TIME = /^(\d{1,2}):(\d{2})(?:\s*[-–—]\s*(\d{1,2}):(\d{2}))?\s+/

/** The time a plan's task starts with (`10:00 - 11:00 call`), and its words without it. */
export function timeOf(description: string, duration = 30): { start?: number; end?: number; text: string } {
  const m = TIME.exec(description)
  if (!m) return { text: description }
  const start = Number(m[1]) * 60 + Number(m[2])
  const end = m[3] ? Number(m[3]) * 60 + Number(m[4]) : start + duration
  return { start, end: end > start ? end : start + duration, text: description.slice(m[0].length).trim() }
}

export const isOpen = (task: FocusTask) => !['x', 'X', '-'].includes(task.status)
export const keyOf = (task: FocusTask) => `${task.path}\n${timeOf(task.description).text}`

const ORDER: Why[] = ['now', 'next', 'plan', 'today', 'overdue', 'missed']

/**
 * Today's tasks in the order they come up. `today` is `YYYY-MM-DD`, `now` minutes from midnight, `todayNote` the
 * daily note (or null when there is none yet).
 */
export function candidates(tasks: FocusTask[], { today, now, todayNote, duration = 30 }: { today: string; now: number; todayNote: string | null; duration?: number }): Candidate[] {
  const out: Candidate[] = []
  for (const task of tasks) {
    if (!isOpen(task)) continue
    // Put off to a later day, or not to be started yet.
    if ((task.scheduled && task.scheduled > today) || (task.start && task.start > today)) continue
    const { start, end, text } = timeOf(task.description, duration)
    const key = keyOf(task)
    if (todayNote && task.path === todayNote) {
      if (start === undefined) out.push({ task, key, why: 'plan', text })
      else out.push({ task, key, why: end! <= now ? 'missed' : start <= now ? 'now' : 'next', start, end, text })
      continue
    }
    const day = [task.due, task.scheduled].filter((d): d is string => !!d).sort()[0]
    if (!day || day > today) continue
    out.push({ task, key, why: day < today ? 'overdue' : 'today', text, start, end })
  }
  return out.sort((a, b) => {
    const kind = ORDER.indexOf(a.why) - ORDER.indexOf(b.why)
    if (kind) return kind
    if (a.why === 'plan') return a.task.line - b.task.line
    if (a.start !== undefined && b.start !== undefined && a.why !== 'today' && a.why !== 'overdue') return a.start - b.start
    // Due today and overdue: the most important first, then the oldest.
    return a.task.priority - b.task.priority || (a.task.due ?? a.task.scheduled ?? '').localeCompare(b.task.due ?? b.task.scheduled ?? '') || a.task.line - b.task.line
  })
}

/** The task in front: the one chosen, while it is still there, or else the first. */
export const currentOf = (list: Candidate[], chosen: string) => list.find((one) => one.key === chosen) ?? list[0] ?? null

const two = (n: number) => String(n).padStart(2, '0')
export const clock = (minutes: number) => `${Math.floor(minutes / 60) % 24}:${two(minutes % 60)}`
