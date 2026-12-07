import { TaskPopup, type Task } from 'frontend'

/**
 * The week view's popup for one task (#728). A modal `<dialog>`, so it covers the card's frame as
 * it covers the board; one story only, as for `FilePreview`: a second modal would open over the
 * first.
 */
const TODAY = '2026-03-16'
const noop = () => {}

const DENTIST: Task = {
  id: 1,
  description: 'Draft the staging rollout plan',
  dueDate: '2026-03-18',
  dueTime: '15:00',
  timeZone: null,
  importance: 'HIGH',
  state: 'TODO',
}

export function OpenTask() {
  return (
    <TaskPopup task={DENTIST} today={TODAY} onClose={noop} onToggleDone={noop} onEdit={() => Promise.resolve(true)} />
  )
}
