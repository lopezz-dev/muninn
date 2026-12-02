import type { Note } from '@muninn/core'
import { i18n, t } from '../i18n'
import { notePreviewText } from '../markdown/plain'
import { matchesAll, words } from './text'

/** Fijadas primero; dentro de cada grupo, la editada más recientemente arriba (como el core). */
export const byPinnedThenRecent = (a: Note, b: Note) =>
  Number(b.pinned) - Number(a.pinned) ||
  (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0)

/** La lista con esta nota añadida o sustituida, en su sitio. */
export const putNote = (list: Note[], note: Note) =>
  [...list.filter((n) => n.id !== note.id), note].sort(byPinnedThenRecent)

export const removeNote = (list: Note[], id: string) => list.filter((n) => n.id !== id)

export interface NoteFilter {
  /** Búsqueda en el título y en el texto, sin distinguir mayúsculas ni tildes. */
  query: string
  pinned: boolean
  projectId: string | null
}

export const NO_FILTER: NoteFilter = { query: '', pinned: false, projectId: null }

export const isFiltering = (f: NoteFilter) => Boolean(f.query.trim() || f.pinned || f.projectId)

export function filterNotes(notes: Note[], f: NoteFilter): Note[] {
  const terms = words(f.query)
  return notes.filter((n) => {
    if (f.pinned && !n.pinned) return false
    if (f.projectId && n.projectId !== f.projectId) return false
    return matchesAll(`${n.title}\n${n.content}`, terms)
  })
}

/** Cuántas notas hay por proyecto (para los chips de filtro). */
export function countByProject(notes: Note[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const n of notes) if (n.projectId) out.set(n.projectId, (out.get(n.projectId) ?? 0) + 1)
  return out
}

// «Sin título» sale también en el buscador global, que puede pintar una nota antes de abrir la pantalla de Notas.
void i18n.loadNamespaces('notes')

/** Lo que se ve en la lista: el título, o «Sin título», y dos líneas de texto sin las marcas. */
export const noteTitle = (n: Pick<Note, 'title'>) =>
  n.title.trim() || t('untitled', { ns: 'notes' })
export const notePreview = (n: Pick<Note, 'content'>) => notePreviewText(n.content, 180)
