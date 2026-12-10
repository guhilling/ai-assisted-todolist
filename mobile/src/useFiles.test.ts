import { act, renderHook } from '@testing-library/react-native'
import { useRef, useState } from 'react'
import { SignedOutError, type BoardTask } from './api'
import { noPreviews } from './previews'
import { BASE, dependencies, later, linkTo, session } from './testing'
import type { PickedFile } from './upload'
import { useBoard } from './useBoard'
import type { Form } from './form'
import { useFiles, type FilesDependencies } from './useFiles'
import { useSession } from './useSession'
import { catalogues, type Attachment } from './web'

/**
 * The files part of the app (#735): links and previews, opening and removing a file, attaching a
 * picked one, and the picked files held while a form uses them.
 */

const messages = catalogues.en
const photo: Attachment = { id: 7, fileName: 'photo.jpg', contentType: 'image/jpeg', sizeBytes: 1000, thumbnail: true }
const pdf: Attachment = { id: 8, fileName: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 1000, thumbnail: false }
const withFiles: BoardTask = { id: 1, description: 'Water the plants', dueDate: '2026-10-10', importance: 'HIGH', state: 'TODO', attachments: [photo, pdf] }
const picked: PickedFile = { uri: 'file:///cache/receipt.jpg', name: 'receipt.jpg', type: 'image/jpeg', size: 1000 }

/** The app's shared stand-ins, one set for every part, with files to show, pick and upload. */
function filesDeps(overrides: Partial<FilesDependencies> = {}) {
  return {
    ...dependencies({ fetchTasks: jest.fn().mockResolvedValue([withFiles]) }),
    attachments: { link: jest.fn(linkTo), remove: jest.fn().mockResolvedValue(undefined), upload: jest.fn().mockResolvedValue({ ...photo, id: 9, fileName: 'receipt.jpg' }) },
    pickFile: jest.fn().mockResolvedValue(picked),
    forgetPicked: jest.fn().mockResolvedValue(undefined),
    documents: { open: jest.fn().mockResolvedValue(undefined), forget: jest.fn().mockResolvedValue(undefined) },
    previews: noPreviews,
    messages,
    ...overrides,
  }
}

/** The files part with the session and the board it is handed, and a form, as the app has them. */
async function hook(given: ReturnType<typeof filesDeps> = filesDeps(), signOut = jest.fn().mockResolvedValue(undefined)) {
  const app = given
  const setFailure = jest.fn()
  const rendered = await renderHook(() => {
    const { session: part } = useSession({ ...app, baseUrl: BASE })
    const board = useBoard(part, { ...app, baseUrl: BASE }, {
      signOut,
      startAgain: jest.fn(),
      loaded: jest.fn(),
      sending: (change) => change(),
      setFailure,
      closeForm: jest.fn(),
    })
    const [form, setForm] = useState<Form | null>(null)
    const formNow = useRef(form)
    formNow.current = form
    const sheetOpen = useRef(false)
    const files = useFiles(part, board, given, { form, setForm, formNow, sheetOpen, sending: (change) => change(), setFailure, signOut })
    return { board, files, form, setForm, session: part }
  })
  const current = () => rendered.result.current
  await act(() => current().board.showBoard(session))
  return { current, setFailure, signOut }
}

beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined))
afterEach(() => jest.restoreAllMocks())

describe('opening a file (#274)', () => {
  it('shows an image in the app’s own viewer', async () => {
    const { current } = await hook()

    await act(() => current().files.openFile(withFiles, photo))

    expect(current().files.viewing).toMatchObject({ taskId: 1, attachmentId: 7, fileName: 'photo.jpg' })
  })

  it('opens anything else in the phone’s viewer', async () => {
    const given = filesDeps()
    const { current } = await hook(given)

    await act(() => current().files.openFile(withFiles, pdf))

    expect(given.documents!.open).toHaveBeenCalledWith(expect.stringContaining('/8'), 'invoice.pdf', 'application/pdf')
    expect(current().files.viewing).toBeNull()
  })

  it('signs out when the session has ended', async () => {
    const link = jest.fn().mockRejectedValue(new SignedOutError())
    const signOut = jest.fn().mockResolvedValue(undefined)
    const { current } = await hook(filesDeps({ attachments: { link, remove: jest.fn() } }), signOut)

    await act(() => current().files.openFile(withFiles, photo))

    expect(signOut).toHaveBeenCalledWith('sessionExpired')
  })

  it('says so when a file cannot be had', async () => {
    const { current, setFailure } = await hook(filesDeps({ attachments: { link: jest.fn().mockRejectedValue(new Error('offline')), remove: jest.fn() } }))

    await act(() => current().files.openFile(withFiles, pdf))

    expect(setFailure).toHaveBeenLastCalledWith(messages.errors.openAttachment)
  })

  it('opens one at a time, and says while it does', async () => {
    const asked = later<string>()
    const link = jest.fn().mockReturnValue(asked.promise)
    const { current } = await hook(filesDeps({ attachments: { link, remove: jest.fn() } }))

    const opening = current().files.openFile(withFiles, photo)
    expect(current().files.isOpening()).toBe(true)
    await current().files.openFile(withFiles, photo)
    asked.answer('https://files.example/7')
    await act(() => opening)

    expect(link).toHaveBeenCalledTimes(1)
    expect(current().files.isOpening()).toBe(false)
  })
})

