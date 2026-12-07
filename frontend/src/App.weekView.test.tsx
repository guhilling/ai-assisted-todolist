/**
 * The week view (#728): the board as seven day columns beside the list, with the overdue,
 * completed and later tasks in panels of their own, and the week moved by its arrows. Gunnar's
 * design in Claude is the source; what it leaves open he decided on the issue.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { addDays, dayName, describeDueDate, isoWeek, weekStart } from './dates'
import { stubApi } from './testing/api'
import { ALICE, TODAY, isoIn, renderSignedIn, task } from './testing/board'

beforeEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

const MONDAY = weekStart(TODAY)

/** A day of the shown week, as `offset` days from its Monday. */
const day = (offset: number) => addDays(MONDAY, offset)

/** A day column, by the date it stands for: "Monday 7 December". */
function column(iso: string) {
  const name = new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  })
  return within(screen.getByRole('region', { name }))
}

/** One of the week view's panels, by its heading. */
const panel = (name: string) => within(screen.getByRole('region', { name }))

async function showWeek(tasks: object[]) {
  const fetchMock = stubApi({ me: ALICE, tasks })
  await renderSignedIn(fetchMock)
  fireEvent.click(within(screen.getByRole('group', { name: 'View' })).getByRole('button', { name: 'Week' }))
  return fetchMock
}

