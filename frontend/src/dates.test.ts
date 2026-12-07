/**
 * Unit tests for the due-date logic.
 *
 * Tested directly rather than through the DOM because this is the only pure logic in the
 * frontend and the only place an off-by-one can hide: the boundaries between "Tomorrow", a
 * weekday name and a plain date are all one day apart, and a month or year rollover looks
 * identical to a correct render unless it is asserted.
 */
import { describe, expect, it } from 'vitest'
import { addDays, bucketOf, daysBetween, describeDueDate, quickDates, todayIso, calendarParts, describeDueDateWithWeekday, sectionWeekday, weekdayBeside, typedDate, readTypedDate, weekStart, weekDays, isoWeek, weekSpan, shortDate, dayName } from './dates'
import { de } from './i18n/messages'

/** A Thursday, chosen so "within this week" crosses a weekend and a month end. */
const THURSDAY = '2026-10-29'

describe('daysBetween', () => {
  it('counts forwards, backwards and nowhere', () => {
    expect(daysBetween(THURSDAY, '2026-10-30')).toBe(1)
    expect(daysBetween(THURSDAY, '2026-10-28')).toBe(-1)
    expect(daysBetween(THURSDAY, THURSDAY)).toBe(0)
  })

  it('counts across a month and a year boundary', () => {
    expect(daysBetween('2026-10-31', '2026-11-01')).toBe(1)
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1)
    expect(daysBetween('2026-02-28', '2026-03-01')).toBe(1)
  })

  it('is not thrown off by a daylight saving change', () => {
    // European clocks go back on 2026-10-25. A local-midnight implementation returns 8 here.
    expect(daysBetween('2026-10-20', '2026-10-27')).toBe(7)
  })
})

describe('addDays', () => {
  it('moves forwards and backwards across boundaries', () => {
    expect(addDays(THURSDAY, 3)).toBe('2026-11-01')
    expect(addDays(THURSDAY, -29)).toBe('2026-09-30')
    expect(addDays('2026-12-30', 2)).toBe('2027-01-01')
  })

  it('handles a leap day', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29')
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
  })
})

describe('describeDueDate', () => {
  it('names the days people think in', () => {
    expect(describeDueDate(THURSDAY, THURSDAY)).toBe('Today')
    expect(describeDueDate('2026-10-30', THURSDAY)).toBe('Tomorrow')
    expect(describeDueDate('2026-10-28', THURSDAY)).toBe('Yesterday')
  })

  it('says how late an overdue task is', () => {
    expect(describeDueDate('2026-10-26', THURSDAY)).toBe('3 days ago')
    expect(describeDueDate('2026-09-29', THURSDAY)).toBe('30 days ago')
  })

  it('uses a weekday name for the rest of the week', () => {
    // Two to six days out, which here runs Saturday to Wednesday across a month end.
    expect(describeDueDate('2026-10-31', THURSDAY)).toBe('Sat')
    expect(describeDueDate('2026-11-04', THURSDAY)).toBe('Wed')
  })

  it('switches to a date once a weekday name stops being useful', () => {
    // Seven days out is the boundary: the same weekday name would be ambiguous.
    expect(describeDueDate('2026-11-05', THURSDAY)).toBe('5 Nov')
    expect(describeDueDate('2026-12-25', THURSDAY)).toBe('25 Dec')
  })

  it('includes the year only when it differs', () => {
    expect(describeDueDate('2027-01-04', THURSDAY)).toBe('4 Jan 2027')
    expect(describeDueDate('2026-11-05', THURSDAY)).not.toContain('2026')
  })
})

describe('bucketOf', () => {
  it('sorts a date into the section it belongs to', () => {
    expect(bucketOf('2026-10-01', THURSDAY)).toBe('overdue')
    expect(bucketOf('2026-10-28', THURSDAY)).toBe('overdue')
    expect(bucketOf(THURSDAY, THURSDAY)).toBe('today')
    expect(bucketOf('2026-10-30', THURSDAY)).toBe('tomorrow')
    expect(bucketOf('2026-10-31', THURSDAY)).toBe('thisWeek')
    expect(bucketOf('2026-11-04', THURSDAY)).toBe('thisWeek')
    expect(bucketOf('2026-11-05', THURSDAY)).toBe('later')
  })
})

