import type { OverviewReport } from '@muninn/core'
import { Button, Checkbox, ColorDot, cn, Icon, ProgressBar } from '@muninn/ui'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../components/Page'
import { DueDate } from '../../components/task-meta'
import { clock, weekdayShort } from '../../lib/dates'
import { useMuninn } from '../../lib/muninn'
import { completeTask, reopenTask } from '../../lib/task-actions'
import { useShell } from '../../shell/shell-context'
import { Block, ListBlock, smallRow } from './Block'
import type { HomeSize, PlacedBlock } from './layout'

type Task = OverviewReport['dueToday'][number]

interface Props {
  data: OverviewReport
  block: PlacedBlock
  size: HomeSize
}

const colorOf = (data: OverviewReport, task: Task) =>
  data.projects.find((p) => p.id === task.projectId)?.color ?? 'gray'

/** Fila de tarea: casilla para completar, título (enlace al detalle), proyecto y fecha. */
function TaskRow({
  task,
  color,
  today,
  done,
}: {
  task: Task
  color: string
  today: string
  /** Ya hecha hoy: tachada, y la casilla la reabre. */
  done?: boolean
}) {
  const { t } = useTranslation('home')
  const m = useMuninn()
  const qc = useQueryClient()
  const [pending, setPending] = useState(false)
  const toggle = async () => {
    setPending(true)
    await (done ? reopenTask(m, qc, task) : completeTask(m, qc, task))
    setPending(false)
  }
  const checked = Boolean(done) !== pending
  return (
    <li className="flex h-[47px] items-center gap-3 border-t border-border-subtle px-3.5 hover:bg-surface-hover/60">
      <Checkbox
        checked={checked}
        disabled={pending}
        onCheckedChange={toggle}
        aria-label={t(done ? 'row.reopen' : 'row.complete', { title: task.title })}
        touch
        size="lg"
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <Link
          to="/projects/$projectId/tasks/$taskId"
          params={{ projectId: task.projectId, taskId: task.id }}
          className={cn('truncate text-base', checked ? 'text-fg-subtle line-through' : 'text-fg')}
        >
          {task.title}
        </Link>
        <span className="flex items-center gap-1.5 text-xs text-fg-subtle">
          <ColorDot color={color} />
          <span className="truncate">{task.projectName}</span>
        </span>
      </span>
      <span className="shrink-0 text-xs text-fg-subtle">
        {done && task.completedAt ? (
          t('row.doneAt', { time: clock(task.completedAt) })
        ) : task.dueDate ? (
          <DueDate due={task.dueDate} today={today} />
        ) : null}
      </span>
    </li>
  )
}

/** Fila corta: color del proyecto, título y fecha. */
function SmallTaskRow({ task, color, today }: { task: Task; color: string; today: string }) {
  return (
    <li className={smallRow}>
      <ColorDot color={color} />
      <Link
        to="/projects/$projectId/tasks/$taskId"
        params={{ projectId: task.projectId, taskId: task.id }}
        className="min-w-0 flex-1 truncate"
      >
        {task.title}
      </Link>
      {task.dueDate ? (
        <DueDate due={task.dueDate} today={today} className="shrink-0 text-xs" />
      ) : null}
    </li>
  )
}

/** Vence esta semana y no está en curso: lo que está en curso ya sale en su bloque. */
function upcomingOf(data: OverviewReport) {
  const started = new Set(data.inProgress.map((task) => task.id))
  return data.upcoming.filter((task) => !started.has(task.id))
}

export function MyTasks({ data, block }: Props) {
  const { t } = useTranslation('home')
  const next = upcomingOf(data)[0] ?? data.upcoming[0]
  const row = (task: Task, done?: boolean) => (
    <TaskRow key={task.id} task={task} color={colorOf(data, task)} today={data.today} done={done} />
  )
  return (
    <ListBlock
      title={t('myTasks.title')}
      target={{ to: '/projects' }}
      actionLabel={t('myTasks.boards')}
      rows={block.rows}
      items={[
        ...[...data.overdue, ...data.dueToday].map((task) => row(task)),
        ...data.completedTodayTasks.map((task) => row(task, true)),
      ]}
      empty={
        <span className="flex flex-col gap-1">
          <span className="flex items-center gap-2 text-base font-medium text-fg">
            <Icon name="check" size={16} className="text-success" />
            {t('clear.title')}
          </span>
          {next ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0">{t('clear.next')}:</span>
              <Link
                to="/projects/$projectId/tasks/$taskId"
                params={{ projectId: next.projectId, taskId: next.id }}
                className="truncate text-fg hover:underline"
              >
                {next.title}
              </Link>
              {next.dueDate ? (
                <DueDate due={next.dueDate} today={data.today} className="shrink-0" />
              ) : null}
            </span>
          ) : (
            t('clear.noDates')
          )}
        </span>
      }
    />
  )
}

