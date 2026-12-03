import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { api, ApiError, type AdminTask } from '../../api/client'
import { formatCount } from '../../i18n/format'
import { useToast } from '../../shell/useToast'
import { taskKeys } from './taskKeys'
import css from './TasksPage.module.css'

/** The message for a refused save, in the person's language. */
function useProblemText() {
  const { t, i18n } = useTranslation()
  return (error: unknown) => {
    if (error instanceof ApiError) {
      if (error.code && i18n.exists(`tasks.error.${error.code}`)) return t(`tasks.error.${error.code}`)
      if (error.status === 404) return t('tasks.error.notFound')
    }
    return t('tasks.error.failed')
  }
}

const cleanNumber = (number: string) => number.trim() || null

/** Loads the task fresh, so the form always starts from what is saved, with its current version. */
/** `path`: the names down to the open level `at`. */
export function EditTask({ id, at, path }: { id: number; at: number | null; path: string[] }) {
  const task = useQuery({ queryKey: taskKeys.one(id), queryFn: () => api.adminTask(id) })
  // Kept here, so it outlives the form, which starts over whenever a new version is loaded.
  const [problem, setProblem] = useState<string | null>(null)
  const problemText = useProblemText()

  if (task.isError) return <section className="card"><p className="error" role="alert">{problemText(task.error)}</p></section>
  if (!task.data) return null
  // The names above the task, when it is the open level or one of its rows.
  const above = task.data.id === at ? path.slice(0, -1) : task.data.parentId === at ? path : []
  return (
    <EditForm
      key={`${task.data.id}:${task.data.version}`} task={task.data} above={above} problem={problem}
      onProblem={(error) => setProblem(error === null ? null : problemText(error))}
    />
  )
}

function EditForm({ task, above, problem, onProblem }: {
  task: AdminTask
  above: string[]
  problem: string | null
  onProblem: (error: unknown) => void
}) {
  const { t } = useTranslation()
  const queries = useQueryClient()
  const toast = useToast()
  const id = useId()
  const [name, setName] = useState(task.name)
  const [number, setNumber] = useState(task.number ?? '')
  const [bookable, setBookable] = useState(task.isBookable)
  const [active, setActive] = useState(task.isActive)
  const isTop = task.parentId === null

  const save = useMutation({
    // Saving also marks a typed-in order as checked.
    mutationFn: () => api.changeTask(task.id, {
      name: name.trim(), number: cleanNumber(number), isBookable: bookable, isActive: active, needsReview: false, version: task.version,
    }),
    onMutate: () => onProblem(null),
    onSuccess: (saved) => {
      queries.setQueryData(taskKeys.one(saved.id), saved)
      void queries.invalidateQueries({ queryKey: taskKeys.all, predicate: (query) => query.queryKey[1] !== 'one' })
      toast(t('tasks.saved'))
    },
    onError: (error) => {
      onProblem(error)
      // Someone else saved first: load their version, which starts the form over.
      if (error instanceof ApiError && error.code === 'changedMeanwhile') void queries.invalidateQueries({ queryKey: taskKeys.one(task.id) })
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return onProblem(new ApiError(400, 'required'))
    save.mutate()
  }

  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{isTop ? t('tasks.editTask') : t('tasks.editSubtask')}</h2>
      <p className="sub">{[above.join(' › '), task.fromTimr ? t('tasks.fromTimr') : t('tasks.addedHere')].filter(Boolean).join(' · ')}</p>
      {task.needsReview && <p className={css.note}>{t('tasks.review.note')}</p>}
      {task.isActive && !task.isLive && <p className={css.note}>{t('tasks.offAbove')}</p>}
      <form className={css.form} onSubmit={submit} noValidate>
        <div className="field">
          <label className="lbl" htmlFor={`${id}-name`}>{t('tasks.name')}</label>
          <input className="input" id={`${id}-name`} autoComplete="off" maxLength={300} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="field">
          <label className="lbl" htmlFor={`${id}-number`}>{t('tasks.number')}</label>
          <input className="input num" id={`${id}-number`} autoComplete="off" maxLength={20} value={number} onChange={(event) => setNumber(event.target.value)} />
        </div>
        {!isTop && (
          <label className="chk"><input type="checkbox" checked={bookable} onChange={(event) => setBookable(event.target.checked)} />{t('tasks.bookable')}</label>
        )}
        <label className="chk"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} />{t('tasks.active')}</label>
        {problem && <p className="error" role="alert">{problem}</p>}
        <button className="btn primary" type="submit" disabled={save.isPending}>{task.needsReview ? t('tasks.saveChecked') : t('tasks.save')}</button>
      </form>
    </section>
  )
}

