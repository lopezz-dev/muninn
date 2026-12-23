// @vitest-environment jsdom
import './setup-dom'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  Avatar,
  Button,
  Checkbox,
  Chip,
  cn,
  Dialog,
  DialogContent,
  DialogTrigger,
  IconButton,
  icons,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ProgressBar,
  SegmentedControl,
  SheetContent,
  Switch,
  TextField,
} from '../src'

describe('cn', () => {
  it('conoce los tokens propios de Muninn', () => {
    expect(cn('rounded-lg', 'rounded-full')).toBe('rounded-full')
    expect(cn('shadow-drag', 'shadow-popover')).toBe('shadow-popover')
    expect(cn('bg-surface', 'bg-accent')).toBe('bg-accent')
  })

  it('no confunde tamaño de texto con color de texto', () => {
    expect(cn('text-sm', 'text-fg-muted')).toBe('text-sm text-fg-muted')
    expect(cn('text-2xs', 'text-md')).toBe('text-md')
    expect(cn('text-3xl', 'text-4xl')).toBe('text-4xl')
  })
})

describe('Button', () => {
  it('es type="button" por defecto (no envía formularios sin querer)', () => {
    render(<Button>Guardar</Button>)
    expect(screen.getByRole('button', { name: 'Guardar' })).toHaveAttribute('type', 'button')
  })

  it('asChild renderiza el enlace con estilo de botón', () => {
    render(
      <Button asChild variant="primary">
        <a href="/tablero">Abrir</a>
      </Button>,
    )
    const link = screen.getByRole('link', { name: 'Abrir' })
    expect(link).toHaveClass('bg-accent')
    expect(link).not.toHaveAttribute('type')
  })

  it('IconButton expone su aria-label', () => {
    render(<IconButton aria-label="Buscar" icon={<icons.search />} />)
    expect(screen.getByRole('button', { name: 'Buscar' })).toBeInTheDocument()
  })
})

