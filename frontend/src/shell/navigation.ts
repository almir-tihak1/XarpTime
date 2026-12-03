import type { UserRole } from '../api/client'
import type { IconName } from './Icon'

export type PageId =
  | 'hours' | 'vacation' | 'extra' | 'checks' | 'reports' | 'requests' | 'months' | 'tasks' | 'people' | 'settings' | 'history'
export type NavGroup = 'time' | 'overview' | 'administration'

export interface Page {
  id: PageId
  group: NavGroup
  icon: IconName
  adminOnly: boolean
  /** The phase of the plan in which the page is built. */
  phase: number
}

export const pages: Page[] = [
  { id: 'hours', group: 'time', icon: 'clock', adminOnly: false, phase: 2 },
  { id: 'vacation', group: 'time', icon: 'palm', adminOnly: false, phase: 3 },
  { id: 'extra', group: 'time', icon: 'calendarPlus', adminOnly: false, phase: 4 },
  { id: 'checks', group: 'time', icon: 'warning', adminOnly: false, phase: 5 },
  { id: 'reports', group: 'overview', icon: 'chart', adminOnly: false, phase: 5 },
  { id: 'requests', group: 'overview', icon: 'checkbox', adminOnly: true, phase: 3 },
  { id: 'months', group: 'overview', icon: 'lock', adminOnly: true, phase: 4 },
  { id: 'tasks', group: 'administration', icon: 'list', adminOnly: true, phase: 1 },
  { id: 'people', group: 'administration', icon: 'person', adminOnly: true, phase: 6 },
  { id: 'settings', group: 'administration', icon: 'gear', adminOnly: true, phase: 6 },
  { id: 'history', group: 'administration', icon: 'history', adminOnly: true, phase: 6 },
]

export const groups: NavGroup[] = ['time', 'overview', 'administration']

/** Hides what a person may not use. The API checks the same rules again on every request. */
export function pagesFor(role: UserRole): Page[] {
  return pages.filter((page) => !page.adminOnly || role === 'admin')
}
