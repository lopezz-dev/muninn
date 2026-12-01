import type { TaskWithColumn } from '@muninn/core'
import { Button, cn, DateField, Dialog, IconButton, icons, SheetContent } from '@muninn/ui'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { filterTasks } from '../../lib/board-filter'
import {
  dayLong,
  dayShort,
  isOverdue,
  monthGrid,
  monthTitle,
  quickDates,
  shiftMonth,
  tasksByDay,
  undatedTasks,
  weekDays,
} from '../../lib/calendar'
import { addDays } from '../../lib/dates'
import { useMuninn } from '../../lib/muninn'
import { completeTask, setDueDate } from '../../lib/task-actions'
import { useShell } from '../../shell/shell-context'
import type { CalendarProps } from './BoardCalendar'
import { CompactBody, OverdueToggle } from './CalendarParts'
import { ColumnDot, columnDot } from './Column'
import { SwipeToComplete } from './SwipeToComplete'

const LONG_PRESS_MS = 500

/**
 * Mantener pulsado (con el dedo) abre «Cambiar fecha». El clic que llega al levantar el dedo no abre la tarea, y
 * moverse más de 10 px (scroll o deslizar para completar) lo cancela.
 */
function useLongPress(onLong: () => void, disabled: boolean) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const start = useRef<{ x: number; y: number } | null>(null)
  const fired = useRef(false)
  const cancel = () => {
    clearTimeout(timer.current)
    start.current = null
  }
  return {
    onPointerDown: (e: React.PointerEvent) => {
      fired.current = false
      if (disabled || e.pointerType !== 'touch') return
      start.current = { x: e.clientX, y: e.clientY }
      timer.current = setTimeout(() => {
        fired.current = true
        navigator.vibrate?.(10)
        onLong()
      }, LONG_PRESS_MS)
    },
    onPointerMove: (e: React.PointerEvent) => {
      const s = start.current
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 10) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // Android abre su menú contextual con la pulsación larga.
    onContextMenu: (e: React.MouseEvent) => {
      if (!disabled) e.preventDefault()
    },
    onClick: (e: React.MouseEvent) => {
      if (fired.current) e.preventDefault()
      fired.current = false
    },
  }
}

/** Tarea del día: la tarjeta del tablero (desliza para completar, mantén pulsado para cambiar la fecha). */
function DayTask({
  task,
  today,
  projectId,
  progress,
  canWrite,
  onDate,
}: {
  task: TaskWithColumn
  today: string
  projectId: string
  progress?: { done: number; total: number }
  canWrite: boolean
  onDate: () => void
}) {
  const m = useMuninn()
  const qc = useQueryClient()
  const press = useLongPress(onDate, !canWrite)
  const { t } = useTranslation('board')
  return (
    <SwipeToComplete
      disabled={!canWrite}
      onComplete={() => {
        if (task.column.kind !== 'done') void completeTask(m, qc, task)
      }}
    >
      {/* Una sola tarjeta: el enlace ocupa casi todo y el botón de la fecha va dentro, a la derecha. */}
      <div className="flex items-stretch rounded-md border border-border bg-surface-raised transition-colors hover:border-border-strong">
        <Link
          to="/projects/$projectId/tasks/$taskId"
          params={{ projectId, taskId: task.id }}
          data-task-id={task.id}
          draggable={false}
          {...press}
          className="flex min-w-0 flex-1 touch-pan-y flex-col gap-2 rounded-md py-3 pl-3.5 text-fg no-underline outline-none select-none [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-accent"
        >
          <CompactBody task={task} progress={progress} today={today} large />
        </Link>
        {canWrite ? (
          <IconButton
            aria-label={t('calendar.changeDateOf', { title: task.title })}
            icon={<icons.calendar size={18} />}
            size="lg"
            className="m-1 self-center text-fg-subtle"
            onClick={onDate}
          />
        ) : null}
      </div>
    </SwipeToComplete>
  )
}

