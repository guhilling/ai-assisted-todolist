import { act, render, screen, userEvent, waitFor, within } from '@testing-library/react-native'
import { TimedOutError, type BoardTask } from './api'
import type { Session } from './session'
import { TaskFestApp, type Dependencies } from './TaskFestApp'
import { dependencies as appDependencies, HOUR, linkTo, memorySessions, openCompleted, tokenWith } from './testing'
import { variantOf } from './variants'

/**
 * A task's files in the app (#274), as on the website: an image as a small preview on its row, a
 * PDF by its name, each opening when tapped -- an image in the app, a PDF in the phone's viewer --
 * and each removable from the editor while the task is open.
 */

// Its own day, and Alice signed in on it, rather than the shared NOW and session.
const NOW = Date.UTC(2026, 9, 18, 9)
const idToken = tokenWith({ exp: (NOW + HOUR) / 1000, email: 'alice@example.com' })
const session: Session = { token: idToken, expiresAt: NOW + HOUR, email: 'alice@example.com' }

const photo = { id: 3, fileName: 'photo.jpg', contentType: 'image/jpeg', sizeBytes: 2_000_000, thumbnail: true }
const sketch = { id: 4, fileName: 'sketch.png', contentType: 'image/png', sizeBytes: 30_000, thumbnail: false }
const scan = { id: 5, fileName: 'scan.pdf', contentType: 'application/pdf', sizeBytes: 90_000, thumbnail: false }

const withFiles: BoardTask = {
  id: 1,
  description: 'Water the plants',
  dueDate: '2026-10-18',
  importance: 'HIGH',
  state: 'TODO',
  attachments: [photo, scan],
}

/** One task with two files, and the backend that links and removes them. */
function dependencies(overrides: Partial<Dependencies> = {}): Dependencies {
  return appDependencies({
    sessions: memorySessions(session),
    fetchTasks: jest.fn().mockResolvedValue([withFiles]),
    attachments: { link: jest.fn(linkTo), remove: jest.fn().mockResolvedValue(undefined) },
    documents: { open: jest.fn().mockResolvedValue(undefined), forget: jest.fn().mockResolvedValue(undefined) },
    reminders: { permission: jest.fn().mockResolvedValue('denied'), ask: jest.fn(), replace: jest.fn().mockResolvedValue(undefined), answered: jest.fn().mockResolvedValue(true), decline: jest.fn() },
    now: () => NOW,
    ...overrides,
  })
}

const dev = variantOf('dev', {})

function show(deps: Dependencies) {
  return render(<TaskFestApp variant={dev} language="en" dependencies={deps} />)
}

