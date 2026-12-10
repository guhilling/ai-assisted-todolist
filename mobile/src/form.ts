import type { BoardTask } from './api'
import type { SharedLink } from './incoming'
import type { PickedFile } from './upload'

/**
 * The form over the board: adding a task, or editing one (#735) -- what the app, its files and its
 * shares each read and change of it.
 */
export type Form = {
  task?: BoardTask
  failure?: string
  /** Files picked while adding a task, attached once it exists (#274). */
  pending?: PickedFile[]
  /** The description a share brought, to add a task with (#355). */
  description?: string
  /** The files a share brought, all of them, forgotten once the form closes (#355). */
  shared?: PickedFile[]
  /** The links a share brought, added once the task exists (#414). */
  links?: SharedLink[]
  /**
   * Which share this is, counted: the form's key, so that a share opened straight after another
   * one closes is a new form, not the last one's with its text (#355).
   */
  share?: number
  /** Which add form this is -- `add-<n>`, or `share-<n>` for a share's -- what its draft belongs to (#381). */
  opened?: string
}