describe('the week view (#728)', () => {
  it('is reached by its switch beside the list, which stays the default', async () => {
    await renderSignedIn(stubApi({ me: ALICE, tasks: [task({ id: 1, description: 'Due today', dueDate: TODAY })] }))
    const view = within(screen.getByRole('group', { name: 'View' }))
    expect(view.getByRole('button', { name: 'List' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(view.getByRole('button', { name: 'Week' }))

    // The switch moves into the week's own bar, so it is looked up again.
    const switched = within(screen.getByRole('group', { name: 'View' }))
    expect(switched.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true')
    expect(column(TODAY).getByText('Due today')).toBeInTheDocument()
  })

  it('shows each day of the week, Monday to Sunday, with the tasks due on it', async () => {
    await showWeek([
      task({ id: 1, description: 'On Monday', dueDate: day(0) }),
      task({ id: 2, description: 'On Sunday', dueDate: day(6) }),
    ])

    expect(column(day(0)).getByText('On Monday')).toBeInTheDocument()
    expect(column(day(6)).getByText('On Sunday')).toBeInTheDocument()
    expect(column(day(3)).getByText('Nothing due.')).toBeInTheDocument()
    expect(column(day(3)).getByText('Free')).toBeInTheDocument()
  })

  it('orders a day’s tasks open before done, then by due time, then by importance', async () => {
    await showWeek([
      task({ id: 1, description: 'Done already', dueDate: TODAY, state: 'DONE' }),
      task({ id: 2, description: 'Low, all day', dueDate: TODAY, importance: 'LOW' }),
      { ...task({ id: 3, description: 'At nine', dueDate: TODAY }), dueTime: '09:00', timeZone: null },
      task({ id: 4, description: 'High, all day', dueDate: TODAY, importance: 'HIGH' }),
    ])

    const order = column(TODAY)
      .getAllByRole('listitem')
      .map((row) => within(row).getByRole('checkbox').getAttribute('aria-label'))
    expect(order).toEqual([
      'Mark "At nine" as done',
      'Mark "High, all day" as done',
      'Mark "Low, all day" as done',
      'Mark "Done already" as done',
    ])
    expect(column(TODAY).getByText('3 open')).toBeInTheDocument()
  })

  it('shows only a task’s time in its day column, which says the day already (Gunnar, #728)', async () => {
    await showWeek([{ ...task({ id: 1, description: 'Dentist', dueDate: day(9) }), dueTime: '15:00', timeZone: null }])
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))

    const row = column(day(9)).getByText('Dentist').closest('li')!
    expect(within(row).getByText('15:00')).toBeInTheDocument()
    expect(row.textContent).not.toContain(describeDueDate(day(9), TODAY))
  })

  it('moves to the next week and back, and Today returns to this one', async () => {
    await showWeek([task({ id: 1, description: 'Next week', dueDate: day(7) })])
    expect(panel('Later').getByText('Next week')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
    expect(column(day(7)).getByText('Next week')).toBeInTheDocument()
    // Later is what comes after the week on screen (Gunnar, #728).
    expect(panel('Later').queryByText('Next week')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }))
    expect(column(TODAY)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
    fireEvent.click(screen.getByRole('button', { name: 'Today' }))
    expect(column(TODAY)).toBeTruthy()
  })

  it('lists under Later every open task from today on that the columns do not show (Gunnar, #728)', async () => {
    await showWeek([task({ id: 1, description: 'Due today', dueDate: TODAY })])
    expect(screen.queryByRole('region', { name: 'Later' })).toBeInTheDocument()
    expect(panel('Later').queryByText('Due today')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))

    expect(panel('Later').getByText('Due today')).toBeInTheDocument()
  })

  it('closes the board menu on Escape and on a click elsewhere', async () => {
    await showWeek([task({ id: 1, description: 'Done', dueDate: TODAY, state: 'DONE' })])
    const menuButton = screen.getByRole('button', { name: 'Board menu' })

    fireEvent.click(menuButton)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(menuButton).toHaveFocus()

    fireEvent.click(menuButton)
    fireEvent.click(document.body)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('keeps overdue tasks in a panel of their own, counted from today in any week', async () => {
    await showWeek([
      task({ id: 1, description: 'Late', dueDate: isoIn(-10) }),
      task({ id: 2, description: 'Late but done', dueDate: isoIn(-10), state: 'DONE' }),
    ])
    expect(panel('Overdue').getByText('Late')).toBeInTheDocument()
    expect(panel('Overdue').queryByText('Late but done')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Next week' }))

    expect(panel('Overdue').getByText('Late')).toBeInTheDocument()
  })

  it('shows completed tasks in a panel the board menu hides and shows', async () => {
    await showWeek([task({ id: 1, description: 'Done', dueDate: isoIn(30), state: 'DONE' })])
    expect(panel('Completed').getByText('Done')).toBeInTheDocument()
    expect(panel('Completed').getByText('Deleted automatically a week after they were completed.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Board menu' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide completed tasks (1)' }))
    expect(screen.queryByRole('region', { name: 'Completed' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Board menu' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show completed tasks (1)' }))
    expect(panel('Completed').getByText('Done')).toBeInTheDocument()
  })

  it('clears the completed tasks from the board menu, with the usual offer to undo', async () => {
    const fetchMock = await showWeek([task({ id: 1, description: 'Done', dueDate: TODAY, state: 'DONE' })])

    fireEvent.click(screen.getByRole('button', { name: 'Board menu' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Clear completed' }))

    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) => init?.method === 'DELETE' && String(url).endsWith('/1'))).toBe(true),
    )
    expect(screen.getByText('Task deleted')).toBeInTheDocument()
  })

  it('lists what comes after the week under Later, soonest first', async () => {
    await showWeek([
      task({ id: 1, description: 'In a month', dueDate: isoIn(40) }),
      task({ id: 2, description: 'In two weeks', dueDate: day(14) }),
    ])

    const later = panel('Later')
      .getAllByRole('listitem')
      .map((item) => item.textContent)
    expect(later[0]).toContain('In two weeks')
    expect(later[1]).toContain('In a month')
    expect(panel('Later').getByText('2 tasks')).toBeInTheDocument()
  })

  it('is remembered in this browser', async () => {
    const tasks = [task({ id: 1, description: 'Due today', dueDate: TODAY })]
    await showWeek(tasks)
    expect(localStorage.getItem('taskfest.boardView')).toBe('week')

    cleanup()
    await renderSignedIn(stubApi({ me: ALICE, tasks }))

    const view = within(screen.getByRole('group', { name: 'View' }))
    expect(view.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('the week view on a narrow screen (#728)', () => {
  /** A ResizeObserver that reports the week's columns `width` pixels wide, as a phone's are. */
  function columnsWide(width: number) {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly report: ResizeObserverCallback
        constructor(report: ResizeObserverCallback) {
          this.report = report
        }
        observe(target: Element) {
          this.report([{ target, contentRect: { width } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver)
        }
        unobserve() {}
        disconnect() {}
      },
    )
  }

  it('shows only the days that fit, from today, and lists the others’ open tasks under Later', async () => {
    columnsWide(390)
    await showWeek([
      task({ id: 1, description: 'Due today', dueDate: TODAY }),
      task({ id: 2, description: 'Due tomorrow', dueDate: isoIn(1) }),
    ])

    expect(column(TODAY).getByText('Due today')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: dayName(isoIn(1), 'en-GB') })).not.toBeInTheDocument()
    expect(panel('Later').getByText('Due tomorrow')).toBeInTheDocument()
    vi.unstubAllGlobals()
  })
})

describe('the week view’s details (#728)', () => {
  it('keeps the view while a task is being added, so nothing typed is lost', async () => {
    await renderSignedIn(stubApi({ me: ALICE, tasks: [] }))
    fireEvent.click(screen.getByRole('button', { name: /add a task/i }))

    const view = within(screen.getByRole('group', { name: 'View' }))
    expect(view.getByRole('button', { name: 'Week' })).toBeDisabled()
  })

  it('closes the completed panel by its own button', async () => {
    await showWeek([task({ id: 1, description: 'Done', dueDate: isoIn(30), state: 'DONE' })])

    fireEvent.click(screen.getByRole('button', { name: 'Close completed tasks' }))

    expect(screen.queryByRole('region', { name: 'Completed' })).not.toBeInTheDocument()
  })

  it('hands focus back to the board menu’s button after a command', async () => {
    await showWeek([task({ id: 1, description: 'Done', dueDate: isoIn(30), state: 'DONE' })])
    const menuButton = screen.getByRole('button', { name: 'Board menu' })

    fireEvent.click(menuButton)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Hide completed tasks (1)' }))

    expect(menuButton).toHaveFocus()
  })

  it('keeps the menus of a task shown twice apart', async () => {
    // A completed task due this week is in its day column and in the Completed panel.
    await showWeek([task({ id: 1, description: 'Done', dueDate: TODAY, state: 'DONE' })])
    const [, inColumn] = screen.getAllByLabelText('Actions for "Done"')

    fireEvent.click(inColumn)
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(inColumn).toHaveFocus()
  })

  it('speaks German', async () => {
    localStorage.setItem('taskfest.language', 'de')
    globalThis.fetch = stubApi({
      me: ALICE,
      tasks: [task({ id: 1, description: 'Erledigt', dueDate: isoIn(30), state: 'DONE' })],
    }) as unknown as typeof fetch
    render(<App />)
    await screen.findByRole('button', { name: 'Aufgabe hinzufügen' })
    fireEvent.click(within(screen.getByRole('group', { name: 'Ansicht' })).getByRole('button', { name: 'Woche' }))

    expect(screen.getByText(`KW ${isoWeek(TODAY)}`)).toBeInTheDocument()
    expect(screen.getByRole('region', { name: dayName(TODAY, 'de-DE') })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Menü der Übersicht' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Erledigte ausblenden (1)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Menü der Übersicht' }))
    expect(screen.getByRole('menuitem', { name: 'Erledigte einblenden (1)' })).toBeInTheDocument()
  })
})
