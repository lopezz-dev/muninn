import {
  Button,
  ColorDot,
  columnKinds,
  copyText,
  Dialog,
  IconButton,
  icons,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  notify,
  SheetContent,
} from '@muninn/ui'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, Link, useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { EmptyState, Page } from '../components/Page'
import { SelectMenu } from '../components/SelectMenu'
import { useMuninn } from '../lib/muninn'
import { boardQuery, projectQuery } from '../lib/queries'
import { archiveTask, completeTask, moveTask, reopenTask } from '../lib/task-actions'
import { useIsDesktop } from '../lib/use-media'
import { TaskBody } from './tarea/TaskBody'

const route = getRouteApi('/_app/projects/$projectId/tasks/$taskId')

/**
 * Detalle de una tarea (Tarea.dc.html y M-Tarea.dc.html). Una sola ruta con dos presentaciones: panel
 * lateral sobre el tablero en escritorio y pantalla completa en móvil. El tablero (`Tablero.tsx`) es
 * quien decide si se pinta debajo.
 */
export function TareaDetalle() {
  const { projectId, taskId } = route.useParams()
  const m = useMuninn()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const desktop = useIsDesktop()
  const { t } = useTranslation(['task', 'common'])
  const project = useQuery(projectQuery(m, projectId)).data
  const board = useQuery(boardQuery(m, projectId))
  const task = board.data?.tasks.find((x) => x.id === taskId)

  useEffect(() => {
    if (task) document.title = `${task.title} · Muninn`
  }, [task])

  const close = () => navigate({ to: '/projects/$projectId', params: { projectId } })

  if (!board.data) return null
  if (!task) {
    return desktop ? (
      <Dialog open onOpenChange={(o) => !o && close()}>
        <SheetContent title={t('detail.notFound')}>
          <Missing projectId={projectId} />
        </SheetContent>
      </Dialog>
    ) : (
      <Page>
        <Missing projectId={projectId} />
      </Page>
    )
  }

  const done = task.column.kind === 'done'
  const copyLink = async () => {
    const ok = await copyText(location.href)
    if (ok)
      notify.success(t('link.copied', { ns: 'common' }), { icon: 'link', description: task.title })
    else notify.error(t('link.copyFailed', { ns: 'common' }))
  }
  const archive = async () => {
    if (await archiveTask(m, qc, task)) close()
  }
  const toggleDone = () => (done ? reopenTask(m, qc, task) : completeTask(m, qc, task))

  const actions = (size?: 'lg') => (
    <>
      <IconButton
        aria-label={t('link.copy', { ns: 'common' })}
        icon={<icons.link />}
        size={size}
        onClick={copyLink}
      />
      <Menu>
        <MenuTrigger asChild>
          <IconButton aria-label={t('detail.moreActions')} icon={<icons.dots />} size={size} />
        </MenuTrigger>
        <MenuContent>
          <MenuItem icon={<icons.link />} onSelect={copyLink}>
            {t('link.copy', { ns: 'common' })}
          </MenuItem>
          <MenuItem icon={<icons.archive />} onSelect={archive}>
            {t('detail.archive')}
          </MenuItem>
        </MenuContent>
      </Menu>
    </>
  )

  if (desktop) {
    return (
      <Dialog open onOpenChange={(o) => !o && close()}>
        <SheetContent
          title={
            <span className="flex items-center gap-1.5">
              {project ? <ColorDot color={project.color} /> : null}
              {project?.name}
              <icons.chevronRight size={12} aria-hidden="true" />
              {task.column.name}
            </span>
          }
          toolbar={actions()}
          footer={
            <Button variant="primary" className="ml-auto h-9 px-4" onClick={toggleDone}>
              <icons.check size={14} weight="bold" />
              {done ? t('detail.reopen') : t('detail.complete')}
            </Button>
          }
        >
          <TaskBody task={task} board={board.data} />
        </SheetContent>
      </Dialog>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-center gap-2">
        <Button asChild variant="secondary" className="size-11 px-0">
          <Link
            to="/projects/$projectId"
            params={{ projectId }}
            aria-label={t('detail.backToBoard')}
          >
            <icons.chevronLeft size={18} />
          </Link>
        </Button>
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-fg-subtle">
          {project ? <ColorDot color={project.color} /> : null}
          <span className="truncate">{project?.name}</span>
        </span>
        {actions('lg')}
      </header>

      <TaskBody task={task} board={board.data} touch />

      {/* `glass-floating`: con el cristal puesto, `glass` dejaba leer el texto de debajo a través de la barra. */}
      <div className="glass-floating fixed inset-x-0 bottom-0 z-30 flex gap-2.5 border-t border-border-subtle px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+14px)]">
        <SelectMenu
          label={t('detail.moveTo')}
          buttonText={t('detail.moveToEllipsis')}
          large
          className="h-12 flex-1 justify-center text-md"
          value={task.columnId}
          options={board.data.columns.map((c) => ({
            value: c.id,
            label: c.name,
            dot: columnKinds[c.kind],
          }))}
          onChange={(columnId) => {
            if (columnId !== task.columnId) {
              void moveTask(m, qc, { projectId, taskId: task.id, columnId })
            }
          }}
        />
        <Button
          variant="primary"
          size="lg"
          className="h-12 flex-[1.3] text-md"
          onClick={toggleDone}
        >
          <icons.check size={16} weight="bold" />
          {done ? t('detail.reopen') : t('detail.complete')}
        </Button>
      </div>
    </div>
  )
}

function Missing({ projectId }: { projectId: string }) {
  const { t } = useTranslation('task')
  return (
    <EmptyState
      icon="notes"
      title={t('detail.notFoundTitle')}
      actions={
        <Button asChild variant="primary">
          <Link to="/projects/$projectId" params={{ projectId }}>
            {t('detail.backToBoard')}
          </Link>
        </Button>
      }
    >
      {t('detail.notFoundHint')}
    </EmptyState>
  )
}