describe("a task's files on the board (#274)", () => {
  it("shows an image by its thumbnail and a PDF by its name, on the task's row", async () => {
    const deps = dependencies()
    await show(deps)

    const row = await screen.findByTestId('task-1')
    const preview = await within(row).findByTestId('preview-3')
    expect(preview).toHaveProp('source', { uri: 'https://bucket.example.com/1/3/thumbnail' })
    expect(within(row).getByRole('button', { name: 'Open photo.jpg' })).toBeOnTheScreen()
    expect(within(row).getByRole('button', { name: 'Open scan.pdf' })).toBeOnTheScreen()
    expect(within(row).getByText('scan.pdf')).toBeOnTheScreen()
  })

  it('shows an image without a thumbnail by the file itself', async () => {
    await show(dependencies({ fetchTasks: jest.fn().mockResolvedValue([{ ...withFiles, attachments: [sketch] }]) }))

    expect(await screen.findByTestId('preview-4')).toHaveProp('source', { uri: 'https://bucket.example.com/1/4/file' })
  })

  it('falls back to the file when the thumbnail cannot be had', async () => {
    const link = jest.fn((caller: unknown, taskId: number, attachmentId: number, thumbnail: boolean) =>
      thumbnail ? Promise.reject(new Error('gone')) : linkTo(caller, taskId, attachmentId, thumbnail),
    )
    await show(dependencies({ attachments: { link, remove: jest.fn() } }))

    await waitFor(() => expect(screen.getByTestId('preview-3')).toHaveProp('source', { uri: 'https://bucket.example.com/1/3/file' }))
  })

  it('asks for a preview once while its link is fresh, however often the board is drawn', async () => {
    const deps = dependencies()
    await show(deps)
    await screen.findByTestId('preview-3')

    await act(async () => screen.rerender(<TaskFestApp variant={dev} language="de" dependencies={deps} />))
    await screen.findByTestId('preview-3')

    const previews = (deps.attachments!.link as jest.Mock).mock.calls.filter(([, , id, thumbnail]) => id === 3 && thumbnail)
    expect(previews).toHaveLength(1)
  })

  it('opens an image in the app, full size, and closes it again', async () => {
    await show(dependencies())
    const user = userEvent.setup()

    await user.press(await screen.findByRole('button', { name: 'Open photo.jpg' }))

    const viewer = await screen.findByTestId('file-viewer')
    expect(within(viewer).getByTestId('viewed-image')).toHaveProp('source', { uri: 'https://bucket.example.com/1/3/file' })
    expect(within(viewer).getByLabelText('photo.jpg')).toBeOnTheScreen()
    await user.press(within(viewer).getByRole('button', { name: 'Close' }))
    expect(screen.queryByTestId('file-viewer')).toBeNull()
  })

  it('saves a viewed image through the phone, under its own name and type (#586)', async () => {
    const save = jest.fn().mockResolvedValue(undefined)
    await show(dependencies({ documents: { open: jest.fn(), forget: jest.fn().mockResolvedValue(undefined), save } }))
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Open photo.jpg' }))
    const viewer = await screen.findByTestId('file-viewer')

    await user.press(within(viewer).getByRole('button', { name: 'Download' }))

    expect(save).toHaveBeenCalledWith('https://bucket.example.com/1/3/file', 'photo.jpg', 'image/jpeg')
    expect(within(viewer).queryByText('photo.jpg could not be downloaded. Try again.')).toBeNull()
  })

  it('says so in the viewer when a viewed image could not be saved, and stays open', async () => {
    const save = jest.fn().mockRejectedValue(new Error('offline'))
    await show(dependencies({ documents: { open: jest.fn(), forget: jest.fn().mockResolvedValue(undefined), save } }))
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Open photo.jpg' }))
    const viewer = await screen.findByTestId('file-viewer')

    await user.press(within(viewer).getByRole('button', { name: 'Download' }))

    expect(await within(viewer).findByText('photo.jpg could not be downloaded. Try again.')).toBeOnTheScreen()
    expect(screen.getByTestId('file-viewer')).toBeOnTheScreen()
  })

  it('does not start a second download while one runs', async () => {
    let arrive: () => void = () => undefined
    const save = jest.fn().mockReturnValue(new Promise<void>((resolve) => (arrive = resolve)))
    await show(dependencies({ documents: { open: jest.fn(), forget: jest.fn().mockResolvedValue(undefined), save } }))
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Open photo.jpg' }))
    const viewer = await screen.findByTestId('file-viewer')

    await user.press(within(viewer).getByRole('button', { name: 'Download' }))
    await user.press(within(viewer).getByRole('button', { name: 'Download' }))
    await act(async () => arrive())

    expect(save).toHaveBeenCalledTimes(1)
  })

  it('offers no Download where the phone cannot save a file', async () => {
    await show(dependencies({ documents: { open: jest.fn(), forget: jest.fn().mockResolvedValue(undefined) } }))
    await userEvent.setup().press(await screen.findByRole('button', { name: 'Open photo.jpg' }))

    const viewer = await screen.findByTestId('file-viewer')
    expect(within(viewer).queryByRole('button', { name: 'Download' })).toBeNull()
  })

  it('opens an image without a thumbnail by the link its preview already has', async () => {
    const deps = dependencies({ fetchTasks: jest.fn().mockResolvedValue([{ ...withFiles, attachments: [sketch] }]) })
    await show(deps)
    await screen.findByTestId('preview-4')

    await userEvent.setup().press(screen.getByRole('button', { name: 'Open sketch.png' }))

    expect(await screen.findByTestId('viewed-image')).toHaveProp('source', { uri: 'https://bucket.example.com/1/4/file' })
    expect(deps.attachments!.link).toHaveBeenCalledTimes(1)
  })

  it("opens a PDF in the phone's own viewer, by its own type", async () => {
    const documents = { open: jest.fn().mockResolvedValue(undefined), forget: jest.fn() }
    await show(dependencies({ documents }))

    await userEvent.setup().press(await screen.findByRole('button', { name: 'Open scan.pdf' }))

    await waitFor(() =>
      expect(documents.open).toHaveBeenCalledWith('https://bucket.example.com/1/5/file', 'scan.pdf', 'application/pdf'),
    )
  })

  it('opens a file once, however often it is tapped while its link is on its way', async () => {
    let answer: (url: string) => void = () => undefined
    const link = jest.fn((caller: unknown, taskId: number, attachmentId: number, thumbnail: boolean) =>
      thumbnail ? linkTo(caller, taskId, attachmentId, thumbnail) : new Promise<string>((resolve) => (answer = resolve)),
    )
    const documents = { open: jest.fn().mockResolvedValue(undefined), forget: jest.fn() }
    await show(dependencies({ attachments: { link, remove: jest.fn() }, documents }))
    const user = userEvent.setup()
    const open = await screen.findByRole('button', { name: 'Open scan.pdf' })

    await user.press(open)
    await user.press(open)
    await act(async () => answer('https://bucket.example.com/1/5/file'))

    expect(documents.open).toHaveBeenCalledTimes(1)
  })

  it('does not reload the board, or refuse changes, when a file could not be had', async () => {
    const fetchTasks = jest.fn().mockResolvedValue([withFiles])
    const link = jest.fn((caller: unknown, taskId: number, attachmentId: number, thumbnail: boolean) =>
      thumbnail ? linkTo(caller, taskId, attachmentId, thumbnail) : Promise.reject(new TimedOutError(10_000)),
    )
    await show(dependencies({ fetchTasks, attachments: { link, remove: jest.fn() } }))
    const user = userEvent.setup()

    await user.press(await screen.findByRole('button', { name: 'Open scan.pdf' }))
    await screen.findByText('Unable to open the file.')
    await user.press(screen.getByRole('button', { name: 'Edit "Water the plants"' }))

    expect(fetchTasks).toHaveBeenCalledTimes(1)
    expect(await screen.findByTestId('task-form')).toBeOnTheScreen()
  })

  it('leaves nothing of the files behind when the session ends', async () => {
    const deps = dependencies()
    await show(deps)
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Open photo.jpg' }))
    await screen.findByTestId('file-viewer')

    await user.press(screen.getByRole('button', { name: 'Close' }))
    await user.press(screen.getByRole('button', { name: 'Account' }))
    await user.press(screen.getByRole('button', { name: 'Sign out' }))

    expect(await screen.findByRole('button', { name: 'Sign in with Keycloak' })).toBeOnTheScreen()
    expect(deps.documents!.forget).toHaveBeenCalled()
  })

  it('forgets the files as soon as a sign-out starts, before it waits for anything', async () => {
    // A download for saving that ends while the sign-out clears the rest must find its session gone.
    let cleared: () => void = () => undefined
    const sessions = { ...memorySessions(session), clear: jest.fn(() => new Promise<void>((resolve) => (cleared = resolve))) }
    const deps = dependencies({ sessions })
    await show(deps)
    const user = userEvent.setup()
    await screen.findByRole('button', { name: 'Open photo.jpg' })

    await user.press(screen.getByRole('button', { name: 'Account' }))
    await user.press(screen.getByRole('button', { name: 'Sign out' }))

    await waitFor(() => expect(deps.documents!.forget).toHaveBeenCalled())
    expect(sessions.clear).toHaveBeenCalled()
    await act(async () => cleared())
  })

  it('downloads from a fresh link, as the one the viewer opened with may have expired', async () => {
    let clock = NOW
    let signed = 0
    const link = jest.fn(async () => `https://bucket.example.com/1/3/file?${++signed}`)
    const save = jest.fn().mockResolvedValue(undefined)
    await show(dependencies({
      now: () => clock,
      attachments: { link, remove: jest.fn().mockResolvedValue(undefined) },
      documents: { open: jest.fn(), forget: jest.fn().mockResolvedValue(undefined), save },
    }))
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Open photo.jpg' }))
    const viewer = await screen.findByTestId('file-viewer')
    const shown = (within(viewer).getByTestId('viewed-image').props as { source: { uri: string } }).source.uri

    // Past the minutes a link is used again for, as a viewer left open would be.
    clock += 10 * 60 * 1000
    await user.press(within(viewer).getByRole('button', { name: 'Download' }))

    await waitFor(() => expect(save).toHaveBeenCalled())
    expect(save.mock.calls[0][0]).not.toBe(shown)
    expect(save).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/bucket\.example\.com\/1\/3\/file\?/), 'photo.jpg', 'image/jpeg')
  })

  it('says so when a file cannot be opened', async () => {
    const link = jest.fn((caller: unknown, taskId: number, attachmentId: number, thumbnail: boolean) =>
      thumbnail ? linkTo(caller, taskId, attachmentId, thumbnail) : Promise.reject(new Error('offline')),
    )
    await show(dependencies({ attachments: { link, remove: jest.fn() } }))

    await userEvent.setup().press(await screen.findByRole('button', { name: 'Open scan.pdf' }))

    expect(await screen.findByText('Unable to open the file.')).toBeOnTheScreen()
  })
})

