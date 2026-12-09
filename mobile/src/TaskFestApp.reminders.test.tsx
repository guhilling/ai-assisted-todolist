import { render, screen, userEvent } from '@testing-library/react-native'
import type { ReminderScheduler } from './notifications'
import { TaskFestApp, type Dependencies } from './TaskFestApp'
import { memorySessions, reminding } from './testing'
import { variants } from './variants'

jest.mock('./DueDatePicker', () => ({ DueDatePicker: () => null }))

const { NOW, session, water, rent, scheduler, dependencies } = reminding
const OFFER = 'Get notified about due and changed tasks?'

const at8 = (day: number) => new Date(2026, 9, day, 8, 0)

async function start(overrides: Partial<Dependencies> = {}) {
  const deps = dependencies(overrides)
  await render(<TaskFestApp variant={variants.dev} language="en" dependencies={deps} />)
  await screen.findByText('Water the plants')
  return { deps, user: userEvent.setup() }
}

describe('the due-day reminders, from the app (#273)', () => {
  it('schedules the reminders for the board it loads', async () => {
    const reminders = scheduler('granted')
    await start({ reminders })

    expect(reminders.replace).toHaveBeenLastCalledWith([{ at: at8(11), title: '2 tasks due today', wallClock: '2026-10-11T08:00' }])
  })

  it('schedules them anew after a change, so a completed task never reminds', async () => {
    const reminders = scheduler('granted')
    const { user } = await start({ reminders })

    await user.press(screen.getByRole('checkbox', { name: 'Mark "Water the plants" as done' }))
    await screen.findByText('Completed (1)')

    expect(reminders.replace).toHaveBeenLastCalledWith([{ at: at8(11), title: '1 task due today', wallClock: '2026-10-11T08:00' }])
  })

  it('clears them on signing out', async () => {
    const reminders = scheduler('granted')
    const { user } = await start({ reminders })

    await user.press(screen.getByRole('button', { name: 'Account' }))
    await user.press(screen.getByRole('button', { name: 'Sign out' }))

    await screen.findByRole('button', { name: 'Sign in with Keycloak' })
    expect(reminders.replace).toHaveBeenLastCalledWith([])
  })

  it('offers them once there is a task to be reminded of, and turns them on when asked', async () => {
    const reminders = scheduler('undetermined')
    const { user } = await start({ reminders })

    expect(await screen.findByText(OFFER)).toBeOnTheScreen()
    expect(reminders.ask).not.toHaveBeenCalled()
    await user.press(screen.getByRole('button', { name: 'Turn on' }))

    expect(reminders.ask).toHaveBeenCalled()
    expect(screen.queryByText(OFFER)).toBeNull()
    expect(reminders.replace).toHaveBeenLastCalledWith([{ at: at8(11), title: '2 tasks due today', wallClock: '2026-10-11T08:00' }])
  })

  it('carries on without them when the platform is refused', async () => {
    const reminders = scheduler('undetermined', { allows: false })
    const { user } = await start({ reminders })

    await user.press(await screen.findByRole('button', { name: 'Turn on' }))

    expect(screen.queryByText(OFFER)).toBeNull()
    expect(screen.getByText('Water the plants')).toBeOnTheScreen()
  })

  it('does not offer them again once declined', async () => {
    const reminders = scheduler('undetermined')
    const { user } = await start({ reminders })

    await user.press(await screen.findByRole('button', { name: 'Not now' }))

    expect(reminders.decline).toHaveBeenCalled()
    expect(screen.queryByText(OFFER)).toBeNull()
    expect(reminders.ask).not.toHaveBeenCalled()
  })

  it('offers nothing when they were declined before, or refused, or are on already', async () => {
    for (const reminders of [scheduler('undetermined', { declined: true }), scheduler('denied'), scheduler('granted')]) {
      const { unmount } = await render(
        <TaskFestApp variant={variants.dev} language="en" dependencies={dependencies({ reminders })} />,
      )
      await screen.findByText('Water the plants')
      expect(screen.queryByText(OFFER)).toBeNull()
      await unmount()
    }
  })

  it('offers nothing while there is nothing to be reminded of', async () => {
    const reminders = scheduler('undetermined')
    await render(
      <TaskFestApp
        variant={variants.dev}
        language="en"
        dependencies={dependencies({ reminders, fetchTasks: jest.fn().mockResolvedValue([rent, { ...water, state: 'DONE' }]) })}
      />,
    )
    // The board's one open task: the completed one is out of sight until its section is opened.
    await screen.findByText('Pay the rent')

    expect(screen.queryByText(OFFER)).toBeNull()
  })

  it('carries on when the phone will not schedule, ask or remember anything', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const broken = {
      permission: jest.fn().mockResolvedValueOnce('undetermined').mockRejectedValue(new Error('no')),
      ask: jest.fn().mockRejectedValue(new Error('no')),
      replace: jest.fn().mockRejectedValue(new Error('no')),
      answered: jest.fn().mockResolvedValue(false),
      decline: jest.fn().mockRejectedValue(new Error('no')),
    } satisfies ReminderScheduler
    const { user } = await start({ reminders: broken })

    await user.press(await screen.findByRole('button', { name: 'Turn on' }))
    expect(screen.queryByText(OFFER)).toBeNull()

    await user.press(screen.getByRole('button', { name: 'Account' }))
    await user.press(screen.getByRole('button', { name: 'Sign out' }))
    expect(await screen.findByRole('button', { name: 'Sign in with Keycloak' })).toBeOnTheScreen()
    expect(console.warn).toHaveBeenCalledWith('The reminders could not be cleared', expect.any(Error))
  })

  it('carries on when the declined offer cannot be remembered', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const reminders = { ...scheduler('undetermined'), decline: jest.fn().mockRejectedValue(new Error('disk')) }
    const { user } = await start({ reminders })

    await user.press(await screen.findByRole('button', { name: 'Not now' }))

    expect(screen.queryByText(OFFER)).toBeNull()
    await screen.findByText('Water the plants')
    expect(console.warn).toHaveBeenCalledWith('The declined offer could not be kept', expect.any(Error))
  })

  it('offers nothing when the phone cannot say whether it may', async () => {
    const reminders = { ...scheduler('undetermined'), permission: jest.fn().mockRejectedValue(new Error('no')) }
    await start({ reminders })

    expect(screen.queryByText(OFFER)).toBeNull()
  })

  it('clears them when the session ran out', async () => {
    const reminders = scheduler('granted')
    const stale = { ...session, expiresAt: NOW }
    await render(
      <TaskFestApp variant={variants.dev} language="en" dependencies={dependencies({ reminders, sessions: memorySessions(stale) })} />,
    )

    await screen.findByRole('button', { name: 'Sign in with Keycloak' })
    expect(reminders.replace).toHaveBeenCalledWith([])
  })
})

describe('what the offer says before the phone asks (#336)', () => {
  it('says what will come, and that the phone asks next, before anything is asked', async () => {
    const reminders = scheduler('undetermined')
    await start({ reminders })

    expect(await screen.findByText(OFFER)).toBeOnTheScreen()
    expect(
      screen.getByText(
        "At 08:00 on days tasks are due, and at a task's time if it has one: how many, not which. And when a task changes on another of your devices: which one. If your phone asks next, allow it.",
      ),
    ).toBeOnTheScreen()
    expect(reminders.ask).not.toHaveBeenCalled()
  })

  it('says it in German too', async () => {
    const reminders = scheduler('undetermined')
    await render(<TaskFestApp variant={variants.dev} language="de" dependencies={dependencies({ reminders })} />)

    expect(
      await screen.findByText('Um 8:00 an Tagen, an denen Aufgaben fällig sind, und zur Uhrzeit einer Aufgabe, wenn sie eine hat: wie viele, nicht welche. Und wenn sich eine Aufgabe auf einem anderen deiner Geräte ändert: welche. Fragt dein Telefon gleich danach, erlaube es.'),
    ).toBeOnTheScreen()
    expect(reminders.ask).not.toHaveBeenCalled()
  })
})
