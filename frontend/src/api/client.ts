import type { components } from './schema'

type Schemas = components['schemas']
export type Me = Schemas['MeResponse']
export type DevUser = Schemas['DevUserResponse']
export type SignInMethods = Schemas['SignInMethods']
export type UserRole = Schemas['UserRole']
export type TaskHit = Schemas['TaskHit']
export type TaskCrumb = Schemas['TaskCrumb']
export type TaskLevel = Schemas['TaskLevel']
export type TaskSearchResult = Schemas['TaskSearchResult']
export type AdminTask = Schemas['AdminTask']
export type AdminTaskLevel = Schemas['AdminTaskLevel']
export type ReviewTask = Schemas['ReviewTask']
export type NewTaskRequest = Schemas['NewTaskRequest']
export type ChangeTaskRequest = Schemas['ChangeTaskRequest']
export type ImportReport = Schemas['ImportReport']
export type EntryView = Schemas['EntryView']
export type TimerState = Schemas['TimerState']
export type EntriesView = Schemas['EntriesView']
export type DayTotal = Schemas['DayTotal']
export type Progress = Schemas['Progress']
export type StartRequest = Schemas['StartRequest']
export type RunningChange = Schemas['RunningChange']
export type NewEntryRequest = Schemas['NewEntryRequest']
export type EntryChange = Schemas['EntryChange']
export type AbsenceKind = Schemas['AbsenceKind']
export type AbsenceStatus = Schemas['AbsenceStatus']
export type AbsenceView = Schemas['AbsenceView']
export type AbsenceRequest = Schemas['AbsenceRequest']
export type DaysBalance = Schemas['DaysBalance']
export type MyAbsences = Schemas['MyAbsences']
export type TeamCalendar = Schemas['TeamCalendar']
export type TeamPerson = Schemas['TeamPerson']
export type TeamAbsence = Schemas['TeamAbsence']
export type AdminAbsence = Schemas['AdminAbsence']
export type AdminAbsences = Schemas['AdminAbsences']
export type MonthState = Schemas['MonthState']
export type MonthView = Schemas['MonthView']
export type HoursAccount = Schemas['HoursAccount']
export type TeamHours = Schemas['TeamHours']
export type TeamHoursPerson = Schemas['TeamHoursPerson']
export type TeamMonth = Schemas['TeamMonth']
export type CloseState = Schemas['CloseState']
export type MonthPerson = Schemas['MonthPerson']
export type MonthOverview = Schemas['MonthOverview']
export type Reopening = Schemas['Reopening']
export type CloseResult = Schemas['CloseResult']
export type UserListItem = Schemas['UserListItem']
export type CheckKind = Schemas['CheckKind']
export type CheckSeverity = Schemas['CheckSeverity']
export type CheckView = Schemas['CheckView']
export type CheckPerson = Schemas['CheckPerson']
export type CheckList = Schemas['CheckList']
export type ReportView = Schemas['ReportView']
export type ReportPerson = Schemas['ReportPerson']
export type ReportTask = Schemas['ReportTask']
export type ReportEntry = Schemas['ReportEntry']
export type ReportEntries = Schemas['ReportEntries']
export type PersonRow = Schemas['PersonRow']
export type PersonView = Schemas['PersonView']
export type AccountLine = Schemas['AccountLine']
export type BalanceAccount = Schemas['BalanceAccount']
export type BalanceKind = Schemas['BalanceKind']
export type NewPersonRequest = Schemas['NewPersonRequest']
export type PersonChange = Schemas['PersonChange']
export type OpeningRequest = Schemas['OpeningRequest']
export type CorrectionRequest = Schemas['CorrectionRequest']
export type RulesView = Schemas['RulesView']
export type CurrentRules = Schemas['CurrentRules']
export type SettingsView = Schemas['SettingsView']
export type RulesRequest = Schemas['RulesRequest']
export type HistoryRow = Schemas['HistoryRow']
export type HistoryPage = Schemas['HistoryPage']
export type Badges = Schemas['Badges']
export type AdminAbsenceRequest = Schemas['AdminAbsenceRequest']
/** Which history to show: about one person, about one kind of thing, or everything. */
export interface HistoryFilter { person?: string | null; entity?: string | null }
/**
 * What a report shows. Without a person: your own time. Admins can also ask for anyone's, or "all" for everyone's.
 * Dates like 2026-12-03, both included; without them the report runs from the first entry to today.
 */
export interface ReportFilter { from?: string; to?: string; person?: string; task?: number | null; note?: string }
/** What an admin does with a request: approve or reject it, cancel an approved absence, or refuse a cancellation. */
export type AbsenceDecisionKind = 'approve' | 'reject' | 'cancel' | 'keep'

export class ApiError extends Error {
  readonly status: number
  /** The API's short reason, such as "numberTaken" or "required", for a message in the person's language. */
  readonly code: string | undefined
  /** For a refused form: the field the code is about. */
  readonly field: string | undefined