describe("removing a task's files, in its editor (#274)", () => {
  it('lists the files and removes one for good, from the editor and the row', async () => {
    const deps = dependencies()
    await show(deps)
    const user = userEvent.setup()

    await user.press(await screen.findByRole('button', { name: 'Edit "Water the plants"' }))
    await user.press(await screen.findByRole('button', { name: 'Remove scan.pdf' }))

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove scan.pdf' })).toBeNull())
    expect(deps.attachments!.remove).toHaveBeenCalledWith(expect.objectContaining({ token: idToken }), 1, 5)
    expect(screen.getByRole('button', { name: 'Remove photo.jpg' })).toBeOnTheScreen()
    await user.press(screen.getByRole('button', { name: 'Cancel' }))
    expect(within(screen.getByTestId('task-1')).queryByText('scan.pdf')).toBeNull()
  })

  it('keeps the board on the phone without the file removed', async () => {
    const deps = dependencies()
    await show(deps)
    const user = userEvent.setup()

    await user.press(await screen.findByRole('button', { name: 'Edit "Water the plants"' }))
    await user.press(await screen.findByRole('button', { name: 'Remove scan.pdf' }))

    await waitFor(() =>
      expect(deps.keptBoard.save).toHaveBeenLastCalledWith(
        expect.objectContaining({ tasks: [expect.objectContaining({ id: 1, attachments: [photo] })] }),
      ),
    )
  })

  it("keeps a completed task's files: they may only be opened", async () => {
    await show(dependencies({ fetchTasks: jest.fn().mockResolvedValue([{ ...withFiles, state: 'DONE' }]) }))
    await screen.findByText('Completed (1)')
    await openCompleted()

    await userEvent.setup().press(await screen.findByRole('button', { name: 'Edit "Water the plants"' }))

    const editor = await screen.findByTestId('task-form')
    expect(within(editor).getByText('scan.pdf')).toBeOnTheScreen()
    expect(within(editor).queryByRole('button', { name: 'Remove scan.pdf' })).toBeNull()
  })

  it('says so, and keeps the file, when it could not be removed', async () => {
    const remove = jest.fn().mockRejectedValue(new Error('backend down'))
    await show(dependencies({ attachments: { link: jest.fn(linkTo), remove } }))
    const user = userEvent.setup()

    await user.press(await screen.findByRole('button', { name: 'Edit "Water the plants"' }))
    await user.press(await screen.findByRole('button', { name: 'Remove scan.pdf' }))

    expect(await screen.findByText('Unable to remove the file.')).toBeOnTheScreen()
    expect(screen.getByRole('button', { name: 'Remove scan.pdf' })).toBeOnTheScreen()
  })
})