/** Hoja «Cambiar fecha»: atajos, el selector del sistema (ADR-0049) y «Quitar fecha». */
function DateSheet({
  task,
  today,
  onClose,
}: {
  task: TaskWithColumn | null
  today: string
  onClose: () => void
}) {
  const m = useMuninn()
  const qc = useQueryClient()
  const { t } = useTranslation('board')
  const pick = (date: string | null) => {
    if (task) void setDueDate(m, qc, task, date)
    onClose()
  }
  return (
    <Dialog open={task !== null} onOpenChange={(o) => (o ? null : onClose())}>
      <SheetContent side="bottom" title={t('calendar.changeDate')}>
        {task ? (
          <div className="flex flex-col gap-1 pb-2">
            <p className="mb-2 text-md text-fg-muted">
              {task.title}
              {task.dueDate
                ? ` · ${t('calendar.dueOnLower', { date: dayShort(task.dueDate) })}`
                : ` · ${t('calendar.noDateLower')}`}
            </p>
            {quickDates(today).map((q) => {
              const current = task.dueDate === q.date
              return (
                <button
                  key={q.label}
                  type="button"
                  aria-pressed={current}
                  onClick={() => pick(q.date)}
                  className={cn(
                    '-mx-3 flex h-14 cursor-pointer items-center gap-3.5 rounded-lg px-3 text-left text-md font-medium hover:bg-surface-hover',
                    current ? 'text-accent' : 'text-fg',
                  )}
                >
                  <icons.calendar
                    size={20}
                    aria-hidden="true"
                    className={current ? '' : 'text-fg-subtle'}
                  />
                  {q.label}
                  <span className="ml-auto text-sm font-normal text-fg-subtle">
                    {dayShort(q.date)}
                  </span>
                  {current ? (
                    <icons.check size={18} aria-label={t('calendar.currentDate')} />
                  ) : null}
                </button>
              )
            })}
            <DateField
              label={t('calendar.otherDate')}
              size="lg"
              value={task.dueDate ?? ''}
              today={today}
              onChange={(iso) => pick(iso || null)}
              className="mt-2"
            />
            {task.dueDate ? (
              <Button size="lg" className="mt-3" onClick={() => pick(null)}>
                {t('calendar.removeDate')}
              </Button>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Dialog>
  )
}

/**
 * Calendario del móvil (ADR-0068): mes compacto con puntos y, debajo, las tareas del día elegido. Sin arrastre:
 * la fecha se cambia con la hoja «Cambiar fecha» (mantener pulsado o el botón del calendario).
 */
export function CalendarMobile({
  projectId,
  board,
  today,
  filter,
  onFilterChange,
  folded,
  onFoldedChange,
}: CalendarProps) {
  const shell = useShell()
  const { t } = useTranslation(['board', 'common'])
  // Sin red también se cambian fechas: van a la cola sin conexión (ADR-0034, que reemplaza aquí a ADR-0068).
  // Se queda el interruptor por si otra vista necesita el calendario de solo lectura.
  const canWrite = true
  const [month, setMonth] = useState(today.slice(0, 7))
  const [sel, setSel] = useState(today)
  const [dateTask, setDateTask] = useState<TaskWithColumn | null>(null)
  const [undatedOpen, setUndatedOpen] = useState(false)
  // Plegado (lo normal): la semana del día elegido arriba y su lista a la vista. «Ver el mes» lo despliega, y
  // se recuerda con la vista (`folded`, de `lib/board-view.ts`).

  const visible = useMemo(
    () => filterTasks(board.tasks, filter, today),
    [board.tasks, filter, today],
  )
  const byDay = useMemo(() => tasksByDay(visible, board.columns), [visible, board.columns])
  const allByDay = useMemo(
    () => tasksByDay(board.tasks, board.columns),
    [board.tasks, board.columns],
  )
  const undated = useMemo(() => undatedTasks(visible), [visible])
  const overdue = useMemo(
    () => board.tasks.filter((x) => isOverdue(x, today)).length,
    [board.tasks, today],
  )
  const week = weekDays(sel)
  const days = folded ? week : monthGrid(month)
  const title = monthTitle(folded ? sel.slice(0, 7) : month)
  const list = byDay[sel] ?? []
  const total = allByDay[sel]?.length ?? 0

  const choose = (iso: string) => {
    setSel(iso)
    if (!iso.startsWith(month)) setMonth(iso.slice(0, 7))
  }
  // Las flechas pasan de mes o, con el mes plegado, de semana.
  const shift = (n: number) => {
    if (folded) choose(addDays(sel, 7 * n))
    else setMonth((mo) => shiftMonth(mo, n))
  }

  return (
    <div className="flex flex-col gap-4">
      <section aria-label={title} className="flex flex-col gap-1">
        <div className="flex items-center gap-1">
          <h2 aria-live="polite" className="flex-1 text-lg font-semibold tracking-tight">
            {title}
          </h2>
          <Button size="sm" className="h-9 rounded-full px-3.5" onClick={() => choose(today)}>
            {t('dates.today', { ns: 'common' })}
          </Button>
          <IconButton
            aria-label={folded ? t('calendar.prevWeek') : t('calendar.prevMonth')}
            icon={<icons.chevronLeft size={18} />}
            size="lg"
            onClick={() => shift(-1)}
          />
          <IconButton
            aria-label={folded ? t('calendar.nextWeek') : t('calendar.nextMonth')}
            icon={<icons.chevronRight size={18} />}
            size="lg"
            onClick={() => shift(1)}
          />
        </div>
        <div
          aria-hidden="true"
          className="grid grid-cols-7 text-center text-[11.5px] font-semibold tracking-wider text-fg-subtle"
        >
          {t('calendar.weekdaysNarrow')
            .split('')
            .map((w, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: las siete letras fijas de la semana (en inglés se repiten)
              <span key={i}>{w}</span>
            ))}
        </div>
        <div className="grid grid-cols-7">
          {days.map((iso) => {
            const tasks = byDay[iso] ?? []
            const isToday = iso === today
            const selected = iso === sel
            return (
              <button
                key={iso}
                type="button"
                aria-pressed={selected}
                aria-label={
                  tasks.length
                    ? t('calendar.dayWithTasks', { day: dayLong(iso), count: tasks.length })
                    : dayLong(iso)
                }
                onClick={() => choose(iso)}
                className={cn(
                  'flex h-11 cursor-pointer flex-col items-center justify-center gap-1 rounded-full text-sm tabular transition-colors',
                  selected
                    ? isToday
                      ? 'bg-accent font-bold text-accent-fg'
                      : 'bg-surface-hover font-bold text-fg'
                    : isToday
                      ? 'font-bold text-accent'
                      : folded || iso.startsWith(month)
                        ? 'font-medium text-fg'
                        : 'font-medium text-fg-subtle',
                )}
              >
                {Number(iso.slice(8))}
                <span className="flex h-[5px] gap-[3px]">
                  {tasks.slice(0, 3).map((task) => {
                    // Hoy elegido y vencidas mandan sobre el color de la columna.
                    const plain = !(selected && isToday) && !isOverdue(task, today)
                    const dot = columnDot(task.column)
                    return (
                      <span
                        key={task.id}
                        className={cn(
                          'size-[5px] rounded-full',
                          selected && isToday
                            ? 'bg-accent-fg'
                            : isOverdue(task, today)
                              ? 'bg-danger'
                              : dot.className,
                        )}
                        style={plain ? dot.style : undefined}
                      />
                    )
                  })}
                </span>
              </button>
            )
          })}
        </div>
        <button
          type="button"
          aria-expanded={!folded}
          onClick={() => onFoldedChange(!folded)}
          className="mx-auto flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium text-fg-subtle hover:text-fg"
        >
          <icons.chevronDown
            size={13}
            aria-hidden="true"
            className={cn('transition-transform', !folded && 'rotate-180')}
          />
          {folded ? t('calendar.showMonth') : t('calendar.onlyThisWeek')}
        </button>
      </section>

      {undated.length > 0 || overdue > 0 ? (
        <div className="-mt-2 flex gap-2 overflow-x-auto">
          {undated.length > 0 ? (
            <button
              type="button"
              onClick={() => setUndatedOpen(true)}
              className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border px-3 text-sm font-medium whitespace-nowrap text-fg-muted"
            >
              <icons.calendar size={15} aria-hidden="true" />
              {t('calendar.undatedCount', { count: undated.length })}
            </button>
          ) : null}
          <OverdueToggle count={overdue} filter={filter} onFilterChange={onFilterChange} touch />
        </div>
      ) : null}

      <section aria-label={dayLong(sel)} className="flex flex-col gap-3">
        <h3 className="flex items-baseline gap-2 text-md font-semibold">
          {dayLong(sel)}
          {sel === today ? ` · ${t('dates.today', { ns: 'common' })}` : ''}
          <span className="text-sm font-normal text-fg-subtle">
            {list.length === 0 ? '' : t('calendar.tasks', { count: list.length })}
          </span>
        </h3>
        {list.map((task) => (
          <DayTask
            key={task.id}
            task={task}
            today={today}
            projectId={projectId}
            progress={board.counts[task.id]}
            canWrite={canWrite}
            onDate={() => setDateTask(task)}
          />
        ))}
        {list.length === 0 ? (
          <p className="text-sm text-fg-faint">
            {board.tasks.length === 0
              ? t('calendar.noTasksYet')
              : total > 0
                ? t('calendar.dayNoMatch')
                : t('calendar.dayEmpty')}
          </p>
        ) : null}
        {canWrite ? (
          <button
            type="button"
            onClick={() => shell.openNewTask({ projectId, dueDate: sel })}
            className="flex h-13 cursor-pointer items-center gap-2.5 rounded-md border border-dashed border-border-strong px-4 text-md font-medium text-fg-muted"
          >
            <icons.plus size={18} aria-hidden="true" />
            {t('calendar.addOn', { date: dayShort(sel) })}
          </button>
        ) : null}
        {list.length > 0 && canWrite ? (
          <p className="text-center text-xs text-fg-subtle">{t('calendar.mobileHint')}</p>
        ) : null}
      </section>

      <Dialog open={undatedOpen} onOpenChange={setUndatedOpen}>
        <SheetContent
          side="bottom"
          title={t('calendar.undatedCount', { count: undated.length })}
          footer={
            canWrite ? (
              <Button
                size="lg"
                className="flex-1"
                onClick={() => {
                  setUndatedOpen(false)
                  shell.openNewTask({ projectId })
                }}
              >
                <icons.plus size={16} aria-hidden="true" />
                {t('calendar.addUndated')}
              </Button>
            ) : undefined
          }
        >
          <ul className="flex flex-col gap-2 pb-2">
            {undated.map((task) => (
              <li
                key={task.id}
                className="flex items-center gap-2.5 rounded-lg border border-border bg-surface-raised py-2 pr-2 pl-3.5"
              >
                <ColumnDot column={task.column} />
                <Link
                  to="/projects/$projectId/tasks/$taskId"
                  params={{ projectId, taskId: task.id }}
                  onClick={() => setUndatedOpen(false)}
                  className="min-w-0 flex-1 text-md text-fg no-underline"
                >
                  {task.title}
                </Link>
                {canWrite ? (
                  <Button
                    size="lg"
                    aria-label={t('calendar.setDateOf', { title: task.title })}
                    onClick={() => {
                      setUndatedOpen(false)
                      setDateTask(task)
                    }}
                  >
                    <icons.calendar size={16} aria-hidden="true" />
                    {t('calendar.date')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {undated.length === 0 ? (
            <p className="text-sm text-fg-faint">{t('calendar.allDated')}</p>
          ) : null}
        </SheetContent>
      </Dialog>

      <DateSheet task={dateTask} today={today} onClose={() => setDateTask(null)} />
    </div>
  )
}