/** A fresh export from Timr (tasks.js): known tasks are updated, new ones added, the ones gone from Timr switched off. */
export function ImportTasks() {
  const { t } = useTranslation()
  const queries = useQueryClient()
  const id = useId()
  const [file, setFile] = useState<File | null>(null)
  const [input, setInput] = useState(0)

  const run = useMutation({
    mutationFn: (chosen: File) => api.importTasks(chosen),
    onSuccess: () => {
      setFile(null)
      // A new, empty file field.
      setInput((n) => n + 1)
      void queries.invalidateQueries({ queryKey: taskKeys.all })
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (file) run.mutate(file)
  }

  const report = run.data
  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{t('tasks.import.title')}</h2>
      <p className="sub">{t('tasks.import.intro')}</p>
      <form className={css.form} onSubmit={submit} noValidate>
        <div className="field">
          <label className="lbl" htmlFor={`${id}-file`}>{t('tasks.import.file')}</label>
          <input
            key={input} className="input" id={`${id}-file`} type="file" accept=".js,text/javascript"
            onChange={(event) => { setFile(event.target.files?.[0] ?? null); run.reset() }}
          />
        </div>
        {run.isError && (
          <p className="error" role="alert">
            {run.error instanceof ApiError && run.error.code === 'notAnExport' ? t('tasks.import.notAnExport')
              : run.error instanceof ApiError && run.error.code === 'tooLarge' ? t('tasks.import.tooLarge') : t('tasks.error.failed')}
          </p>
        )}
        {report && (
          <p className={css.note} role="status">
            {t('tasks.import.done', { added: formatCount(report.added), updated: formatCount(report.updated), off: formatCount(report.switchedOff) })}
          </p>
        )}
        <button className="btn" type="submit" disabled={!file || run.isPending}>{run.isPending ? t('tasks.import.running') : t('tasks.import.run')}</button>
      </form>
    </section>
  )
}

/** While `waiting`, the level is still loading, so it is not yet clear where the task would go. */
export function AddTask({ parent, waiting }: { parent: AdminTask | null; waiting: boolean }) {
  const { t } = useTranslation()
  const queries = useQueryClient()
  const toast = useToast()
  const problemText = useProblemText()
  const id = useId()
  const [name, setName] = useState('')
  const [number, setNumber] = useState('')
  const [bookable, setBookable] = useState(true)
  const [problem, setProblem] = useState<string | null>(null)

  const add = useMutation({
    mutationFn: () => api.addTask({ parentId: parent?.id ?? null, name: name.trim(), number: cleanNumber(number), isBookable: parent !== null && bookable }),
    onMutate: () => setProblem(null),
    onSuccess: (added) => {
      setName('')
      setNumber('')
      void queries.invalidateQueries({ queryKey: taskKeys.all })
      toast(t('tasks.added', { name: added.name }))
    },
    onError: (error) => setProblem(problemText(error)),
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return setProblem(t('tasks.error.required'))
    add.mutate()
  }

  return (
    <section className="card" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{parent ? t('tasks.addSubtask') : t('tasks.addMain')}</h2>
      <p className="sub">{parent ? t('tasks.addUnder', { name: parent.name }) : t('tasks.addTop')}</p>
      <form className={css.form} onSubmit={submit} noValidate>
        <div className="field">
          <label className="lbl" htmlFor={`${id}-name`}>{t('tasks.name')}</label>
          <input
            className="input" id={`${id}-name`} autoComplete="off" maxLength={300} value={name}
            placeholder={parent ? t('tasks.namePlaceholderSub') : t('tasks.namePlaceholderTop')} onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="lbl" htmlFor={`${id}-number`}>{t('tasks.number')}</label>
          <input
            className="input num" id={`${id}-number`} autoComplete="off" maxLength={20} value={number}
            placeholder={t('tasks.numberPlaceholder')} onChange={(event) => setNumber(event.target.value)}
          />
        </div>
        {parent && (
          <label className="chk"><input type="checkbox" checked={bookable} onChange={(event) => setBookable(event.target.checked)} />{t('tasks.bookable')}</label>
        )}
        {problem && <p className="error" role="alert">{problem}</p>}
        <button className="btn primary" type="submit" disabled={waiting || add.isPending}>{parent ? t('tasks.addSubtask') : t('tasks.addMain')}</button>
      </form>
    </section>
  )
}