describe('quickDates', () => {
  it('offers today, tomorrow and the next two weeks', () => {
    expect(quickDates(THURSDAY)).toEqual([
      { label: 'Today', iso: '2026-10-29' },
      { label: 'Tomorrow', iso: '2026-10-30' },
      { label: 'In 1 week', iso: '2026-11-05' },
      { label: 'In 2 weeks', iso: '2026-11-12' },
    ])
  })
})

describe('todayIso', () => {
  it('takes the local calendar day, not the UTC one', () => {
    // 23:30 on the 29th in a zone ahead of UTC is still the 29th locally, though 20:30 UTC.
    expect(todayIso(new Date(2026, 9, 29, 23, 30))).toBe('2026-10-29')
    expect(todayIso(new Date(2026, 9, 29, 0, 15))).toBe('2026-10-29')
  })
})

describe('due dates in another language', () => {
  const today = '2026-10-05'

  it('use that language’s words', () => {
    expect(describeDueDate('2026-10-05', today, de.dates, 'de-DE')).toBe('Heute')
    expect(describeDueDate('2026-10-06', today, de.dates, 'de-DE')).toBe('Morgen')
    expect(describeDueDate('2026-10-04', today, de.dates, 'de-DE')).toBe('Gestern')
    expect(describeDueDate('2026-10-02', today, de.dates, 'de-DE')).toBe('vor 3 Tagen')
  })

  it('name weekdays and dates the way that language writes them', () => {
    // "Do." in most browsers, "Do" in Node's ICU: the dot is the engine's, not ours.
    expect(describeDueDate('2026-10-08', today, de.dates, 'de-DE')).toMatch(/^Do\.?$/)
    expect(describeDueDate('2026-10-31', today, de.dates, 'de-DE')).toBe('31. Okt.')
    expect(describeDueDate('2027-01-15', today, de.dates, 'de-DE')).toBe('15. Jan. 2027')
  })

  it('offer the quick dates in that language', () => {
    expect(quickDates(today, de.dates).map((quick) => quick.label)).toEqual(['Heute', 'Morgen', 'In 1 Woche', 'In 2 Wochen'])
  })
})

describe('a calendar date written as ISO (#273)', () => {
  it('is its year, month and day', () => {
    expect(calendarParts('2026-10-09')).toEqual({ year: 2026, month: 10, day: 9 })
  })
})

describe('the weekday beside today and tomorrow (#337)', () => {
  it('names the day for today and tomorrow, which "Today" and "Tomorrow" do not', () => {
    expect(weekdayBeside(THURSDAY, THURSDAY)).toBe('Thursday')
    expect(weekdayBeside('2026-10-30', THURSDAY)).toBe('Friday')
  })

  it('has nothing to add to any other day, whose description is a weekday or a date already', () => {
    expect(weekdayBeside('2026-10-28', THURSDAY)).toBeNull()
    expect(weekdayBeside('2026-10-31', THURSDAY)).toBeNull()
  })

  it('names it in the language the board speaks', () => {
    expect(weekdayBeside(THURSDAY, THURSDAY, 'de-DE')).toBe('Donnerstag')
  })

  it('joins it to the description as one text, in the language that says it', () => {
    expect(describeDueDateWithWeekday(THURSDAY, THURSDAY)).toBe('Today · Thursday')
    expect(describeDueDateWithWeekday('2026-10-30', THURSDAY, de.dates, 'de-DE')).toBe('Morgen · Freitag')
    expect(describeDueDateWithWeekday('2026-10-28', THURSDAY)).toBe('Yesterday')
  })

  it("names Today's and Tomorrow's beside their headings, and no other section's", () => {
    expect(sectionWeekday('today', THURSDAY)).toBe('Thursday')
    expect(sectionWeekday('tomorrow', THURSDAY)).toBe('Friday')
    expect(sectionWeekday('thisWeek', THURSDAY)).toBeNull()
    expect(sectionWeekday('overdue', THURSDAY)).toBeNull()
  })
})

