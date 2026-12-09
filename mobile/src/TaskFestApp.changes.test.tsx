import { act, fireEvent, render, screen, userEvent, within } from '@testing-library/react-native'
import { AppState, StyleSheet } from 'react-native'
import { RequestFailedError, SignedOutError, TimedOutError, type BoardTask } from './api'
import type { Session } from './session'
import { TaskFestApp, type Dependencies, type TaskChanges } from './TaskFestApp'
import { BASE, HOUR, NOW, TODAY, dependencies as appDependencies, memorySessions, openCompleted, rent, train, water } from './testing'
import { variants } from './variants'
import { NotDatedBackError } from './web'

jest.mock('./DueDatePicker', () => ({ DueDatePicker: () => null }))

// An opaque token, which the assertions on what the backend was sent name.
const session: Session = { token: 'stored', expiresAt: NOW + HOUR, email: null }

function backend(overrides: Partial<TaskChanges> = {}): TaskChanges {
  return {
    create: jest.fn(async (_caller, input) => ({ ...input, id: 10 })),
    update: jest.fn(async (_caller, task) => task),
    remove: jest.fn().mockResolvedValue(undefined),
    restore: jest.fn(async (_caller, task) => ({ ...task, id: task.id + 100 })),
    ...overrides,
  }
}

function dependencies(changes: TaskChanges, overrides: Partial<Dependencies> = {}): Dependencies {
  return appDependencies({ sessions: memorySessions(session), changes, ...overrides })
}

async function showBoard(changes: TaskChanges, overrides: Partial<Dependencies> = {}) {
  await render(<TaskFestApp variant={variants.dev} language="en" dependencies={dependencies(changes, overrides)} />)
  await screen.findByText('Water the plants')
  return userEvent.setup()
}