  constructor(status: number, code?: string, field?: string) {
    super(`The API answered ${status}${code ? ` (${code})` : ''}`)
    this.status = status
    this.code = code
    this.field = field
  }
}

/** Reads { code } from a problem answer, or the first { errors: { field: [code] } } from a refused form. */
async function toError(response: Response): Promise<ApiError> {
  try {
    const problem = await response.json() as { code?: string; errors?: Record<string, string[]> }
    if (problem.code) return new ApiError(response.status, problem.code)
    const [field, codes] = Object.entries(problem.errors ?? {})[0] ?? []
    if (field) return new ApiError(response.status, codes?.[0], field.charAt(0).toLowerCase() + field.slice(1))
  } catch {
    // No problem details in the answer.
  }
  return new ApiError(response.status)
}

/** A file goes as it is, as text; anything else as JSON. */
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const file = body instanceof Blob
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      // The API refuses changes without this header, so other websites cannot send them in our name.
      'X-Xarp-Time': '1',
      ...(body === undefined ? {} : { 'Content-Type': file ? 'text/plain; charset=utf-8' : 'application/json' }),
    },
    body: body === undefined ? undefined : file ? body : JSON.stringify(body),
  })
  if (!response.ok) throw await toError(response)
  return (response.status === 204 ? undefined : await response.json()) as T
}

function query(values: Record<string, string | number | boolean | null | undefined>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined && value !== '' && value !== false) params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}