export function InProgress({ data, block, size }: Props) {
  const { t } = useTranslation('home')
  const Row = size === 'phone' ? TaskRow : SmallTaskRow
  return (
    <ListBlock
      title={t('inProgress.title')}
      target={{ to: '/projects' }}
      rows={block.rows}
      items={data.inProgress.map((task) => (
        <Row key={task.id} task={task} color={colorOf(data, task)} today={data.today} />
      ))}
      empty={t('inProgress.empty')}
    />
  )
}

export function Upcoming({ data, block }: Props) {
  const { t } = useTranslation('home')
  return (
    <ListBlock
      title={t('upcoming.title')}
      target={{ to: '/projects' }}
      rows={block.rows}
      items={upcomingOf(data).map((task) => (
        <SmallTaskRow key={task.id} task={task} color={colorOf(data, task)} today={data.today} />
      ))}
      empty={data.upcoming.length ? t('upcoming.allInProgress') : t('upcoming.empty')}
    />
  )
}

export function Projects({ data, block }: Props) {
  const { t } = useTranslation('home')
  return (
    <ListBlock
      title={t('projects.title')}
      target={{ to: '/projects' }}
      actionLabel={t('projects.all')}
      seeAllLabel={t('block.seeAllM', { count: data.projects.length })}
      rows={block.rows}
      items={data.projects.map((p) => {
        const total = p.open + p.done
        return (
          <li key={p.id} className="flex h-11 flex-col justify-center px-3.5">
            <Link
              to="/projects/$projectId"
              params={{ projectId: p.id }}
              className="flex flex-col gap-1.5 rounded-sm"
            >
              <span className="flex items-center gap-2 text-sm">
                <span className="truncate">{p.name}</span>
                <span className="ml-auto shrink-0 text-xs text-fg-subtle tabular">
                  {total ? `${p.done}/${total}` : t('projects.noTasks')}
                </span>
              </span>
              <ProgressBar
                value={total ? p.done / total : 0}
                color={p.color}
                label={t('projects.progressLabel', { name: p.name })}
              />
            </Link>
          </li>
        )
      })}
      empty={null}
    />
  )
}

export function Week({ data }: Props) {
  const { t } = useTranslation('home')
  const week = data.completedByDay
  const max = Math.max(1, ...week.map((d) => d.count))
  return (
    <Block
      title={t('week.title')}
      note={t('week.done', { count: week.reduce((n, d) => n + d.count, 0) })}
    >
      <div
        role="img"
        aria-label={t('week.chart', {
          days: week.map((d) => `${weekdayShort(d.date)} ${d.count}`).join(', '),
        })}
        className="grid min-h-[96px] flex-1 grid-cols-7 gap-1.5 px-3.5 pt-1 pb-3"
      >
        {week.map((d, i) => {
          const isToday = i === week.length - 1
          return (
            <div key={d.date} className="flex min-w-0 flex-col items-center gap-1">
              <div className="flex min-h-0 w-full flex-1 items-end">
                <div
                  title={t('week.bar', { count: d.count })}
                  className={cn(
                    'min-h-1 w-full rounded-xs',
                    isToday ? 'bg-accent' : 'bg-border-strong',
                  )}
                  style={{ height: `${(d.count / max) * 100}%` }}
                />
              </div>
              <span
                className={cn('text-2xs', isToday ? 'font-semibold text-fg' : 'text-fg-subtle')}
              >
                {isToday ? t('dates.today', { ns: 'common' }) : weekdayShort(d.date)}
              </span>
            </div>
          )
        })}
      </div>
    </Block>
  )
}

/** Con `tasks` activo y nada que enseñar: el primer proyecto o la primera tarea. */
export function Start({ data }: Props) {
  const { t } = useTranslation(['home', 'common'])
  const shell = useShell()
  const noProjects = data.projects.length === 0
  return (
    <EmptyState
      icon={noProjects ? 'projects' : 'check'}
      title={t(noProjects ? 'empty.projectsTitle' : 'empty.tasksTitle')}
      className="h-full justify-center"
      actions={
        <Button
          variant="primary"
          onClick={() => (noProjects ? shell.openNewProject() : shell.openNewTask())}
        >
          <Icon name="plus" />
          {noProjects ? t('shell.newProject', { ns: 'common' }) : t('newTask')}
        </Button>
      }
    >
      {t(noProjects ? 'empty.projects' : 'empty.tasks')}
    </EmptyState>
  )
}