describe('previews (#397)', () => {
  it('asks once for a link within minutes, however often a preview asks', async () => {
    const given = filesDeps()
    const { current } = await hook(given)

    await current().files.previewLink(1, 7, true)
    await current().files.previewLink(1, 7, true)

    expect(given.attachments!.link).toHaveBeenCalledTimes(1)
  })
})

describe('removing a file', () => {
  it('takes it off the task on the board', async () => {
    const { current } = await hook()

    await act(() => current().files.removeFile(withFiles, photo))

    const { state } = current().board
    expect(state.kind === 'board' && state.tasks[0].attachments).toEqual([pdf])
  })
})

describe('attaching a file', () => {
  it('holds a file picked while adding a task in the form, until the task exists', async () => {
    const { current } = await hook()
    await act(async () => current().setForm({ opened: 'add-1' }))

    await act(() => current().files.attach('library'))

    expect(current().form?.pending).toEqual([picked])
  })

  it('uploads one picked in the editor to its task at once', async () => {
    const given = filesDeps()
    const { current } = await hook(given)
    await act(async () => current().setForm({ task: withFiles }))

    await act(() => current().files.attach('library'))

    expect(given.attachments!.upload).toHaveBeenCalledWith({ baseUrl: BASE, token: session.token }, 1, picked, expect.any(Function))
    expect(current().form?.task?.attachments).toHaveLength(3)
  })

  it('lets the phone forget a picked file once no form holds it (#432)', async () => {
    const given = filesDeps()
    const { current } = await hook(given)
    await act(async () => current().setForm({ opened: 'add-1' }))
    await act(() => current().files.attach('library'))

    await act(async () => current().setForm(null))

    expect(given.forgetPicked).toHaveBeenCalledWith([picked])
  })
})

describe('the add form’s draft (#381)', () => {
  it('does not upload a file again that went to the draft, when the form closed while Add was on its way', async () => {
    const adding = later<BoardTask>()
    const drafts = { start: jest.fn().mockResolvedValue(42), add: jest.fn().mockReturnValue(adding.promise), discard: jest.fn().mockResolvedValue(undefined) }
    const given = filesDeps({ changes: { ...dependencies().changes, drafts } })
    const { current } = await hook(given)
    await act(async () => current().setForm({ opened: 'add-1', pending: [picked] }))
    await act(async () => undefined)
    expect(given.attachments.upload).toHaveBeenCalledWith(expect.anything(), 42, picked, expect.any(Function))

    const added = current().files.addFromDraft('add-1', { description: 'Pay the bill', dueDate: '2026-10-11', importance: 'LOW', state: 'TODO' })
    await act(async () => current().setForm(null))
    adding.answer({ ...withFiles, id: 43 })
    const { created, notOnDraft } = await added

    expect(created).toMatchObject({ id: 43 })
    expect(notOnDraft([picked])).toEqual([])
  })
})

describe('after a sign-out (#428)', () => {
  it('opens nothing whose link arrives once the session has ended', async () => {
    const asked = later<string>()
    const { current } = await hook(filesDeps({ attachments: { link: jest.fn().mockReturnValue(asked.promise), remove: jest.fn() } }))

    const opening = current().files.openFile(withFiles, photo)
    await act(() => current().session.signOut({ endAtBackend: false, atOnce: () => undefined, then: async () => undefined }))
    asked.answer('https://files.example/7')
    await act(() => opening)

    expect(current().files.viewing).toBeNull()
  })

  it('forgets the image open and the copies in the phone’s viewer when told', async () => {
    const given = filesDeps()
    const { current } = await hook(given)
    await act(() => current().files.openFile(withFiles, photo))

    await act(async () => current().files.forgetFiles())

    expect(current().files.viewing).toBeNull()
    expect(given.documents!.forget).toHaveBeenCalled()
  })
})
