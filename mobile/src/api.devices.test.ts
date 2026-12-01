import { RequestFailedError, SignedOutError, registerDevice } from './api'

const BASE = 'https://taskfest.example'
const caller = { baseUrl: BASE, token: 'the-token', appVersion: '1.4.0' }
const INSTALLATION = '3f2b8c1e-9a4d-4e7f-8b6a-2c5d1e0f9a7b'
const registration = { platform: 'IOS', token: '9f2c4a7e1b3d', language: 'de' } as const

/** A backend that answers with this status and no body, as the contract's 204 has none. */
function answering(status: number) {
  return jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.reject(new SyntaxError('Unexpected end of JSON input')),
  } as unknown as Response)
}

describe('registering the phone for push (#277)', () => {
  it('puts the registration under the installation’s id, as the app session, naming the release', async () => {
    const fetchImpl = answering(204)

    await expect(registerDevice(caller, INSTALLATION, registration, fetchImpl)).resolves.toBeUndefined()
    expect(fetchImpl).toHaveBeenCalledWith(`${BASE}/api/devices/${INSTALLATION}`, {
      method: 'PUT',
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer the-token',
        'Content-Type': 'application/json',
        'X-TaskFest-App': '1.4.0',
      },
      body: JSON.stringify(registration),
      signal: expect.any(AbortSignal),
    })
  })

  it('reads a refused session as signed out', async () => {
    await expect(registerDevice(caller, INSTALLATION, registration, answering(401))).rejects.toBeInstanceOf(SignedOutError)
  })

  it('fails on any other refusal, such as an older backend’s 404', async () => {
    await expect(registerDevice(caller, INSTALLATION, registration, answering(404))).rejects.toBeInstanceOf(RequestFailedError)
  })
})
