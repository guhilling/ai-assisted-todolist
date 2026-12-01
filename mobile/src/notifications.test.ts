import type { TextFile } from './keptBoard'
import { calendarOf, createExactAlarmOffer, createReminderScheduler, type ExactAlarmsApi, type NotificationsApi } from './notifications'

function memoryFile(): TextFile {
  let content: string | undefined
  return {
    get exists() {
      return content !== undefined
    },
    text: async () => content ?? '',
    write: (text) => void (content = text),
    delete: () => void (content = undefined),
  }
}

function platform(permission: { granted: boolean; canAskAgain: boolean; status: string }, answer = permission) {
  return {
    getPermissionsAsync: jest.fn().mockResolvedValue(permission),
    requestPermissionsAsync: jest.fn().mockResolvedValue(answer),
    cancelAllScheduledNotificationsAsync: jest.fn().mockResolvedValue(undefined),
    scheduleNotificationAsync: jest.fn().mockResolvedValue('id'),
    createChannel: jest.fn().mockResolvedValue(undefined),
  } satisfies NotificationsApi
}

const CHANNEL = 'Due today'
const notAsked = { granted: false, canAskAgain: true, status: 'undetermined' }
const granted = { granted: true, canAskAgain: true, status: 'granted' }
const refused = { granted: false, canAskAgain: false, status: 'denied' }

