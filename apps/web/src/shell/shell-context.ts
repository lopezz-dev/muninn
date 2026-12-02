import type { Project } from '@muninn/core'
import { createContext, useContext } from 'react'

/** Dónde empieza una tarea nueva si se abre el diálogo desde un tablero o una columna. */
export interface NewTaskPreset {
  projectId?: string
  columnId?: string
  /** Título y descripción ya escritos (p. ej. «Crear tarea» desde una noticia). */
  title?: string
  description?: string
  /** Fecha de vencimiento ya puesta (`AAAA-MM-DD`): «Añadir» en un día del calendario. */
  dueDate?: string
}

/** Acciones globales del shell que cualquier pantalla puede disparar. */
export interface ShellApi {
  /** Abre el buscador ⌘K, opcionalmente con texto. */
  openPalette: (query?: string) => void
  openNewProject: () => void
  /** Editar nombre, descripción, color e imagen de un proyecto (o archivarlo). */
  openEditProject: (project: Project) => void
  openNewTask: (preset?: NewTaskPreset) => void
  /** El Asistente, con una pregunta ya hecha si viene del buscador: hoja en el teléfono, pantalla en el ordenador. */
  openAssistant: (question?: string) => void
}

export const ShellContext = createContext<ShellApi>({
  openPalette: () => {},
  openNewProject: () => {},
  openEditProject: () => {},
  openNewTask: () => {},
  openAssistant: () => {},
})

export const useShell = () => useContext(ShellContext)

/** macOS e iOS usan ⌘; el resto, Ctrl. */
export const isApple =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.userAgent)

export const PALETTE_SHORTCUT = isApple ? '⌘K' : 'Ctrl K'

/** Menú de tu cuenta al pie de la barra lateral (ADR-0072). No choca con ⌘K ni con los atajos del tablero. */
export const USER_MENU_SHORTCUT = isApple ? '⌘⇧U' : 'Ctrl ⇧ U'
