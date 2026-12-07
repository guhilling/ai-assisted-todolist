import { AddTaskRow, WeekView, type Task } from 'frontend'

/**
 * The board as a week (#728), a Monday in mid-March: overdue, today and the rest of the week, one
 * task done, and two after the week under Later. The view switch is the board's, so a plain one
 * stands in for it here.
 */
const TODAY = '2026-03-16'
const noop = () => {}

function task(id: number, description: string, dueDate: string, extra: Partial<Task> = {}): Task {
  return { id, description, dueDate, importance: 'MEDIUM', state: 'TODO', ...extra }
}

const TASKS: Task[] = [
  task(1, 'Send the quarterly report', '2026-03-12', { importance: 'HIGH' }),
  task(2, 'Review the login pull request', '2026-03-16', { importance: 'HIGH', dueTime: '10:00' }),
  task(3, 'Book flights for the trip', '2026-03-16'),
  task(4, 'Pay the electricity bill', '2026-03-16', { importance: 'LOW', state: 'DONE' }),
  task(5, 'Renew the car insurance', '2026-03-17'),
  task(6, 'Dentist', '2026-03-18', { dueTime: '15:00' }),
  task(7, 'Release to production', '2026-03-20', { importance: 'HIGH', dueTime: '16:00' }),
  task(8, 'Market with friends', '2026-03-21', { importance: 'LOW' }),
  task(9, 'Send the tax documents', '2026-03-27', { importance: 'HIGH' }),
  task(10, 'Car service', '2026-04-14'),
]

export function ThisWeek() {
  return (
    <WeekView
      tasks={TASKS}
      today={TODAY}
      addRow={<AddTaskRow today={TODAY} saving={false} onAdd={() => Promise.resolve(false)} />}
      viewSwitch={
        <div className="view-switch" role="group" aria-label="View">
          <button type="button" className="chip" aria-pressed={false}>
            List
          </button>
          <button type="button" className="chip chip--active" aria-pressed>
            Week
          </button>
        </div>
      }
      onToggleDone={noop}
      onDelete={noop}
      onClearCompleted={noop}
      onEdit={() => Promise.resolve(true)}
    />
  )
}
