import { render, screen, userEvent } from '@testing-library/react-native'
import { TaskFestApp } from './TaskFestApp'
import { dependencies, foreground, HOUR, NOW, tokenWith } from './testing'
import { variants } from './variants'
import { catalogues } from './web'

/**
 * A session that runs out while the app is away (#735): the start back in the foreground shows the
 * sign-in, and leaves nothing of the board behind for whoever signs in next -- no offer to undo a
 * delete of the old account's.
 */
describe('a session that ran out while the app was away', () => {
  it('leaves no offer to undo the last account’s delete', async () => {
    let clock = NOW
    const back = foreground()
    const beasToken = tokenWith({ exp: (NOW + 3 * HOUR) / 1000, email: 'bea@example.com' })
    const deps = dependencies({
      now: () => clock,
      provider: { signIn: jest.fn().mockResolvedValue({ idToken: beasToken }) },
    })
    await render(<TaskFestApp variant={variants.dev} language="en" dependencies={deps} />)
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Task deleted')).toBeOnTheScreen()

    clock = NOW + 2 * HOUR
    await back()
    await user.press(await screen.findByRole('button', { name: 'Sign in with Keycloak' }))
    await screen.findByText('Water the plants')

    expect(screen.queryByText('Task deleted')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('leaves no failure the last account was told of', async () => {
    let clock = NOW
    const back = foreground()
    const beasToken = tokenWith({ exp: (NOW + 3 * HOUR) / 1000, email: 'bea@example.com' })
    const changes = { ...dependencies().changes, remove: jest.fn().mockRejectedValue(new Error('refused')) }
    const deps = dependencies({
      now: () => clock,
      provider: { signIn: jest.fn().mockResolvedValue({ idToken: beasToken }) },
      changes,
    })
    await render(<TaskFestApp variant={variants.dev} language="en" dependencies={deps} />)
    const user = userEvent.setup()
    await user.press(await screen.findByRole('button', { name: 'Edit "Book the train"' }))
    await user.press(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(catalogues.en.errors.deleteTask)).toBeOnTheScreen()

    clock = NOW + 2 * HOUR
    await back()
    await user.press(await screen.findByRole('button', { name: 'Sign in with Keycloak' }))
    await screen.findByText('Water the plants')

    expect(screen.queryByText(catalogues.en.errors.deleteTask)).toBeNull()
  })
})