describe('changing the board from the app (#271)', () => {
  it('adds a task, which the board shows once the backend has it', async () => {
    const changes = backend()
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Add a task' }))
    await user.type(screen.getByLabelText('What needs doing'), 'Renew the passport')
    await user.press(screen.getByRole('button', { name: 'Add' }))

    expect(changes.create).toHaveBeenCalledWith(
      { baseUrl: BASE, token: 'stored' },
      { description: 'Renew the passport', dueDate: '2026-10-11', importance: 'MEDIUM', state: 'TODO' },
    )
    expect(await screen.findByText('Renew the passport')).toBeOnTheScreen()
    expect(screen.queryByLabelText('What needs doing')).toBeNull()
  })

  it('keeps the form open, with what was typed, when the backend refuses the task', async () => {
    const changes = backend({ create: jest.fn().mockRejectedValue(new RequestFailedError(400)) })
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Add a task' }))
    await user.type(screen.getByLabelText('What needs doing'), 'Renew the passport')
    await user.press(screen.getByRole('button', { name: 'Add' }))

    expect(await screen.findByText('Unable to create task.')).toBeOnTheScreen()
    expect(screen.getByLabelText('What needs doing')).toHaveDisplayValue('Renew the passport')
  })

  it('goes back to the board without adding anything', async () => {
    const changes = backend()
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Add a task' }))
    await user.press(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByLabelText('What needs doing')).toBeNull()
    expect(changes.create).not.toHaveBeenCalled()
  })

  it('asks for a sign-in again when the backend no longer accepts the session', async () => {
    const changes = backend({ create: jest.fn().mockRejectedValue(new SignedOutError()) })
    const sessions = memorySessions(session)
    const user = await showBoard(changes, { sessions })

    await user.press(screen.getByRole('button', { name: 'Add a task' }))
    await user.type(screen.getByLabelText('What needs doing'), 'Renew the passport')
    await user.press(screen.getByRole('button', { name: 'Add' }))

    expect(await screen.findByText('Your session has expired. Sign in again to carry on.')).toBeOnTheScreen()
    expect(sessions.current()).toBeNull()
  })

  it('asks for a sign-in again when the session ended while the board was open', async () => {
    const sessions = memorySessions(session)
    const changes = backend()
    const user = await showBoard(changes, { sessions })
    await sessions.clear()

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('Your session has expired. Sign in again to carry on.')).toBeOnTheScreen()
    expect(changes.remove).not.toHaveBeenCalled()
  })

  it('edits a task, the board showing it once saved', async () => {
    const changes = backend()
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.clear(screen.getByLabelText('Description'))
    await user.type(screen.getByLabelText('Description'), 'Book the night train')
    await user.press(screen.getByRole('button', { name: 'Save' }))

    expect(changes.update).toHaveBeenCalledWith(
      { baseUrl: BASE, token: 'stored' },
      { ...train, description: 'Book the night train', state: 'TODO' },
    )
    expect(await screen.findByText('Book the night train')).toBeOnTheScreen()
    expect(screen.queryByText('Book the train')).toBeNull()
  })

  it('says so when an edit cannot be saved', async () => {
    const changes = backend({ update: jest.fn().mockRejectedValue(new RequestFailedError(500)) })
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Unable to update task.')).toBeOnTheScreen()
  })

  it('completes a task at once, and keeps it done once the backend agrees', async () => {
    const changes = backend()
    const user = await showBoard(changes)

    await user.press(screen.getByRole('checkbox', { name: 'Mark "Water the plants" as done' }))

    expect(changes.update).toHaveBeenCalledWith(expect.anything(), { ...water, state: 'DONE' })
    expect(await screen.findByText('Completed (2)')).toBeOnTheScreen()
  })

  it('ticks a completed task, as the website’s checkbox does', async () => {
    await showBoard(backend())
    await openCompleted()

    expect(within(screen.getByRole('checkbox', { name: 'Mark "Pay the rent" as done' })).getByTestId('tick')).toBeOnTheScreen()
    expect(within(screen.getByRole('checkbox', { name: 'Mark "Water the plants" as done' })).queryByTestId('tick')).toBeNull()
  })

  it('opens a completed task again', async () => {
    const changes = backend()
    const user = await showBoard(changes)
    await openCompleted()

    await user.press(screen.getByRole('checkbox', { name: 'Mark "Pay the rent" as done', checked: true }))

    expect(changes.update).toHaveBeenCalledWith(expect.anything(), { ...rent, state: 'TODO' })
    expect(await screen.findByText('Overdue')).toBeOnTheScreen()
  })

  it('takes a completion back when the backend refuses it, and says so', async () => {
    const changes = backend({ update: jest.fn().mockRejectedValue(new RequestFailedError(500)) })
    const user = await showBoard(changes)

    await user.press(screen.getByRole('checkbox', { name: 'Mark "Water the plants" as done' }))

    expect(await screen.findByText('Unable to update task.')).toBeOnTheScreen()
    expect(screen.getByText('Completed (1)')).toBeOnTheScreen()
    expect(screen.getByRole('checkbox', { name: 'Mark "Water the plants" as done', checked: false })).toBeOnTheScreen()
  })

  it('deletes a task and offers to put it back', async () => {
    const changes = backend()
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))

    expect(changes.remove).toHaveBeenCalledWith({ baseUrl: BASE, token: 'stored' }, train)
    expect(screen.queryByText('Book the train')).toBeNull()
    expect(screen.getByText('Task deleted')).toBeOnTheScreen()

    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(changes.restore).toHaveBeenCalledWith({ baseUrl: BASE, token: 'stored' }, train, TODAY)
    expect(await screen.findByText('Book the train')).toBeOnTheScreen()
    expect(screen.queryByText('Task deleted')).toBeNull()
  })

  it('leaves room at the board’s end while the offer to undo floats over it (#731)', async () => {
    const user = await showBoard(backend())
    const end = () => {
      const style = StyleSheet.flatten(screen.getByTestId('board').props.contentContainerStyle)
      return style.paddingBottom ?? style.paddingVertical
    }
    const without = end()

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))
    // Called itself: fireEvent passes nothing to a view that lets taps through (`box-none`).
    await act(() => screen.getByTestId('undo-place').props.onLayout({ nativeEvent: { layout: { height: 76 } } }))

    expect(end()).toBe(without + 76)

    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(end()).toBe(without)
  })

  it('puts a task back when the backend refuses to delete it, and says so', async () => {
    const changes = backend({ remove: jest.fn().mockRejectedValue(new RequestFailedError(500)) })
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('Unable to delete task.')).toBeOnTheScreen()
    expect(screen.getByText('Book the train')).toBeOnTheScreen()
    expect(screen.queryByText('Task deleted')).toBeNull()
  })

  it('says so when a deleted task cannot be put back', async () => {
    const changes = backend({ restore: jest.fn().mockRejectedValue(new RequestFailedError(500)) })
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))
    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Unexpected error while restoring data.')).toBeOnTheScreen()
  })

  it('withdraws the offer to undo after a few seconds, or when dismissed', async () => {
    jest.useFakeTimers()
    try {
      const changes = backend()
      const user = await showBoard(changes)

      await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
      await user.press(screen.getByRole('button', { name: 'Delete' }))
      expect(screen.getByText('Task deleted')).toBeOnTheScreen()

      await act(async () => jest.advanceTimersByTime(8000))

      expect(screen.queryByText('Task deleted')).toBeNull()

      await user.press(screen.getByRole('button', { name: 'Edit "Water the plants"' }))
      await user.press(screen.getByRole('button', { name: 'Delete' }))
      await user.press(screen.getByRole('button', { name: 'Dismiss' }))

      expect(screen.queryByText('Task deleted')).toBeNull()
    } finally {
      jest.useRealTimers()
    }
  })

  it('keeps the completed tasks closed under their title until it is tapped, as the website does (#731)', async () => {
    const user = await showBoard(backend())
    expect(screen.getByRole('button', { name: 'Completed (1)', expanded: false })).toBeOnTheScreen()
    expect(screen.queryByText('Pay the rent')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Clear completed' })).toBeNull()

    await user.press(screen.getByRole('button', { name: 'Completed (1)' }))

    expect(screen.getByRole('button', { name: 'Completed (1)', expanded: true })).toBeOnTheScreen()
    expect(screen.getByText('Pay the rent')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Clear completed' })).toBeOnTheScreen()

    await user.press(screen.getByRole('button', { name: 'Completed (1)' }))

    expect(screen.queryByText('Pay the rent')).toBeNull()
  })

  it('says that completed tasks are deleted automatically a week after they were completed (#727)', async () => {
    const done = { ...water, id: 4, description: 'Post the letter', state: 'DONE' as const }
    await showBoard(backend(), { fetchTasks: jest.fn().mockResolvedValue([water, done]) })
    await openCompleted()

    expect(screen.getByText('Deleted automatically a week after they were completed.')).toBeOnTheScreen()
  })

  it('clears the completed tasks, and offers to put them back', async () => {
    const done = { ...water, id: 4, description: 'Post the letter', state: 'DONE' as const }
    const changes = backend()
    const user = await showBoard(changes, { fetchTasks: jest.fn().mockResolvedValue([water, rent, done]) })
    await openCompleted()

    await user.press(screen.getByRole('button', { name: 'Clear completed' }))

    expect(changes.remove).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Pay the rent')).toBeNull()
    expect(screen.getByText('2 tasks deleted')).toBeOnTheScreen()

    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Pay the rent')).toBeOnTheScreen()
    expect(screen.getByText('Post the letter')).toBeOnTheScreen()
  })

  it('leaves a task with a value it does not know as it is: changing it would overwrite that value', async () => {
    const newer: BoardTask = { ...rent, unknown: ['importance'] }
    const changes = backend()
    const user = await showBoard(changes, { fetchTasks: jest.fn().mockResolvedValue([water, newer]) })
    await openCompleted()

    const row = screen.getByTestId(`task-${newer.id}`)
    expect(within(row).getByText('Update the app to change this task.')).toBeOnTheScreen()
    expect(within(row).queryByRole('checkbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit "Pay the rent"' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Clear completed' })).toBeNull()
    await user.press(screen.getByText('Pay the rent'))
    expect(screen.queryByLabelText('Description')).toBeNull()
  })

  it('gives each delete its own time to undo', async () => {
    jest.useFakeTimers()
    try {
      const user = await showBoard(backend())

      await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
      await user.press(screen.getByRole('button', { name: 'Delete' }))
      await act(async () => jest.advanceTimersByTime(7000))
      await user.press(screen.getByRole('button', { name: 'Edit "Water the plants"' }))
      await user.press(screen.getByRole('button', { name: 'Delete' }))
      await act(async () => jest.advanceTimersByTime(2000))

      expect(screen.getByText('2 tasks deleted')).toBeOnTheScreen()
    } finally {
      jest.useRealTimers()
    }
  })

  it('puts back what it can when only some deleted tasks can be restored', async () => {
    const done = { ...water, id: 4, description: 'Post the letter', state: 'DONE' as const }
    const restore = jest.fn(async (_caller, task: BoardTask) => {
      if (task.id === done.id) {
        throw new RequestFailedError(500)
      }
      return { ...task, id: task.id + 100 }
    })
    const user = await showBoard(backend({ restore }), { fetchTasks: jest.fn().mockResolvedValue([water, rent, done]) })
    await openCompleted()

    await user.press(screen.getByRole('button', { name: 'Clear completed' }))
    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Pay the rent')).toBeOnTheScreen()
    expect(screen.queryByText('Post the letter')).toBeNull()
    expect(screen.getByText('Unexpected error while restoring data.')).toBeOnTheScreen()
  })

  it('shows a task put back but not to its own date, and says so (#426)', async () => {
    const today = { ...train, id: 102, dueDate: TODAY }
    const changes = backend({ restore: jest.fn().mockRejectedValue(new NotDatedBackError(today, new RequestFailedError(500))) })
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))
    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Task restored, but due today: its own date could not be set back.')).toBeOnTheScreen()
    expect(screen.getByTestId('task-102')).toBeOnTheScreen()
  })

  it('says a task not put back at all before one not dated back (#426)', async () => {
    const done = { ...water, id: 4, description: 'Post the letter', state: 'DONE' as const }
    const restore = jest.fn(async (_caller, task: BoardTask) => {
      if (task.id === done.id) {
        throw new RequestFailedError(500)
      }
      throw new NotDatedBackError({ ...task, id: task.id + 100, dueDate: TODAY }, new RequestFailedError(500))
    })
    const user = await showBoard(backend({ restore }), { fetchTasks: jest.fn().mockResolvedValue([water, rent, done]) })
    await openCompleted()

    await user.press(screen.getByRole('button', { name: 'Clear completed' }))
    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Unexpected error while restoring data.')).toBeOnTheScreen()
    expect(screen.getByText('Pay the rent')).toBeOnTheScreen()
  })

  it('signs out when the session ended, whatever else an undo met (#426)', async () => {
    const done = { ...water, id: 4, description: 'Post the letter', state: 'DONE' as const }
    const restore = jest.fn(async (_caller, task: BoardTask) => {
      throw task.id === done.id ? new RequestFailedError(500) : new SignedOutError()
    })
    const user = await showBoard(backend({ restore }), { fetchTasks: jest.fn().mockResolvedValue([water, done, rent]) })
    await openCompleted()

    await user.press(screen.getByRole('button', { name: 'Clear completed' }))
    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Your session has expired. Sign in again to carry on.')).toBeOnTheScreen()
  })

  it('signs out when the session ended while a restored task was being dated back (#426)', async () => {
    const changes = backend({ restore: jest.fn().mockRejectedValue(new NotDatedBackError({ ...train, id: 102, dueDate: TODAY }, new SignedOutError())) })
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))
    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Your session has expired. Sign in again to carry on.')).toBeOnTheScreen()
  })

  it('loads the board again when dating a restored task back got no answer in time (#311, #426)', async () => {
    const fetchTasks = jest.fn().mockResolvedValue([water, train, rent])
    const changes = backend({ restore: jest.fn().mockRejectedValue(new NotDatedBackError({ ...train, id: 102, dueDate: TODAY }, new TimedOutError(10_000))) })
    const user = await showBoard(changes, { fetchTasks })

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))
    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('Task restored, but due today: its own date could not be set back.')).toBeOnTheScreen()
    expect(fetchTasks).toHaveBeenCalledTimes(2)
  })

  it('joins a second delete to the offer standing, and puts both back (#426)', async () => {
    const changes = backend()
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))
    await user.press(screen.getByRole('button', { name: 'Edit "Water the plants"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))

    expect(screen.getByText('2 tasks deleted')).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Undo' }))

    expect(changes.restore).toHaveBeenCalledWith(expect.anything(), train, TODAY)
    expect(changes.restore).toHaveBeenCalledWith(expect.anything(), water, TODAY)
    expect(await screen.findByText('Book the train')).toBeOnTheScreen()
    expect(screen.getByText('Water the plants')).toBeOnTheScreen()
  })

  it('puts deleted tasks back once, however quickly undo is tapped', async () => {
    const changes = backend()
    const user = await showBoard(changes)

    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))
    const undo = screen.getByRole('button', { name: 'Undo' })
    await act(async () => {
      fireEvent.press(undo)
      fireEvent.press(undo)
    })

    expect(changes.restore).toHaveBeenCalledTimes(1)
  })

  it('sends one change of a task at a time', async () => {
    let finish: (task: BoardTask) => void = () => undefined
    const update = jest.fn((_caller, task: BoardTask) => new Promise<BoardTask>((resolve) => (finish = () => resolve(task))))
    const user = await showBoard(backend({ update }))
    await openCompleted()

    await user.press(screen.getByRole('checkbox', { name: 'Mark "Water the plants" as done' }))
    await user.press(screen.getByRole('checkbox', { name: 'Mark "Water the plants" as done' }))
    expect(update).toHaveBeenCalledTimes(1)

    await act(async () => finish(water))
    await user.press(screen.getByRole('checkbox', { name: 'Mark "Water the plants" as done' }))
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('keeps an open form as it is when the app comes back to the foreground', async () => {
    let onChange: (state: string) => void = () => undefined
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      onChange = listener as (state: string) => void
      return { remove: jest.fn() } as never
    })
    const fetchTasks = jest.fn().mockResolvedValueOnce([water]).mockReturnValue(new Promise(() => undefined))
    const user = await showBoard(backend(), { fetchTasks })

    await user.press(screen.getByRole('button', { name: 'Add a task' }))
    await user.type(screen.getByLabelText('What needs doing'), 'Renew the passport')
    await act(async () => onChange('active'))

    expect(screen.getByLabelText('What needs doing')).toHaveDisplayValue('Renew the passport')
  })

  it('loads the board again in place when the app comes back to the foreground', async () => {
    let onChange: (state: string) => void = () => undefined
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      onChange = listener as (state: string) => void
      return { remove: jest.fn() } as never
    })
    let load: () => void = () => undefined
    const fetchTasks = jest
      .fn()
      .mockResolvedValueOnce([water])
      .mockReturnValueOnce(new Promise((resolve) => (load = () => resolve([water, train]))))
    await showBoard(backend(), { fetchTasks })

    await act(async () => onChange('active'))
    expect(screen.getByText('Water the plants')).toBeOnTheScreen()
    await act(async () => load())

    expect(await screen.findByText('Book the train')).toBeOnTheScreen()
  })

  it('closes only the form whose save went through', async () => {
    let finish: () => void = () => undefined
    const create = jest.fn(
      (_caller, input) => new Promise<BoardTask>((resolve) => (finish = () => resolve({ ...input, id: 10 }))),
    )
    const user = await showBoard(backend({ create }))

    await user.press(screen.getByRole('button', { name: 'Add a task' }))
    await user.type(screen.getByLabelText('What needs doing'), 'Renew the passport')
    await user.press(screen.getByRole('button', { name: 'Add' }))
    await user.press(screen.getByRole('button', { name: 'Cancel' }))
    await user.press(screen.getByRole('button', { name: 'Edit "Book the train"' }))
    await act(async () => finish())

    expect(screen.getByLabelText('Description')).toHaveDisplayValue('Book the train')
    expect(screen.getByText('Renew the passport')).toBeOnTheScreen()
  })

  it('offers to add the first task on an empty board', async () => {
    const changes = backend()
    await render(
      <TaskFestApp
        variant={variants.dev}
        language="en"
        dependencies={dependencies(changes, { fetchTasks: jest.fn().mockResolvedValue([]) })}
      />,
    )

    expect(await screen.findByText('Nothing here yet.')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Add a task' })).toBeOnTheScreen()
  })
})