describe('the reminders, as the platform keeps them (#273)', () => {
  it('says whether reminders may be shown, may be asked for, or were refused', async () => {
    await expect(createReminderScheduler(platform(granted), memoryFile(), CHANNEL).permission()).resolves.toBe('granted')
    await expect(createReminderScheduler(platform(notAsked), memoryFile(), CHANNEL).permission()).resolves.toBe(
      'undetermined',
    )
    await expect(createReminderScheduler(platform(refused), memoryFile(), CHANNEL).permission()).resolves.toBe('denied')
  })

  it('asks the platform, with a channel for Android to name them by', async () => {
    const api = platform(notAsked, granted)

    await expect(createReminderScheduler(api, memoryFile(), CHANNEL).ask()).resolves.toBe(true)
    expect(api.createChannel).toHaveBeenCalledWith('reminders', 'Due today')
    expect(api.requestPermissionsAsync).toHaveBeenCalled()
  })

  it('replaces whatever was scheduled with the new reminders', async () => {
    const api = platform(granted)
    const at = new Date(2026, 9, 11, 8, 0)

    await createReminderScheduler(api, memoryFile(), CHANNEL).replace([{ at, title: '2 tasks due today' }])

    expect(api.cancelAllScheduledNotificationsAsync).toHaveBeenCalled()
    expect(api.scheduleNotificationAsync).toHaveBeenCalledWith({
      content: { title: '2 tasks due today' },
      trigger: { date: at, channelId: 'reminders' },
    })
  })

  it('schedules nothing without permission, but still clears what was there', async () => {
    const api = platform(refused)

    await createReminderScheduler(api, memoryFile(), CHANNEL).replace([{ at: new Date(), title: '1 task due today' }])

    expect(api.cancelAllScheduledNotificationsAsync).toHaveBeenCalled()
    expect(api.scheduleNotificationAsync).not.toHaveBeenCalled()
  })

  it('remembers that the offer was declined', async () => {
    const file = memoryFile()
    const scheduler = createReminderScheduler(platform(notAsked), file, CHANNEL)

    await expect(scheduler.answered()).resolves.toBe(false)
    await scheduler.decline()

    await expect(createReminderScheduler(platform(notAsked), file, CHANNEL).answered()).resolves.toBe(true)
  })

  it('reads Android 13’s not-asked-yet as such, though expo calls its status denied', async () => {
    // Notifications are switched off until allowed, so expo reports "denied" before any question.
    const notAskedOnAndroid = { granted: false, canAskAgain: true, status: 'denied' }

    await expect(createReminderScheduler(platform(notAskedOnAndroid), memoryFile(), CHANNEL).permission()).resolves.toBe(
      'undetermined',
    )
  })

  it('counts the offer as answered once the platform was asked, whatever it said', async () => {
    const file = memoryFile()
    const scheduler = createReminderScheduler(platform(notAsked, refused), file, CHANNEL)

    await scheduler.ask()

    // Android would ask a second time after a first refusal; the app does not.
    await expect(createReminderScheduler(platform(notAsked), file, CHANNEL).answered()).resolves.toBe(true)
  })

  it('still asks the platform when the answer cannot be kept, so the offer only comes again', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const api = platform(notAsked, granted)
    const file = { ...memoryFile(), write: () => Promise.reject(new Error('disk')) }

    await expect(createReminderScheduler(api, file, CHANNEL).ask()).resolves.toBe(true)
    expect(api.requestPermissionsAsync).toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledWith('The answered offer could not be kept', expect.any(Error))
  })

  it('replaces one set at a time, so overlapping calls never leave two behind', async () => {
    const log: string[] = []
    const api = platform(granted)
    api.cancelAllScheduledNotificationsAsync.mockImplementation(async () => void log.push('cancel'))
    api.scheduleNotificationAsync.mockImplementation(async (request: { content: { title: string } }) => {
      await Promise.resolve()
      log.push(request.content.title)
      return 'id'
    })
    const scheduler = createReminderScheduler(api, memoryFile(), CHANNEL)
    const at = new Date(2026, 9, 11, 8, 0)

    await Promise.all([scheduler.replace([{ at, title: 'A' }]), scheduler.replace([{ at, title: 'B' }])])

    expect(log).toEqual(['cancel', 'A', 'cancel', 'B'])
  })

  it('leaves the reminders alone when they have not changed', async () => {
    const api = platform(granted)
    const scheduler = createReminderScheduler(api, memoryFile(), CHANNEL)
    const reminders = [{ at: new Date(2026, 9, 11, 8, 0), title: '2 tasks due today' }]

    await scheduler.replace(reminders)
    await scheduler.replace([...reminders])

    expect(api.cancelAllScheduledNotificationsAsync).toHaveBeenCalledTimes(1)
    expect(api.scheduleNotificationAsync).toHaveBeenCalledTimes(1)
  })

  it('schedules the same reminders once they are allowed', async () => {
    const api = platform(notAsked)
    const scheduler = createReminderScheduler(api, memoryFile(), CHANNEL)
    const reminders = [{ at: new Date(2026, 9, 11, 8, 0), title: '2 tasks due today' }]

    await scheduler.replace(reminders)
    api.getPermissionsAsync.mockResolvedValue(granted)
    await scheduler.replace(reminders)

    expect(api.scheduleNotificationAsync).toHaveBeenCalledTimes(1)
  })

  it('schedules the same reminders again once told to forget them, as exact alarms may be allowed now (#665)', async () => {
    const api = platform(granted)
    const scheduler = createReminderScheduler(api, memoryFile(), CHANNEL)
    const reminders = [{ at: new Date(2026, 9, 11, 8, 0), title: '2 tasks due today' }]

    await scheduler.replace(reminders)
    scheduler.forget()
    await scheduler.replace(reminders)

    expect(api.scheduleNotificationAsync).toHaveBeenCalledTimes(2)
  })

  it('forgets only once the replacement on its way is done, which would otherwise count as scheduled', async () => {
    const api = platform(granted)
    const scheduler = createReminderScheduler(api, memoryFile(), CHANNEL)
    const reminders = [{ at: new Date(2026, 9, 11, 8, 0), title: '2 tasks due today' }]

    const first = scheduler.replace(reminders)
    scheduler.forget()
    await first
    await scheduler.replace(reminders)

    expect(api.scheduleNotificationAsync).toHaveBeenCalledTimes(2)
  })
})

describe('the wall-clock time a floating reminder carries (#479)', () => {
  it('goes along as data, for the receiver that moves it when the time zone changes', async () => {
    const api = platform(granted)
    const at = new Date(2026, 9, 11, 8, 0)

    await createReminderScheduler(api, memoryFile(), CHANNEL).replace([{ at, title: '1 task due today', wallClock: '2026-10-11T08:00' }])

    expect(api.scheduleNotificationAsync).toHaveBeenCalledWith({
      content: { title: '1 task due today', data: { wallClock: '2026-10-11T08:00' } },
      trigger: { date: at, channelId: 'reminders' },
    })
  })
})