describe('a date typed on a desktop (#588)', () => {
  it("is written in the language's own numeric form", () => {
    expect(typedDate('2026-11-14', 'en-GB')).toBe('14/11/2026')
    expect(typedDate('2026-11-14', 'de-DE')).toBe('14.11.2026')
    expect(typedDate('', 'de-DE')).toBe('')
  })

  it("is read in the language's own form, with or without leading zeros", () => {
    expect(readTypedDate('14/11/2026', 'en-GB')).toBe('2026-11-14')
    expect(readTypedDate('4.3.2027', 'de-DE')).toBe('2027-03-04')
    expect(readTypedDate(' 04.03.2027 ', 'de-DE')).toBe('2027-03-04')
  })

  it('is read as an ISO date too, as tools and a paste from elsewhere give it', () => {
    expect(readTypedDate('2026-11-14', 'de-DE')).toBe('2026-11-14')
  })

  it('is no date when it is incomplete, in another order, or not in the calendar', () => {
    expect(readTypedDate('', 'de-DE')).toBeNull()
    expect(readTypedDate('14.11.', 'de-DE')).toBeNull()
    expect(readTypedDate('11/14/2026', 'en-GB')).toBeNull()
    expect(readTypedDate('31.02.2027', 'de-DE')).toBeNull()
    expect(readTypedDate('14.11.26', 'de-DE')).toBeNull()
    expect(readTypedDate('tomorrow', 'en-GB')).toBeNull()
  })
})

describe('the week view’s weeks (#728)', () => {
  it('starts a week on its Monday, from any day in it', () => {
    expect(weekStart('2026-12-07')).toBe('2026-12-07') // a Monday
    expect(weekStart('2026-12-10')).toBe('2026-12-07')
    expect(weekStart('2026-12-13')).toBe('2026-12-07') // the Sunday belongs to the week before it
    expect(weekStart('2027-01-01')).toBe('2026-12-28') // across a year's end
  })

  it('lists a week’s seven days from its Monday', () => {
    expect(weekDays('2026-12-28')).toEqual([
      '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
    ])
  })

  it('numbers a week as ISO 8601 does, by the year its Thursday is in', () => {
    expect(isoWeek('2026-12-07')).toBe(50)
    expect(isoWeek('2026-12-28')).toBe(53) // 2026 has 53 weeks: it begins on a Thursday
    expect(isoWeek('2027-01-03')).toBe(53)
    expect(isoWeek('2027-01-04')).toBe(1)
    expect(isoWeek('2024-12-30')).toBe(1) // the week 2025 begins in
  })

  it('says a week’s span in the language spoken, its month and year once where they are shared', () => {
    // English sets the en dash between thin spaces (U+2009), German closes it up.
    expect(weekSpan('2026-12-07', 'en-GB')).toBe('7\u2009–\u200913 December 2026')
    expect(weekSpan('2026-12-07', 'de-DE')).toBe('7.–13. Dezember 2026')
    expect(weekSpan('2026-12-28', 'en-GB')).toBe('28 December 2026\u2009–\u20093 January 2027')
  })
})

describe('the week view’s short dates (#728)', () => {
  it('names a weekday, day and month, and the year only when it is not this one', () => {
    expect(shortDate('2026-12-18', '2026-12-07', 'en-GB')).toBe('Fri 18 Dec')
    expect(shortDate('2027-01-08', '2026-12-07', 'en-GB')).toBe('Fri, 8 Jan 2027')
    expect(shortDate('2026-12-18', '2026-12-07', 'de-DE')).toBe('Fr., 18. Dez.')
  })
})

describe('a day column’s name (#728)', () => {
  it('says the weekday, the day and the month in the language spoken', () => {
    expect(dayName('2026-12-07', 'en-GB')).toBe('Monday 7 December')
    expect(dayName('2026-12-07', 'de-DE')).toBe('Montag, 7. Dezember')
  })
})