describe('a change that gets no answer in time (#311)', () => {
  const passport: BoardTask = { id: 10, description: 'Renew the passport', dueDate: '2026-10-11', importance: 'MEDIUM', state: 'TODO' }

  async function addPassport(user: ReturnType<typeof userEvent.setup>) {
    await user.press(screen.getByRole('button', { name: 'Add a task' }))
    await user.type(screen.getByLabelText('What needs doing'), 'Renew the passport')
    await user.press(screen.getByRole('button', { name: 'Add' }))
  }

  it('loads the board again, which shows whether it arrived after all', async () => {
    const changes = backend({ create: jest.fn().mockRejectedValue(new TimedOutError(10_000)) })
    const fetchTasks = jest.fn().mockResolvedValueOnce([water, train, rent]).mockResolvedValue([water, train, rent, passport])
    const user = await showBoard(changes, { fetchTasks })

    await addPassport(user)

    expect(await screen.findByText('Unable to create task.')).toBeOnTheScreen()
    expect(fetchTasks).toHaveBeenCalledTimes(2)
    expect(await screen.findByText('Renew the passport')).toBeOnTheScreen()
  })

  it('refuses the next change until a load has worked, so it is not sent twice blind', async () => {
    const changes = backend({ create: jest.fn().mockRejectedValue(new TimedOutError(10_000)) })
    const fetchTasks = jest.fn().mockResolvedValueOnce([water, train, rent]).mockRejectedValue(new TimedOutError(10_000))
    const user = await showBoard(changes, { fetchTasks })

    await addPassport(user)
    expect(await screen.findByText(/No connection/)).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Add' }))

    expect(changes.create).toHaveBeenCalledTimes(1)
  })

  it('does not load the board again for a change the backend refused', async () => {
    const changes = backend({ create: jest.fn().mockRejectedValue(new RequestFailedError(500)) })
    const fetchTasks = jest.fn().mockResolvedValue([water, train, rent])
    const user = await showBoard(changes, { fetchTasks })

    await addPassport(user)

    expect(await screen.findByText('Unable to create task.')).toBeOnTheScreen()
    expect(fetchTasks).toHaveBeenCalledTimes(1)
  })
})
