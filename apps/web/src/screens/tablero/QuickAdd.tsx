import { icons, TextField } from '@muninn/ui'
import { useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMuninn } from '../../lib/muninn'
import { createTask } from '../../lib/task-actions'

/**
 * «Añadir tarea» al pie de una columna: escribes el título, Enter la crea y el campo sigue abierto
 * para la siguiente; Escape o salir con el campo vacío lo cierra.
 */
export function QuickAdd({
  projectId,
  columnId,
  columnName,
  large,
}: {
  projectId: string
  columnId: string
  /** En el móvil: el botón dice a qué columna va («Añadir a "En curso"»). */
  columnName?: string
  large?: boolean
}) {
  const m = useMuninn()
  const qc = useQueryClient()
  const { t } = useTranslation('board')
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const clean = title.trim()
    if (!clean || busy) return
    setBusy(true)
    const task = await createTask(m, qc, { projectId, columnId, title: clean })
    setBusy(false)
    if (task) setTitle('')
  }

  if (!open && large) {
    // Móvil: botón ancho y punteado, del alto de una tarjeta pequeña, al pie de la columna.
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-13 cursor-pointer items-center gap-2.5 rounded-lg border border-dashed border-border-strong px-4 text-left text-base font-medium text-fg-muted transition-colors hover:bg-surface-hover hover:text-fg"
      >
        <icons.plus size={18} className="shrink-0" />
        <span className="min-w-0 truncate">
          {columnName ? t('quickAdd.addTo', { column: columnName }) : t('quickAdd.add')}
        </span>
      </button>
    )
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2 text-sm font-medium text-fg-subtle transition-colors hover:bg-surface-hover hover:text-fg"
      >
        <icons.plus size={14} />
        {t('quickAdd.add')}
      </button>
    )
  }

  return (
    <form onSubmit={submit}>
      <TextField
        label={t('quickAdd.label')}
        hideLabel
        placeholder={t('quickAdd.placeholder')}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            setTitle('')
            setOpen(false)
          }
        }}
        onBlur={() => {
          if (!title.trim()) setOpen(false)
        }}
        maxLength={300}
        autoComplete="off"
        size={large ? 'lg' : 'md'}
        autoFocus
      />
    </form>
  )
}
