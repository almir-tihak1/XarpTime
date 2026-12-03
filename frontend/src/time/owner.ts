import { createContext, useContext } from 'react'
import { api, type EntriesView, type EntryChange, type EntryView, type NewEntryRequest } from '../api/client'

/**
 * Whose time the hours page shows: your own (no person), or, for an admin, someone else's. Changes to someone else's
 * time carry the reason the admin typed; it goes into the history.
 */
export interface TimeOwner { person: string | null; reason: string }

export const TimeOwnerContext = createContext<TimeOwner>({ person: null, reason: '' })

export const useTimeOwner = () => useContext(TimeOwnerContext)

export interface TimeCalls {
  entries: (from: string, to: string) => Promise<EntriesView>
  addEntry: (entry: NewEntryRequest) => Promise<EntryView>
  changeEntry: (id: string, change: EntryChange) => Promise<EntryView>
  deleteEntry: (id: string) => Promise<void>
}

/** The entry calls for the owner: your own time, or someone else's through the admin API, with the reason. */
export function timeCalls({ person, reason }: TimeOwner): TimeCalls {
  if (!person) return { entries: api.entries, addEntry: api.addEntry, changeEntry: api.changeEntry, deleteEntry: api.deleteEntry }
  return {
    entries: (from, to) => api.personEntries(person, from, to),
    addEntry: (entry) => api.personAddEntry(person, entry, reason),
    changeEntry: (id, change) => api.personChangeEntry(person, id, change, reason),
    deleteEntry: (id) => api.personDeleteEntry(person, id, reason),
  }
}
