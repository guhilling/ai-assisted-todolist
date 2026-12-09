import { ContractBreachError, fetchCurrentUser } from './api'

/** Who is signed in (#731): the board's avatar shows their picture, or their initials. */

const BASE = 'https://taskfest.example'

function respond(status: number, body: unknown) {
  return jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response)
}

describe('who is signed in, as the app asks the backend', () => {
  it('asks with the app session, and hands back the email, name and picture', async () => {
    const me = { email: 'ada@example.com', name: 'Ada Lovelace', pictureUrl: 'https://pictures.example/ada.png' }
    const fetchImpl = respond(200, me)

    await expect(fetchCurrentUser({ baseUrl: BASE, token: 'the-token' }, fetchImpl)).resolves.toEqual(me)
    expect(fetchImpl).toHaveBeenCalledWith(`${BASE}/api/auth/me`, {
      headers: { Accept: 'application/json', Authorization: 'Bearer the-token' },
      signal: expect.any(AbortSignal),
    })
  })

  it('refuses an answer that does not match the schema', async () => {
    await expect(fetchCurrentUser({ baseUrl: BASE, token: 't' }, respond(200, { name: 'Ada' }))).rejects.toBeInstanceOf(
      ContractBreachError,
    )
  })
})
