import { REQUEST_MS, SLOWEST_BYTES_PER_SECOND, transferMs, withinTime } from './timeLimit'

/**
 * How long a file's transfer is waited for (#432): a request's time, and as long again as the
 * slowest connection waited for takes over the file -- so a large file on a slow line still
 * arrives, and a hung one still ends.
 */
describe('the time a transfer may take (#432)', () => {
  it("is a request's time for a file of nothing", () => {
    expect(transferMs(0)).toBe(REQUEST_MS)
  })

  it('grows with the file, at the slowest rate waited for', () => {
    expect(transferMs(SLOWEST_BYTES_PER_SECOND * 30)).toBe(REQUEST_MS + 30_000)
  })

  it('counts a part of a second as a whole one', () => {
    expect(transferMs(1)).toBe(REQUEST_MS + 1000)
  })

  it('ends within three minutes for the largest file the backend takes', () => {
    expect(transferMs(10 * 1024 * 1024)).toBeLessThanOrEqual(180_000)
  })
})

/**
 * What is waited for only so long, and then gone on from (#268, #699): the start's check of the
 * releases the backend serves, and the clearing of the reminders.
 */
describe('waiting only so long', () => {
  afterEach(() => jest.useRealTimers())

  it('hands back the answer that comes in time', async () => {
    await expect(withinTime(Promise.resolve('1.9.1'), 3000)).resolves.toBe('1.9.1')
  })

  it('hands back nothing once the time is up', async () => {
    jest.useFakeTimers()
    const waiting = withinTime(new Promise<string>(() => undefined), 3000)

    jest.advanceTimersByTime(3000)

    await expect(waiting).resolves.toBeNull()
  })

  it('hands back nothing at once for a failure, rather than at the end of the time', async () => {
    jest.useFakeTimers()

    await expect(withinTime(Promise.reject(new Error('offline')), 3000)).resolves.toBeNull()
  })
})
