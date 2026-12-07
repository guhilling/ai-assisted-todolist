import { describe, expect, it } from 'vitest'
import { columnsFor, shownDays } from './weekLayout'

describe('the days the week view has room for (#728)', () => {
  it('steps the columns down with the width, as Gunnar’s design does', () => {
    expect(columnsFor(1400)).toBe(6)
    expect(columnsFor(1259)).toBe(5)
    expect(columnsFor(1000)).toBe(4)
    expect(columnsFor(800)).toBe(3)
    expect(columnsFor(500)).toBe(2)
    expect(columnsFor(390)).toBe(1)
  })

  it('takes a width not measured yet as room for every day', () => {
    expect(columnsFor(0)).toBe(6)
  })

  it('shows the whole week in six columns, the weekend sharing one', () => {
    expect(shownDays('2026-12-07', '2026-12-09', 6)).toHaveLength(7)
  })

  it('starts this week at today when fewer fit, another week at its Monday', () => {
    expect(shownDays('2026-12-07', '2026-12-09', 2)).toEqual(['2026-12-09', '2026-12-10'])
    expect(shownDays('2026-12-14', '2026-12-09', 2)).toEqual(['2026-12-14', '2026-12-15'])
  })
})
