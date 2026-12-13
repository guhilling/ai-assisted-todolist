import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  browserZone,
  describeDueTime,
  dueClockHere,
  describeDue,
  dueZone,
  forgetZones,
  offerable,
  timeZones,
  zoneName,
  zonePickerName,
} from './dueTime'
import { de, en } from './i18n/messages'

const task = { dueDate: '2026-10-12' }

/** The phone's or browser's clock, as a fixed offset from UTC, so the tests run in any zone. */
function clockAt(offsetHours: number) {
  return (instant: Date) => {
    const shifted = new Date(instant.getTime() + offsetHours * 3_600_000)
    return { date: shifted.toISOString().slice(0, 10), time: shifted.toISOString().slice(11, 16) }
  }
}

describe('describeDueTime', () => {
  it('says nothing for a task without a time', () => {
    expect(describeDueTime(task, en.dates, 'en', clockAt(0))).toBeNull()
  })

  it('says the time alone for a task that follows wherever its owner is', () => {
    expect(describeDueTime({ ...task, dueTime: '10:00' }, en.dates, 'en', clockAt(-6))).toBe('10:00')
  })

  it('says the time alone for a zoned task that is due at the same time here', () => {
    const berlin = { ...task, dueTime: '10:00', timeZone: 'Europe/Berlin', dueAt: '2026-10-12T08:00:00Z' }
    expect(describeDueTime(berlin, en.dates, 'en', clockAt(2))).toBe('10:00')
  })

  it('says the time there and the time here when they differ', () => {
    const berlin = { ...task, dueTime: '10:00', timeZone: 'Europe/Berlin', dueAt: '2026-10-12T08:00:00Z' }
    expect(describeDueTime(berlin, en.dates, 'en', clockAt(-4))).toBe('10:00, 04:00 here')
    expect(describeDueTime(berlin, de.dates, 'de', clockAt(-4))).toBe('10:00, hier 04:00')
  })

  it('names both days when here it is due on another day', () => {
    const berlin = {
      dueDate: '2026-10-13', dueTime: '01:00', timeZone: 'Europe/Berlin', dueAt: '2026-10-12T23:00:00Z',
    }
    expect(describeDueTime(berlin, en.dates, 'en', clockAt(-4))).toBe('Tue 01:00, Mon 19:00 here')
    expect(describeDueTime(berlin, de.dates, 'de', clockAt(-4))).toBe('Di 01:00, hier Mo 19:00')
  })

  it("reads the moment by this device's own clock unless told otherwise", () => {
    // Local 10:00 on the task's day, in whatever zone the tests run in.
    const local = { ...task, dueTime: '10:00', timeZone: 'Asia/Tokyo', dueAt: new Date(2026, 9, 12, 10).toISOString() }
    expect(describeDueTime(local, en.dates, 'en')).toBe('10:00')
  })

  it('says the time there alone when the moment cannot be read', () => {
    const garbled = { ...task, dueTime: '10:00', timeZone: 'Europe/Berlin', dueAt: 'soon' }
    expect(describeDueTime(garbled, en.dates, 'en')).toBe('10:00')
  })

  it('says the time there alone when the backend could not say when that is', () => {
    const unknown = { ...task, dueTime: '10:00', timeZone: 'Europe/Berlin', dueAt: null }
    expect(describeDueTime(unknown, en.dates, 'en', clockAt(0))).toBe('10:00')
  })
})

describe('dueZone (#523)', () => {
  it("is a zoned task's city, which its row names before its date", () => {
    expect(dueZone({ ...task, dueTime: '10:00', timeZone: 'America/New_York' }, en.dates)).toBe('New York:')
    expect(dueZone({ ...task, dueTime: '10:00', timeZone: 'America/New_York' }, de.dates)).toBe('New York:')
  })

  it('is none for a task that follows wherever its owner is, or has no time', () => {
    expect(dueZone({ ...task, dueTime: '10:00' }, en.dates)).toBeNull()
    expect(dueZone({ ...task, dueTime: null, timeZone: 'Europe/Berlin' }, en.dates)).toBeNull()
  })
})

describe('zoneName', () => {
  it("is a zone's city, as people say it", () => {
    expect(zoneName('Europe/Berlin')).toBe('Berlin')
    expect(zoneName('America/New_York')).toBe('New York')
    expect(zoneName('America/Argentina/Buenos_Aires')).toBe('Buenos Aires')
  })

  it('is UTC or GMT as it is', () => {
    expect(zoneName('UTC')).toBe('UTC')
    expect(zoneName('Etc/UTC')).toBe('UTC')
    expect(zoneName('Etc/GMT')).toBe('GMT')
  })
})

