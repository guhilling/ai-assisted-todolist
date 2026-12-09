import { act, render, screen, userEvent, within } from '@testing-library/react-native'
import { TaskFestApp, type Dependencies } from './TaskFestApp'
import { HOUR, NOW, dependencies, foreground, memorySessions, session, tokenWith } from './testing'
import { variants } from './variants'

let mockScheme: 'light' | 'dark' = 'light'
jest.mock('react-native/Libraries/Utilities/useColorScheme', () => ({ __esModule: true, default: () => mockScheme }))
afterEach(() => {
  mockScheme = 'light'
})

/**
 * The board's head as the website's (#731): the name in the accent colour, and beside it the
 * avatar of whoever is signed in -- their picture, or their initials -- which opens the account.
 * The documentation's link stands in a footer under the board, as on the website.
 */

async function showBoard(overrides: Partial<Dependencies> = {}) {
  await render(<TaskFestApp variant={variants.dev} language="en" dependencies={dependencies(overrides)} />)
  await screen.findByText('Water the plants')
}

describe('the board’s head (#731)', () => {
  it('shows the initials of the name the backend has for whoever is signed in', async () => {
    await showBoard({ fetchCurrentUser: jest.fn().mockResolvedValue({ email: 'ada@example.com', name: 'Ada Lovelace' }) })

    expect(within(screen.getByRole('button', { name: 'Account' })).getByText('AL')).toBeOnTheScreen()
  })

  it('shows their picture where the backend has one', async () => {
    const pictureUrl = 'https://pictures.example/ada.png'
    await showBoard({ fetchCurrentUser: jest.fn().mockResolvedValue({ email: 'ada@example.com', pictureUrl }) })

    const picture = await within(screen.getByRole('button', { name: 'Account' })).findByTestId('avatar-picture')
    expect(picture.props.source).toEqual({ uri: pictureUrl })
  })

  it('shows the initials of the email when the backend cannot say who it is', async () => {
    const fetchCurrentUser = jest.fn().mockRejectedValue(new Error('offline'))
    await showBoard({ fetchCurrentUser })
    // Once it has failed, not only before it has answered.
    await act(() => fetchCurrentUser.mock.results[0].value.catch(() => undefined))

    expect(within(screen.getByRole('button', { name: 'Account' })).getByText('A')).toBeOnTheScreen()
  })

  it('names whoever the backend says it is when the session knows no email', async () => {
    await showBoard({
      sessions: memorySessions({ ...session, email: null }),
      fetchCurrentUser: jest.fn().mockResolvedValue({ email: 'ada@example.com', name: 'Ada Lovelace' }),
    })

    expect(await within(screen.getByRole('button', { name: 'Account' })).findByText('AL')).toBeOnTheScreen()
  })

  it('shows the panda when it knows neither name nor email of whoever is signed in', async () => {
    // A session without the email claim, and no answer from the backend: no initials to show.
    const fetchCurrentUser = jest.fn().mockRejectedValue(new Error('offline'))
    await showBoard({ sessions: memorySessions({ ...session, email: null }), fetchCurrentUser })
    await act(() => fetchCurrentUser.mock.results[0].value.catch(() => undefined))

    expect(within(screen.getByRole('button', { name: 'Account' })).getByTestId('avatar-panda').props.source).toBe(
      require('../assets/avatar-panda.png'),
    )
  })

  it('rings the panda in white on the dark theme, where its black outline would vanish', async () => {
    mockScheme = 'dark'
    const fetchCurrentUser = jest.fn().mockRejectedValue(new Error('offline'))
    await showBoard({ sessions: memorySessions({ ...session, email: null }), fetchCurrentUser })
    await act(() => fetchCurrentUser.mock.results[0].value.catch(() => undefined))

    expect(within(screen.getByRole('button', { name: 'Account' })).getByTestId('avatar-panda').props.source).toBe(
      require('../assets/avatar-panda-dark.png'),
    )
  })

  it('shows nothing of an account whose session ran out to the next one signed in', async () => {
    // Ada's session runs out while the app is away; Bea signs in, and the backend cannot say who
    // she is: her avatar starts from her own email, not from Ada's name.
    let clock = NOW
    const back = foreground()
    const fetchCurrentUser = jest
      .fn()
      .mockResolvedValueOnce({ email: 'ada@example.com', name: 'Ada Lovelace' })
      .mockRejectedValue(new Error('offline'))
    const beasToken = tokenWith({ exp: (NOW + 3 * HOUR) / 1000, email: 'bea@example.com' })
    await showBoard({
      now: () => clock,
      fetchCurrentUser,
      provider: { signIn: jest.fn().mockResolvedValue({ idToken: beasToken }) },
    })
    expect(await within(screen.getByRole('button', { name: 'Account' })).findByText('AL')).toBeOnTheScreen()

    clock = NOW + 2 * HOUR
    await back()
    await userEvent.setup().press(await screen.findByRole('button', { name: 'Sign in with Keycloak' }))
    await screen.findByText('Water the plants')
    await act(() => fetchCurrentUser.mock.results[1].value.catch(() => undefined))

    expect(within(screen.getByRole('button', { name: 'Account' })).getByText('B')).toBeOnTheScreen()
  })

  it('opens the account from the avatar', async () => {
    await showBoard()

    await userEvent.setup().press(screen.getByRole('button', { name: 'Account' }))

    expect(await screen.findByRole('button', { name: 'Sign out' })).toBeOnTheScreen()
  })

  it('links the documentation in a footer under the board, as the website does', async () => {
    await showBoard()

    expect(within(screen.getByTestId('board-footer')).getByRole('link', { name: 'About ↗' })).toBeOnTheScreen()
  })
})
