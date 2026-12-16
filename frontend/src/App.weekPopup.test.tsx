/**
 * The week view's task popup (#728): a click on a task in the week opens it, with what the task
 * is, when it is due and its files, and Edit and Complete. The list view keeps its inline editor
 * (Gunnar, #728): a day column is too narrow for it.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubApi } from './testing/api'
import { ALICE, TODAY, bodyOf, isoIn, renderSignedIn, task } from './testing/board'
import { windowWhereTheWeekFits } from './testing/window'

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function showWeek(tasks: object[], put?: { status: number; body?: unknown }) {
  windowWhereTheWeekFits(true)
  const fetchMock = stubApi({ me: ALICE, tasks, put })
  await renderSignedIn(fetchMock)
  return fetchMock
}

const popup = () => within(screen.getByRole('dialog'))

describe('the week view’s task popup (#728)', () => {
  it('opens on a click on a task, and says what it is and when it is due', async () => {
    await showWeek([{ ...task({ id: 1, description: 'Dentist', dueDate: TODAY, importance: 'HIGH' }), dueTime: '15:00', timeZone: null }])

    fireEvent.click(screen.getByText('Dentist'))

    expect(popup().getByRole('heading', { name: 'Dentist' })).toBeInTheDocument()
    expect(popup().getByText('Open')).toBeInTheDocument()
    expect(popup().getByText('High')).toBeInTheDocument()
    expect(popup().getByText(/15:00/)).toBeInTheDocument()
  })

  it('opens from a row’s menu too, the keyboard’s way', async () => {
    await showWeek([task({ id: 1, description: 'Dentist', dueDate: TODAY })])

    fireEvent.click(screen.getByLabelText('Actions for “Dentist”'))
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))

    expect(popup().getByRole('heading', { name: 'Dentist' })).toBeInTheDocument()
  })

  it('opens from the Later list', async () => {
    await showWeek([task({ id: 1, description: 'Far ahead', dueDate: isoIn(40) })])

    fireEvent.click(screen.getByRole('button', { name: /Far ahead/ }))

    expect(popup().getByRole('heading', { name: 'Far ahead' })).toBeInTheDocument()
  })

  it('says an overdue task is overdue', async () => {
    await showWeek([task({ id: 1, description: 'Late', dueDate: isoIn(-3) })])

    fireEvent.click(screen.getAllByText('Late')[0])

    expect(popup().getByText('Open · overdue')).toBeInTheDocument()
  })

  it('completes a task, and closes', async () => {
    const fetchMock = await showWeek([task({ id: 1, description: 'Dentist', dueDate: TODAY })], {
      status: 200,
      body: task({ id: 1, description: 'Dentist', dueDate: TODAY, state: 'DONE' }),
    })
    fireEvent.click(screen.getByText('Dentist'))

    fireEvent.click(popup().getByRole('button', { name: 'Complete' }))

    await waitFor(() => expect(bodyOf(fetchMock, 'PUT')).toMatchObject({ state: 'DONE' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('edits a task in place of its details, and shows the details again once saved', async () => {
    const fetchMock = await showWeek([task({ id: 1, description: 'Dentist', dueDate: TODAY })], {
      status: 200,
      body: task({ id: 1, description: 'Dentist at four', dueDate: TODAY }),
    })
    fireEvent.click(screen.getByText('Dentist'))

    fireEvent.click(popup().getByRole('button', { name: 'Edit' }))
    fireEvent.change(popup().getByLabelText('Description'), { target: { value: 'Dentist at four' } })
    fireEvent.click(popup().getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(popup().getByRole('heading', { name: 'Dentist at four' })).toBeInTheDocument())
    expect(bodyOf(fetchMock, 'PUT')).toMatchObject({ description: 'Dentist at four' })
  })

  it('keeps the week while a task is being edited in its popup, so nothing typed is lost (#797)', async () => {
    const window = windowWhereTheWeekFits(true)
    await renderSignedIn(stubApi({ me: ALICE, tasks: [task({ id: 1, description: 'Dentist', dueDate: TODAY })] }))
    fireEvent.click(screen.getByText('Dentist'))
    fireEvent.click(popup().getByRole('button', { name: 'Edit' }))
    fireEvent.change(popup().getByLabelText('Description'), { target: { value: 'Dentist at four' } })

    window.resize(false)
    expect(popup().getByLabelText('Description')).toHaveValue('Dentist at four')

    fireEvent.click(popup().getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByText('Dentist')).toBeInTheDocument()
  })

  it('offers a completed task reopening, and no editing, as the list does', async () => {
    await showWeek([task({ id: 1, description: 'Done', dueDate: isoIn(30), state: 'DONE' })])
    fireEvent.click(screen.getByText('Done'))

    expect(popup().getByText('Completed')).toBeInTheDocument()
    expect(popup().getByRole('button', { name: 'Reopen' })).toBeInTheDocument()
    expect(popup().queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  })

  it('closes by its button and on Escape', async () => {
    await showWeek([task({ id: 1, description: 'Dentist', dueDate: TODAY })])

    fireEvent.click(screen.getByText('Dentist'))
    fireEvent.click(popup().getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('Dentist'))
    // A modal dialog reports Escape as a cancel.
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('leaves the list view’s inline editor as it is', async () => {
    await renderSignedIn(stubApi({ me: ALICE, tasks: [task({ id: 1, description: 'Dentist', dueDate: TODAY })] }))

    fireEvent.click(screen.getByText('Dentist'))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('form', { name: 'Edit “Dentist”' })).toBeInTheDocument()
  })
})

describe('the popup while a task is edited in it (#728)', () => {
  async function editing() {
    await showWeek([task({ id: 1, description: 'Dentist', dueDate: TODAY })], {
      status: 200,
      body: task({ id: 1, description: 'Dentist at four', dueDate: TODAY }),
    })
    fireEvent.click(screen.getByText('Dentist'))
    fireEvent.click(popup().getByRole('button', { name: 'Edit' }))
    fireEvent.change(popup().getByLabelText('Description'), { target: { value: 'Dentist at four' } })
  }

  it('keeps the edit on Escape, which is the editor’s and its popovers’', async () => {
    await editing()

    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))

    expect(popup().getByLabelText('Description')).toHaveValue('Dentist at four')
  })

  it('keeps the edit on a click beside it, and offers no close button meanwhile', async () => {
    await editing()

    const backdrop = screen.getByRole('dialog')
    fireEvent.mouseDown(backdrop)
    fireEvent.click(backdrop)

    expect(popup().getByLabelText('Description')).toHaveValue('Dentist at four')
    expect(popup().queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
  })

  it('hands focus to Edit once saved', async () => {
    await editing()

    fireEvent.click(popup().getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(popup().getByRole('button', { name: 'Edit' })).toHaveFocus())
  })
})

describe('where focus goes when the popup closes (#728)', () => {
  it('back to the row’s menu when it was opened by Details, which closes with the menu', async () => {
    await showWeek([task({ id: 1, description: 'Dentist', dueDate: TODAY })])
    const menu = screen.getByLabelText('Actions for “Dentist”')
    fireEvent.click(menu)
    const details = screen.getByRole('button', { name: 'Details' })
    details.focus()
    fireEvent.click(details)

    fireEvent.click(popup().getByRole('button', { name: 'Close' }))

    expect(menu).toHaveFocus()
  })
})

describe('the popup, as CodeRabbit found it (#728)', () => {
  it('keeps the edit when Escape is pressed in the editor’s fields', async () => {
    await showWeek([task({ id: 1, description: 'Dentist', dueDate: TODAY })])
    fireEvent.click(screen.getByText('Dentist'))
    fireEvent.click(popup().getByRole('button', { name: 'Edit' }))
    const description = popup().getByLabelText('Description')
    fireEvent.change(description, { target: { value: 'Dentist at four' } })

    fireEvent.keyDown(description, { key: 'Escape' })

    expect(popup().getByLabelText('Description')).toHaveValue('Dentist at four')
  })

  it('says inside it that a save failed, and keeps the form', async () => {
    await showWeek([task({ id: 1, description: 'Dentist', dueDate: TODAY })], { status: 500 })
    fireEvent.click(screen.getByText('Dentist'))
    fireEvent.click(popup().getByRole('button', { name: 'Edit' }))
    fireEvent.change(popup().getByLabelText('Description'), { target: { value: 'Dentist at four' } })

    fireEvent.click(popup().getByRole('button', { name: 'Save' }))

    expect(await popup().findByText('Unable to update task.')).toBeInTheDocument()
    expect(popup().getByLabelText('Description')).toHaveValue('Dentist at four')
  })

  it('hands focus to the week’s heading after a popup opened by a click', async () => {
    await showWeek([task({ id: 1, description: 'Dentist', dueDate: TODAY })])
    fireEvent.click(screen.getByText('Dentist'))

    fireEvent.click(popup().getByRole('button', { name: 'Close' }))

    expect(screen.getByRole('heading', { level: 2 })).toHaveFocus()
  })

  it('stays open when a press begun beside it ends inside it', async () => {
    await showWeek([task({ id: 1, description: 'Dentist', dueDate: TODAY })])
    fireEvent.click(screen.getByText('Dentist'))
    const backdrop = screen.getByRole('dialog')

    fireEvent.mouseDown(backdrop)
    fireEvent.mouseUp(popup().getByRole('heading', { name: 'Dentist' }))
    fireEvent.click(backdrop)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