describe('the calendar trigger a floating reminder gets on iOS (#517)', () => {
  it('is its wall-clock time, without a time zone, so it follows the phone to another zone', () => {
    expect(calendarOf(new Date(2026, 9, 11, 8, 0), '2026-10-11T08:00')).toEqual({
      year: 2026,
      month: 10,
      day: 11,
      hour: 8,
      minute: 0,
    })
  })

  it('is none for a zoned reminder, whose moment is the same everywhere', () => {
    expect(calendarOf(new Date(2026, 9, 11, 8, 0), undefined)).toBeUndefined()
  })

  it('is none when the phone’s clock skips that time, so the reminder still comes', () => {
    // 02:30 on a day that skips an hour is moved to 03:30; a calendar trigger might never match it.
    expect(calendarOf(new Date(2026, 2, 29, 3, 30), '2026-03-29T02:30')).toBeUndefined()
  })
})

describe('the offer to bring reminders on time, on Android (#665)', () => {
  function exactAlarms(permission: { granted: boolean; canAskAgain: boolean }, answer = permission) {
    return {
      getExactAlarmPermissionsAsync: jest.fn().mockResolvedValue(permission),
      requestExactAlarmPermissionsAsync: jest.fn().mockResolvedValue(answer),
    } satisfies ExactAlarmsApi
  }
  const notAllowed = { granted: false, canAskAgain: true }
  const allowed = { granted: true, canAskAgain: true }

  it('is wanted while exact alarms are not allowed but may be, until answered', async () => {
    await expect(createExactAlarmOffer(exactAlarms(notAllowed), memoryFile()).wanted()).resolves.toBe(true)
    await expect(createExactAlarmOffer(exactAlarms(allowed), memoryFile()).wanted()).resolves.toBe(false)
    // Not declared, as on a build without the permission: the setting would not open.
    await expect(createExactAlarmOffer(exactAlarms({ granted: false, canAskAgain: false }), memoryFile()).wanted()).resolves.toBe(false)
  })

  it('opens the setting, and is not made again', async () => {
    const api = exactAlarms(notAllowed, allowed)
    const file = memoryFile()

    await createExactAlarmOffer(api, file).allow()

    expect(api.requestExactAlarmPermissionsAsync).toHaveBeenCalled()
    await expect(createExactAlarmOffer(exactAlarms(notAllowed), file).wanted()).resolves.toBe(false)
  })

  it('does not ask the platform once it was answered', async () => {
    const file = memoryFile()
    await createExactAlarmOffer(exactAlarms(notAllowed), file).decline()
    const api = exactAlarms(notAllowed)

    await expect(createExactAlarmOffer(api, file).wanted()).resolves.toBe(false)
    expect(api.getExactAlarmPermissionsAsync).not.toHaveBeenCalled()
  })

  it('is not made again once declined', async () => {
    const file = memoryFile()

    await createExactAlarmOffer(exactAlarms(notAllowed), file).decline()

    await expect(createExactAlarmOffer(exactAlarms(notAllowed), file).wanted()).resolves.toBe(false)
  })

  it('still opens the setting when the answer cannot be kept, so the offer only comes again', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const api = exactAlarms(notAllowed, allowed)
    const file = { ...memoryFile(), write: () => Promise.reject(new Error('disk')) }

    await createExactAlarmOffer(api, file).allow()

    expect(api.requestExactAlarmPermissionsAsync).toHaveBeenCalled()
    expect(console.warn).toHaveBeenCalledWith('The answered offer of exact alarms could not be kept', expect.any(Error))
  })
})

describe('the offer, once it covers the pushes too (#277)', () => {
  it('is made once more to whoever declined the reminders’ offer alone', async () => {
    const file = memoryFile()
    // What a "Not now" wrote before the offer covered the pushes.
    await file.write('declined')

    await expect(createReminderScheduler(platform(notAsked), file, CHANNEL).answered()).resolves.toBe(false)
  })

  it('is not made again once that is declined', async () => {
    const file = memoryFile()
    await file.write('declined')
    await createReminderScheduler(platform(notAsked), file, CHANNEL).decline()

    await expect(createReminderScheduler(platform(notAsked), file, CHANNEL).answered()).resolves.toBe(true)
  })

  it('is not made again to whoever turned the reminders on before, whatever the phone said', async () => {
    const file = memoryFile()
    // What Turn on wrote, before as now.
    await file.write('answered')

    await expect(createReminderScheduler(platform(notAsked), file, CHANNEL).answered()).resolves.toBe(true)
  })
})