describe('controles', () => {
  it('Switch alterna y comunica su estado', async () => {
    function Demo() {
      const [on, setOn] = useState(false)
      return <Switch aria-label="Cristal" checked={on} onCheckedChange={setOn} />
    }
    render(<Demo />)
    const sw = screen.getByRole('switch', { name: 'Cristal' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(sw)
    expect(sw).toHaveAttribute('aria-checked', 'true')
  })

  it('Checkbox llama a onCheckedChange', async () => {
    const onChange = vi.fn()
    render(<Checkbox aria-label="Completar" checked={false} onCheckedChange={onChange} />)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Completar' }))
    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('SegmentedControl nunca queda sin selección', async () => {
    const onChange = vi.fn()
    render(
      <SegmentedControl
        aria-label="Vista"
        value="board"
        onValueChange={onChange}
        options={[
          { value: 'board', label: 'Tablero' },
          { value: 'list', label: 'Lista' },
        ]}
      />,
    )
    await userEvent.click(screen.getByRole('radio', { name: 'Tablero' }))
    expect(onChange).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('radio', { name: 'Lista' }))
    expect(onChange).toHaveBeenCalledWith('list')
  })

  it('TextField asocia etiqueta, ayuda y error', () => {
    const { rerender } = render(<TextField label="Concepto" hint="Lo que verás en la lista" />)
    const input = screen.getByLabelText('Concepto')
    expect(input).toHaveAccessibleDescription('Lo que verás en la lista')
    rerender(<TextField label="Concepto" error="Obligatorio" />)
    expect(screen.getByLabelText('Concepto')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Concepto')).toHaveAccessibleDescription('Obligatorio')
  })
})

describe('display', () => {
  it('ProgressBar expone el porcentaje', () => {
    render(<ProgressBar label="Subtareas" value={0.6} />)
    expect(screen.getByRole('progressbar', { name: 'Subtareas' })).toHaveAttribute(
      'aria-valuenow',
      '60',
    )
  })

  it('Chip pinta el color del proyecto', () => {
    const { container } = render(<Chip dot="violet">HuginnDB</Chip>)
    const dot = container.querySelector<HTMLElement>('[aria-hidden="true"]')
    // jsdom normaliza #9C7CF4 a rgb().
    expect(dot?.style.background).toContain('rgb(156, 124, 244)')
  })
})

describe('overlays', () => {
  it('Dialog se abre, tiene nombre accesible y se cierra con Escape', async () => {
    render(
      <Dialog>
        <DialogTrigger asChild>
          <Button>Nuevo proyecto</Button>
        </DialogTrigger>
        <DialogContent title="Nuevo proyecto" description="Empieza con el tablero por defecto">
          <TextField label="Nombre" />
        </DialogContent>
      </Dialog>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Nuevo proyecto' }))
    expect(screen.getByRole('dialog', { name: 'Nuevo proyecto' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('Dialog bare conserva el nombre accesible sin cabecera visible ni botón de cerrar', async () => {
    render(
      <Dialog defaultOpen>
        <DialogContent title="Buscar o preguntar" bare size="lg">
          <input aria-label="Buscar" />
        </DialogContent>
      </Dialog>,
    )
    const dialog = screen.getByRole('dialog', { name: 'Buscar o preguntar' })
    expect(dialog.style.width).toContain('660px')
    expect(screen.getByText('Buscar o preguntar')).toHaveClass('sr-only')
    expect(screen.queryByRole('button', { name: 'Cerrar' })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  describe('hoja inferior: arrastrar el asa', () => {
    // jsdom no trae `PointerEvent`: sin él, `fireEvent` crea un `Event` sin `clientY`.
    if (!('PointerEvent' in window)) {
      Object.assign(window, { PointerEvent: class extends MouseEvent {} })
    }
    const drag = (dy: number) => {
      const handle = document.querySelector('[data-sheet-handle]') as HTMLElement
      fireEvent.pointerDown(handle, { clientY: 100, pointerId: 1 })
      fireEvent.pointerMove(handle, { clientY: 100 + dy, pointerId: 1 })
      fireEvent.pointerUp(handle, { clientY: 100 + dy, pointerId: 1 })
    }
    const Hoja = (props: { onDragClose?: () => void; onOpenChange?: (o: boolean) => void }) => {
      const [open, setOpen] = useState(true)
      return (
        <Dialog
          open={open}
          onOpenChange={(o) => {
            props.onOpenChange?.(o)
            setOpen(o)
          }}
        >
          <SheetContent side="bottom" title="Nuevo movimiento" onDragClose={props.onDragClose}>
            <p>Formulario</p>
          </SheetContent>
        </Dialog>
      )
    }

    it('cierra sin `onDragClose`, como la X, si baja lo bastante', () => {
      const onOpenChange = vi.fn()
      render(<Hoja onOpenChange={onOpenChange} />)
      drag(40)
      expect(screen.getByRole('dialog', { name: 'Nuevo movimiento' })).toBeInTheDocument()
      drag(200)
      expect(onOpenChange).toHaveBeenCalledWith(false)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('con `onDragClose`, llama a ese en lugar de cerrar', () => {
      const onDragClose = vi.fn()
      render(<Hoja onDragClose={onDragClose} />)
      drag(200)
      expect(onDragClose).toHaveBeenCalledOnce()
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('el panel lateral no tiene asa', () => {
      render(
        <Dialog defaultOpen>
          <SheetContent title="Detalle">x</SheetContent>
        </Dialog>,
      )
      expect(document.querySelector('[data-sheet-handle]')).toBeNull()
    })
  })

  it('Menu y Popover llevan el asa de la hoja del teléfono, que cierra solo la capa de arriba', async () => {
    render(
      <Dialog defaultOpen>
        <SheetContent title="Formulario" side="bottom">
          <Menu>
            <MenuTrigger>Prioridad: Alta</MenuTrigger>
            <MenuContent title="Prioridad">
              <MenuItem>Alta</MenuItem>
            </MenuContent>
          </Menu>
        </SheetContent>
      </Dialog>,
    )
    screen.getByRole('button', { name: 'Prioridad: Alta' }).focus()
    await userEvent.keyboard('{Enter}')
    const menu = screen.getByRole('menu')
    expect(menu).toHaveAttribute('data-floating-sheet')
    expect(menu).toHaveTextContent('Prioridad')
    const handle = menu.querySelector('[data-sheet-handle]') as HTMLElement
    fireEvent.pointerDown(handle, { clientY: 100 })
    fireEvent.pointerMove(handle, { clientY: 260 })
    expect(menu.style.translate).toBe('0 160px')
    fireEvent.pointerUp(handle, { clientY: 260 })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('un Popover anclado no se convierte en hoja', () => {
    render(
      <>
        <Popover open>
          <PopoverTrigger>Abrir</PopoverTrigger>
          <PopoverContent aria-label="Normal">a</PopoverContent>
        </Popover>
        <Popover open>
          <PopoverTrigger>Abrir</PopoverTrigger>
          <PopoverContent anchored aria-label="Anclado">
            b
          </PopoverContent>
        </Popover>
      </>,
    )
    expect(screen.getByLabelText('Normal')).toHaveAttribute('data-floating-sheet')
    const anchored = screen.getByLabelText('Anclado')
    expect(anchored).not.toHaveAttribute('data-floating-sheet')
    expect(anchored.querySelector('[data-sheet-handle]')).toBeNull()
  })

  it('Menu se abre con teclado y ejecuta la acción', async () => {
    const onArchive = vi.fn()
    render(
      <Menu>
        <MenuTrigger asChild>
          <IconButton aria-label="Más acciones" icon={<icons.dots />} />
        </MenuTrigger>
        <MenuContent>
          <MenuItem onSelect={onArchive} shortcut="E">
            Archivar
          </MenuItem>
        </MenuContent>
      </Menu>,
    )
    screen.getByRole('button', { name: 'Más acciones' }).focus()
    await userEvent.keyboard('{Enter}')
    await userEvent.click(screen.getByRole('menuitem', { name: /Archivar/ }))
    expect(onArchive).toHaveBeenCalled()
  })
})

describe('Avatar', () => {
  it('saca las iniciales del nombre o de la parte local del correo', () => {
    const { rerender } = render(<Avatar name="Alex López" />)
    expect(screen.getByRole('img', { name: 'Alex López' })).toHaveTextContent('AL')
    rerender(<Avatar name="alex.lopez@gmail.com" />)
    expect(screen.getByRole('img', { name: 'alex.lopez@gmail.com' })).toHaveTextContent('AL')
  })

  it('con foto usa la imagen con el nombre como texto alternativo', () => {
    render(<Avatar name="Alex" src="https://example.com/a.png" />)
    expect(screen.getByRole('img', { name: 'Alex' }).tagName).toBe('IMG')
  })
})