describe('zonePickerName (#764)', () => {
  it('is the city, then the region it is listed under', () => {
    expect(zonePickerName('Asia/Tokyo')).toBe('Tokyo (Asia)')
    expect(zonePickerName('America/Argentina/Buenos_Aires')).toBe('Buenos Aires (America, Argentina)')
  })

  it('has spaces for underscores, in the region too', () => {
    expect(zonePickerName('America/New_York')).toBe('New York (America)')
    expect(zonePickerName('America/North_Dakota/New_Salem')).toBe('New Salem (America, North Dakota)')
  })

  it('is UTC as it is', () => {
    expect(zonePickerName('UTC')).toBe('UTC')
  })
})

describe('the zones a task can be tied to (#476)', () => {
  afterEach(() => vi.restoreAllMocks())

  it("starts from the browser's zone", () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...new Intl.DateTimeFormat().resolvedOptions(),
      timeZone: 'Asia/Tokyo',
    })
    expect(browserZone()).toBe('Asia/Tokyo')
  })

  it('starts from UTC where the browser names a fixed offset, which the backend refuses', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...new Intl.DateTimeFormat().resolvedOptions(),
      timeZone: 'Etc/GMT-2',
    })
    expect(browserZone()).toBe('UTC')
  })

  it('starts from a zone the list names differently, which the backend takes', () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...new Intl.DateTimeFormat().resolvedOptions(),
      timeZone: 'Asia/Kolkata',
    })
    expect(browserZone()).toBe('Asia/Kolkata')
    expect(offerable('GMT+1')).toBe('UTC')
    expect(offerable(null)).toBe('UTC')
  })

  it('offers no fixed offsets but UTC, and always the zone a task has', () => {
    const zones = timeZones('Mars/Olympus_Mons')
    expect(zones).toContain('Europe/Berlin')
    expect(zones).toContain('UTC')
    expect(zones).toContain('Mars/Olympus_Mons')
    expect(zones.some((zone) => zone.startsWith('Etc/'))).toBe(false)
  })

  it('lists zones in code-unit order, as the app does, not by a locale\'s collation', () => {
    const list = Intl.supportedValuesOf
    const listed = ['Europe/Berlin', 'America/Porto_Velho', 'America/Port_of_Spain', 'America/Port-au-Prince']
    Object.defineProperty(Intl, 'supportedValuesOf', { value: () => listed, configurable: true, writable: true })
    forgetZones()
    try {
      expect(timeZones('America/Panama')).toEqual([
        'America/Panama',
        'America/Port-au-Prince',
        'America/Port_of_Spain',
        'America/Porto_Velho',
        'Europe/Berlin',
        'UTC',
      ])
    } finally {
      Object.defineProperty(Intl, 'supportedValuesOf', { value: list, configurable: true, writable: true })
      forgetZones()
    }
  })

  it('offers UTC and the task\'s zone in a browser without the list', () => {
    const list = Intl.supportedValuesOf
    Object.defineProperty(Intl, 'supportedValuesOf', { value: undefined, configurable: true, writable: true })
    forgetZones()
    try {
      expect(timeZones('Europe/Berlin')).toEqual(['Europe/Berlin', 'UTC'])
    } finally {
      Object.defineProperty(Intl, 'supportedValuesOf', { value: list, configurable: true, writable: true })
      forgetZones()
    }
  })
})

describe('the time a task is due here, for ordering a day (#728)', () => {
  it('is a floating task’s own time, and a zoned task’s moment on this clock', () => {
    const base = { dueDate: '2026-12-18', dueAt: null }
    expect(dueClockHere({ ...base, dueTime: null, timeZone: null }, clockAt(1))).toBeNull()
    expect(dueClockHere({ ...base, dueTime: '10:00', timeZone: null }, clockAt(1))).toBe('10:00')
    const newYork = { dueDate: '2026-12-18', dueTime: '09:00', timeZone: 'America/New_York', dueAt: '2026-12-18T14:00:00Z' }
    expect(dueClockHere(newYork, clockAt(1))).toBe('15:00')
  })
})

describe('a due date with its time, as the week view says it (#728)', () => {
  it('says the date, and the time after it when the task has one', () => {
    expect(describeDue({ dueDate: '2026-12-18', dueTime: null, timeZone: null, dueAt: null }, '2026-12-07', en.dates, 'en-GB')).toBe('Fri 18 Dec')
    expect(describeDue({ dueDate: '2026-12-18', dueTime: '16:00', timeZone: null, dueAt: null }, '2026-12-07', en.dates, 'en-GB')).toBe(
      'Fri 18 Dec, 16:00',
    )
  })
})
