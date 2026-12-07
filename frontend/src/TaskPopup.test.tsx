/**
 * The popup alone, for what the board cannot arrange on cue: its task becoming completed while it
 * is edited in it, as a failed Reopen restores it (#728).
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import TaskPopup from './components/TaskPopup'
import type { Task } from './api'

const OPEN: Task = { id: 1, description: 'Dentist', dueDate: '2026-12-09', importance: 'MEDIUM', state: 'TODO' }
const noop = () => {}

describe('TaskPopup (#728)', () => {
  it('leaves the editor when its task becomes completed, which is not edited', () => {
    const { rerender } = render(
      <TaskPopup task={OPEN} today="2026-12-07" onClose={noop} onToggleDone={noop} onEdit={() => Promise.resolve(true)} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))

    rerender(
      <TaskPopup task={{ ...OPEN, state: 'DONE' }} today="2026-12-07" onClose={noop} onToggleDone={noop} onEdit={() => Promise.resolve(true)} />,
    )

    expect(screen.queryByLabelText('Description')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeInTheDocument()
  })
})
