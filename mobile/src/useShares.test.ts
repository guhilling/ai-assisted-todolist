import { act, renderHook } from '@testing-library/react-native'
import { useEffect, useRef, useState } from 'react'
import type { Form } from './form'
import type { SharedDraft } from './incoming'
import type { PickedFile } from './upload'
import { useShares, type SharesDependencies } from './useShares'
import { catalogues } from './web'

/**
 * The shares part of the app (#735): what another app shared, taken at the start and on every
 * return to the foreground, opened as "Add a task" once the board can take it, and its copies of
 * the files let go once its form is done with.
 */

const messages = catalogues.en
const receipt: PickedFile = { uri: 'file:///shared/receipt.jpg', name: 'receipt.jpg', type: 'image/jpeg', size: 1000 }
const ticket: PickedFile = { uri: 'file:///shared/ticket.pdf', name: 'ticket.pdf', type: 'application/pdf', size: 1000 }

function draft(overrides: Partial<SharedDraft> = {}): SharedDraft {
  return { description: 'Pay the bill', files: [receipt], links: [], refused: [], ...overrides }
}

/** What another app shared, handed out one after the other, and what is told of each. */
function incomingOf(...drafts: (SharedDraft | null)[]) {
  return {
    take: jest.fn(async () => drafts.shift() ?? null),
    forget: jest.fn().mockResolvedValue(undefined),
    settle: jest.fn(),
  }
}

/** The shares part with a form, as the app has them; `open` says whether the board can take a share. */
async function hook(incoming: SharesDependencies['incoming'], initiallyOpen = true) {
  const rendered = await renderHook(
    ({ open }: { open: boolean }) => {
      const [form, setForm] = useState<Form | null>(null)
      // Kept once the form is shown, as the app keeps it.
      const formNow = useRef(form)
      useEffect(() => {
        formNow.current = form
      }, [form])
      const shares = useShares({ incoming, messages }, { form, setForm, formNow, canOpen: open })
      return { form, setForm, shares }
    },
    { initialProps: { open: initiallyOpen } },
  )
  return { current: () => rendered.result.current, rerender: rendered.rerender }
}

beforeEach(() => jest.spyOn(console, 'warn').mockImplementation(() => undefined))
afterEach(() => jest.restoreAllMocks())

describe('taking a share (#355)', () => {
  it('opens "Add a task" with what an app shared at the start', async () => {
    const { current } = await hook(incomingOf(draft({ links: [{ url: 'https://example.com', title: null }] })))

    expect(current().form).toEqual({
      description: 'Pay the bill',
      pending: [receipt],
      shared: [receipt],
      links: [{ url: 'https://example.com', title: null }],
      share: 1,
      opened: 'share-1',
      failure: undefined,
    })
  })

  it('says which files it could not take, each on a line of its own', async () => {
    const refused = [
      { name: 'huge.mov', refusal: 'TOO_LARGE' as const },
      { name: 'broken.jpg', refusal: 'UNREADABLE' as const },
    ]
    const { current } = await hook(incomingOf(draft({ refused })))

    expect(current().form?.failure).toBe(
      `${messages.attachments.refusals.TOO_LARGE('huge.mov')}\n${messages.attachments.unreadable('broken.jpg')}`,
    )
  })

  it('waits until the board can take it', async () => {
    const { current, rerender } = await hook(incomingOf(draft()), false)
    expect(current().form).toBeNull()

    await rerender({ open: true })

    expect(current().form).toMatchObject({ share: 1, description: 'Pay the bill' })
  })

  it('takes one shared later, when told: on a return to the foreground', async () => {
    const { current } = await hook(incomingOf(null, draft({ description: 'Book the train' })))
    expect(current().form).toBeNull()

    await act(async () => current().shares.takeShare())

    expect(current().form).toMatchObject({ description: 'Book the train', opened: 'share-1' })
  })

  it('opens the shares one after the other, oldest first, each a form of its own', async () => {
    const { current } = await hook(incomingOf(draft(), draft({ description: 'Book the train', files: [ticket] })))
    await act(async () => current().shares.takeShare())
    expect(current().form).toMatchObject({ description: 'Pay the bill', share: 1 })

    await act(async () => current().setForm(null))

    expect(current().form).toMatchObject({ description: 'Book the train', share: 2, opened: 'share-2' })
  })

  it('says so in the device log when what was shared cannot be read', async () => {
    const incoming = { ...incomingOf(), take: jest.fn().mockRejectedValue(new Error('gone')) }
    const { current } = await hook(incoming)

    expect(current().form).toBeNull()
    expect(console.warn).toHaveBeenCalledWith('What was shared could not be read', expect.any(Error))
  })
})

describe('letting a share go (#432)', () => {
  it('forgets its copies and tells the platform once its form is closed', async () => {
    const shared = draft()
    const incoming = incomingOf(shared)
    const { current } = await hook(incoming)
    expect(incoming.forget).not.toHaveBeenCalled()

    await act(async () => current().setForm(null))

    expect(incoming.forget).toHaveBeenCalledWith([receipt])
    expect(incoming.settle).toHaveBeenCalledWith(shared)
  })

  it('keeps them while its task is added, though the form closed meanwhile', async () => {
    const incoming = incomingOf(draft())
    const { current } = await hook(incoming)
    const release = current().shares.holdShare(current().form)

    await act(async () => current().setForm(null))
    expect(incoming.forget).not.toHaveBeenCalled()

    await act(async () => release())

    expect(incoming.forget).toHaveBeenCalledWith([receipt])
    expect(incoming.settle).toHaveBeenCalledTimes(1)
  })

  it('lets them go with the form the added task closes, once its upload is done', async () => {
    const incoming = incomingOf(draft())
    const { current } = await hook(incoming)
    const release = current().shares.holdShare(current().form)

    // As saving does: the form closed, and the hold let go, before the app renders again.
    await act(async () => {
      current().setForm(null)
      release()
    })

    expect(incoming.forget).toHaveBeenCalledTimes(1)
    expect(incoming.settle).toHaveBeenCalledTimes(1)
  })

  it('leaves them to the form still open once its task is added', async () => {
    const incoming = incomingOf(draft())
    const { current } = await hook(incoming)
    const release = current().shares.holdShare(current().form)

    await act(async () => release())
    expect(incoming.forget).not.toHaveBeenCalled()

    await act(async () => current().setForm(null))

    expect(incoming.forget).toHaveBeenCalledTimes(1)
  })

  it('says so in the device log when the copies cannot be forgotten', async () => {
    const incoming = { ...incomingOf(draft()), forget: jest.fn().mockRejectedValue(new Error('locked')) }
    const { current } = await hook(incoming)

    await act(async () => current().setForm(null))

    expect(console.warn).toHaveBeenCalledWith('The shared files could not be forgotten', expect.any(Error))
  })

  it('holds nothing for a form that brought no share', async () => {
    const incoming = incomingOf()
    const { current } = await hook(incoming)

    await act(async () => current().shares.holdShare({ opened: 'add-1' })())

    expect(incoming.forget).not.toHaveBeenCalled()
  })
})