export const api = {
  me: () => request<Me>('GET', '/auth/me'),
  changeLanguage: (language: string) => request<Me>('PUT', '/auth/me/language', { language }),
  logout: () => request<void>('POST', '/auth/logout'),
  signInMethods: () => request<SignInMethods>('GET', '/auth/methods'),
  /** Not a request: the browser goes to this address, then to Microsoft, and comes back signed in. */
  microsoftSignIn: (returnUrl: string) => `/api/auth/microsoft${query({ returnUrl })}`,
  devUsers: () => request<DevUser[]>('GET', '/auth/dev-users'),
  devLogin: (email: string) => request<Me>('POST', '/auth/dev-login', { email }),

  searchTasks: (q: string, under?: number | null) => request<TaskSearchResult>('GET', `/tasks/search${query({ q, under })}`),
  taskLevel: (parent?: number | null) => request<TaskLevel>('GET', `/tasks/level${query({ parent })}`),
  addOrder: (number: string) => request<TaskHit>('POST', '/tasks/orders', { number }),

  adminTaskLevel: (parent: number | null, q: string, inactive: boolean) =>
    request<AdminTaskLevel>('GET', `/admin/tasks${query({ parent, q, inactive })}`),
  adminTask: (id: number) => request<AdminTask>('GET', `/admin/tasks/${id}`),
  tasksToReview: () => request<ReviewTask[]>('GET', '/admin/tasks/review'),
  addTask: (task: NewTaskRequest) => request<AdminTask>('POST', '/admin/tasks', task),
  changeTask: (id: number, change: ChangeTaskRequest) => request<AdminTask>('PUT', `/admin/tasks/${id}`, change),
  /** A fresh Timr export (tasks.js), sent as it is. */
  importTasks: (file: Blob) => request<ImportReport>('POST', '/admin/tasks/import', file),

  /** Times are dates and times on the company clock, like 2026-12-03T08:30:00. Without one: now. */
  timerState: () => request<TimerState>('GET', '/time/state'),
  entries: (from: string, to: string) => request<EntriesView>('GET', `/time/entries${query({ from, to })}`),
  recentTasks: () => request<TaskHit[]>('GET', '/time/recent-tasks'),
  start: (start: StartRequest) => request<TimerState>('POST', '/time/start', start),
  stop: (at?: string | null) => request<TimerState>('POST', '/time/stop', { at: at ?? null }),
  switchTask: (taskId: number, note?: string | null, at?: string | null) =>
    request<TimerState>('POST', '/time/switch', { taskId, note: note ?? null, at: at ?? null }),
  takeBreak: (at?: string | null) => request<TimerState>('POST', '/time/break', { at: at ?? null }),
  resume: () => request<TimerState>('POST', '/time/resume'),
  endBreak: () => request<TimerState>('POST', '/time/end-break'),
  changeRunning: (change: RunningChange) => request<TimerState>('PATCH', '/time/running', change),
  addEntry: (entry: NewEntryRequest) => request<EntryView>('POST', '/time/entries', entry),
  changeEntry: (id: string, change: EntryChange) => request<EntryView>('PUT', `/time/entries/${id}`, change),
  deleteEntry: (id: string) => request<void>('DELETE', `/time/entries/${id}`),

  myAbsences: () => request<MyAbsences>('GET', '/absences/mine'),
  team: (from: string, to: string) => request<TeamCalendar>('GET', `/absences/team${query({ from, to })}`),
  requestAbsence: (absence: AbsenceRequest) => request<AbsenceView>('POST', '/absences', absence),
  cancelAbsence: (id: string, version: number) => request<AbsenceView>('POST', `/absences/${id}/cancel`, { version, reason: null }),
  adminAbsences: () => request<AdminAbsences>('GET', '/admin/absences'),
  decideAbsence: (id: string, decision: AbsenceDecisionKind, version: number, reason?: string | null) =>
    request<AbsenceView>('POST', `/admin/absences/${id}/${decision}`, { version, reason: reason || null }),

  /** Months are the first day, like 2026-11-01; the API takes them as 2026-11. */
  hoursAccount: (year?: number) => request<HoursAccount>('GET', `/extra${query({ year })}`),
  teamHours: (year?: number) => request<TeamHours>('GET', `/admin/extra${query({ year })}`),
  monthOverview: (month?: string) => request<MonthOverview>('GET', `/admin/months${query({ month: month?.slice(0, 7) })}`),
  closeMonth: (month: string, people: string[]) => request<CloseResult>('POST', `/admin/months/${month.slice(0, 7)}/close`, { people }),
  reopenMonth: (month: string, personId: string, version: number, reason: string) =>
    request<MonthOverview>('POST', `/admin/months/${month.slice(0, 7)}/reopen`, { personId, version, reason }),

  users: () => request<UserListItem[]>('GET', '/admin/users'),
  people: () => request<PersonRow[]>('GET', '/admin/people'),
  person: (id: string) => request<PersonView>('GET', `/admin/people/${id}`),
  addPerson: (person: NewPersonRequest) => request<PersonView>('POST', '/admin/people', person),
  changePerson: (id: string, change: PersonChange) => request<PersonView>('PUT', `/admin/people/${id}`, change),
  setOpening: (id: string, opening: OpeningRequest) => request<PersonView>('PUT', `/admin/people/${id}/opening`, opening),
  correct: (id: string, correction: CorrectionRequest) => request<PersonView>('POST', `/admin/people/${id}/corrections`, correction),
  history: (filter: HistoryFilter, page: number) => request<HistoryPage>('GET', `/admin/history${query({ ...filter, page })}`),

  /** The working rules in force today, for everyone. */
  rules: () => request<CurrentRules>('GET', '/rules'),
  settings: () => request<SettingsView>('GET', '/admin/settings'),
  setRules: (rules: RulesRequest) => request<SettingsView>('PUT', '/admin/settings', rules),
  removeRules: (validFrom: string) => request<SettingsView>('DELETE', `/admin/settings/${validFrom}`),
  badges: () => request<Badges>('GET', '/badges'),

  enterAbsence: (absence: AdminAbsenceRequest) => request<AbsenceView>('POST', '/admin/absences', absence),

  /** Someone else's time, for admins. Every change needs a reason, which goes into the history. */
  personState: (person: string) => request<TimerState>('GET', `/admin/time/${person}/state`),
  personEntries: (person: string, from: string, to: string) => request<EntriesView>('GET', `/admin/time/${person}/entries${query({ from, to })}`),
  personAddEntry: (person: string, entry: NewEntryRequest, reason: string) =>
    request<EntryView>('POST', `/admin/time/${person}/entries`, { ...entry, reason }),
  personChangeEntry: (person: string, id: string, change: EntryChange, reason: string) =>
    request<EntryView>('PUT', `/admin/time/${person}/entries/${id}`, { ...change, reason }),
  personDeleteEntry: (person: string, id: string, reason: string) => request<void>('DELETE', `/admin/time/${person}/entries/${id}`, { reason }),
  personStop: (person: string, at: string | null, reason: string) => request<TimerState>('POST', `/admin/time/${person}/stop`, { at, reason }),

  myChecks: () => request<CheckList>('GET', '/checks'),
  /** Everyone who works here now, or one person. */
  teamChecks: (person?: string | null) => request<CheckList>('GET', `/admin/checks${query({ person })}`),
  ignoreMine: (key: string, ignore: boolean) => request<void>('POST', '/checks/ignore', { key, ignore }),
  ignoreAny: (personId: string, key: string, ignore: boolean) =>
    request<void>('POST', '/admin/checks/ignore', { personId, key, ignore }),

  report: (filter: ReportFilter) => request<ReportView>('GET', `${reportPath(filter)}${reportQuery(filter)}`),
  reportEntries: (filter: ReportFilter, page: number) =>
    request<ReportEntries>('GET', `${reportPath(filter)}/entries${reportQuery(filter, page)}`),
}

/** Your own time comes from /reports; anyone else's, or everyone's, from the admin reports. */
const reportPath = (filter: ReportFilter) => (filter.person ? '/admin/reports' : '/reports')

const reportQuery = (filter: ReportFilter, page?: number) => query({
  from: filter.from, to: filter.to, person: filter.person === 'all' ? null : filter.person, task: filter.task, note: filter.note, page,
})
