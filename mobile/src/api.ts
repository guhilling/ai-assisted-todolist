import {
  importanceRank,
  validateAppSessionResponse,
  needsDatingBack,
  NotDatedBackError,
  restoreInput,
  storageUrl,
  validateAttachmentResponse,
  validateCurrentUserResponse,
  validateDraftResponse,
  validateLinkResponse,
  validateRefusalResponse,
  validateTaskResponse,
  validateUploadResponse,
  validateVersionResponse,
  type AccountDeletionRequest,
  type Attachment,
  type AttachmentRefusal,
  type CurrentUser,
  type DeviceRegistration,
  type Task,
  type TaskInput,
  type TaskState,
} from './web'
import { REQUEST_MS, withinLimit } from './timeLimit'

export { REQUEST_MS, TimedOutError } from './timeLimit'

/**
 * The app's side of the REST API (#267): every request carries the app session's token (#281) as
 * a bearer token, and every response is checked against the schema the backend publishes, with the
 * website's own generated validators, before anything reads it.
 */

/**
 * Where to ask, as whom, and from which release of the app, which goes along as `X-TaskFest-App`.
 * `token` is the bearer token: the app session's (#281).
 */
export type Caller = { baseUrl: string; token: string; appVersion?: string }

/** The header the app names its release in, so the backend's log can tell who still calls what. */
const APP_VERSION_HEADER = 'X-TaskFest-App'

/** How long the start waits to hear which releases the backend serves, before carrying on. */
export const VERSION_CHECK_MS = 3000

/**
 * How long a deletion Apple confirmed (#635) is waited for: the backend exchanges the code and
 * revokes at Apple, within eight seconds, before it deletes, so the usual ten seconds could give up
 * on a deletion that went through, and its code cannot be sent again.
 */
export const CONFIRMED_DELETE_MS = 25_000

/**
 * A task as the board holds it: as sent, except that an importance or state this release does not
 * know is listed in `unknown` and stands in as the least important, open value meanwhile (#268).
 */
export type BoardTask = Task & { unknown?: ('importance' | 'state')[] }

/**
 * The states this release knows; a compile error here when the backend adds one. The importances
 * it knows are the website's `importanceRank`, which has every level for the same reason.
 */
const KNOWN_STATE: Record<TaskState, true> = { TODO: true, WORKING: true, DONE: true }

/** Whether a value is one of a record's own keys -- never a name every object inherits. */
function isKnown(value: unknown, known: object) {
  return typeof value === 'string' && Object.hasOwn(known, value)
}

/** The backend refused the token: expired, revoked or never valid. The app signs in again. */
export class SignedOutError extends Error {
  constructor() {
    super('The backend no longer accepts this sign-in.')
    this.name = 'SignedOutError'
  }
}

/** The backend answered with a failure other than a refused sign-in. */
export class RequestFailedError extends Error {
  readonly status: number

  constructor(status: number) {
    super(`The backend answered ${status}.`)
    this.name = 'RequestFailedError'
    this.status = status
  }
}

/** A file refused, for the app to say why in the user's language. */
export class AttachmentRefusedError extends Error {
  readonly refusal: AttachmentRefusal

  constructor(refusal: AttachmentRefusal) {
    super(`The file was refused: ${refusal}.`)
    this.name = 'AttachmentRefusedError'
    this.refusal = refusal
  }
}

/** The backend answered with something its own schema does not allow. */
export class ContractBreachError extends Error {
  constructor(what: string) {
    super(`The backend sent ${what} that does not match its schema.`)
    this.name = 'ContractBreachError'
  }
}

/** The signed-in user's tasks. */
export async function fetchTasks(caller: Caller, fetchImpl: typeof fetch = fetch): Promise<BoardTask[]> {
  const data = await send(caller, 'GET', '/api/tasks', fetchImpl)
  if (!Array.isArray(data)) {
    throw new ContractBreachError('a task list')
  }
  return data.map(readTask)
}

/**
 * One task, checked against the schema -- tolerating an importance or state a newer backend added.
 *
 * The website always deploys with its backend and stays strict. An installed app is older than its
 * backend, and a new enum value is a compatible change (doc/releasing.md), so the app reads one it
 * does not know as unknown instead of refusing the whole board. Anything else wrong still is.
 */
function readTask(item: unknown): BoardTask {
  if (validateTaskResponse(item)) {
    return item
  }
  if (typeof item === 'object' && item !== null) {
    const record = item as Record<string, unknown>
    const unknown: ('importance' | 'state')[] = []
    const stand = { ...record }
    if (typeof record.importance === 'string' && !isKnown(record.importance, importanceRank)) {
      unknown.push('importance')
      stand.importance = 'LOW'
    }
    if (typeof record.state === 'string' && !isKnown(record.state, KNOWN_STATE)) {
      unknown.push('state')
      stand.state = 'TODO'
    }
    if (unknown.length > 0 && validateTaskResponse(stand)) {
      return { ...stand, unknown }
    }
  }
  throw new ContractBreachError('a task')
}

/** Who is signed in (#731): their email, and the name and picture the board's avatar shows. */
export async function fetchCurrentUser(caller: Caller, fetchImpl: typeof fetch = fetch): Promise<CurrentUser> {
  const data = await send(caller, 'GET', '/api/auth/me', fetchImpl)
  if (!validateCurrentUserResponse(data)) {
    throw new ContractBreachError('the signed-in user')
  }
  return data
}

/**
 * The oldest app release the backend still serves, asked without a sign-in.
 *
 * @returns the version, such as `1.1.0`
 */
export async function fetchMinimumAppVersion(
  baseUrl: string,
  appVersion: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const data = await send({ baseUrl, appVersion }, 'GET', '/api/version', fetchImpl, undefined, VERSION_CHECK_MS)
  if (!validateVersionResponse(data)) {
    throw new ContractBreachError('the running version')
  }
  return data.minimumAppVersion
}

/** Creates a task and hands it back as the backend stored it, with its new id. */
export async function createTask(caller: Caller, input: TaskInput, fetchImpl: typeof fetch = fetch): Promise<BoardTask> {
  return readTask(await send(caller, 'POST', '/api/tasks', fetchImpl, input))
}

/**
 * Starts a draft task (#381): what the add form's files upload to while it is open, out of sight
 * until it is added. A backend from before drafts refuses it -- to it the path is a task's, which
 * takes no POST, so 405 -- and the caller lets the files wait for Add, as they did before.
 */
export async function startDraft(caller: Caller, fetchImpl: typeof fetch = fetch): Promise<number> {
  const data = await send(caller, 'POST', '/api/tasks/drafts', fetchImpl)
  if (!validateDraftResponse(data)) {
    throw new ContractBreachError('a draft')
  }
  return data.id
}

/** Adds a draft as the task the form describes, with the files it holds; it keeps its id. */
export async function addDraft(caller: Caller, draftId: number, input: TaskInput, fetchImpl: typeof fetch = fetch): Promise<BoardTask> {
  return readTask(await send(caller, 'POST', `/api/tasks/drafts/${draftId}/add`, fetchImpl, input))
}

/** Discards a draft whose form was closed without Add; its files go with it. */
export async function discardDraft(caller: Caller, draftId: number, fetchImpl: typeof fetch = fetch): Promise<void> {
  await send(caller, 'DELETE', `/api/tasks/drafts/${draftId}`, fetchImpl)
}

/**
 * Saves a whole task: the backend replaces rather than patches, so the task goes back with the
 * fields that changed and the ones that did not. A past due date is accepted, as on the website.
 * The due time and time zone go back too, the task's own, so no edit drops them (#475). Left out
 * together, the backend keeps them (#497), so a task without them sends neither; a time cleared in
 * the form (#477) comes as null for both.
 */
export async function updateTask(caller: Caller, task: Task, fetchImpl: typeof fetch = fetch): Promise<BoardTask> {
  const { description, dueDate, dueTime, timeZone, importance, state } = task
  const body = { description, dueDate, dueTime, timeZone, importance, state }
  return readTask(await send(caller, 'PUT', `/api/tasks/${task.id}`, fetchImpl, body))
}

/**
 * Deletes a task. Its files stay detached on the backend for a while, for an undo. A 404 counts as
 * done: the task is gone already, a completed one past its week (#727) or one deleted on another
 * device, and gone is what was asked for.
 */
export async function deleteTask(caller: Caller, task: Task, fetchImpl: typeof fetch = fetch): Promise<void> {
  try {
    await send(caller, 'DELETE', `/api/tasks/${task.id}`, fetchImpl)
  } catch (error) {
    if (!(error instanceof RequestFailedError && error.status === 404)) {
      throw error
    }
  }
}

/**
 * Deletes the signed-in user's account with every task and file it holds (#275), as the website's
 * header does. It cannot be undone; forgetting the session is the caller's next step. An account
 * signed in with Apple goes only with the code of Apple's confirmation (#635): without it the
 * backend answers 428, a `RequestFailedError`.
 */
export async function deleteAccount(caller: Caller, fetchImpl: typeof fetch = fetch, appleAuthorizationCode?: string): Promise<void> {
  const confirmation: AccountDeletionRequest | undefined = appleAuthorizationCode ? { appleAuthorizationCode } : undefined
  await send(caller, 'DELETE', '/api/account', fetchImpl, confirmation, confirmation ? CONFIRMED_DELETE_MS : REQUEST_MS)
}

/**
 * Puts a deleted task back, with its files, by the website's own rule (`restoreInput`): a task
 * already overdue is created today and then dated back. It returns with a new id, or, when it could
 * not be dated back, throws a `NotDatedBackError` carrying the task created today (#426).
 */
export async function restoreTask(
  caller: Caller,
  task: Task,
  today: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BoardTask> {
  const created = await createTask(caller, restoreInput(task, today), fetchImpl)
  if (!needsDatingBack(created, task)) {
    return created
  }
  try {
    return await updateTask(caller, { ...created, dueDate: task.dueDate }, fetchImpl)
  } catch (cause) {
    throw new NotDatedBackError(created, cause)
  }
}

/**
 * A link that shows one of a task's files (#274), or its preview thumbnail, signed by the backend
 * for a limited time. It is handed back exactly as it came: a signed link must not be rewritten.
 *
 * It must pass the website's rule for links to storage (`storageUrl`): HTTPS, or plain HTTP to this
 * machine -- the end-to-end stack's storage. Anything else is a broken answer, not somewhere to send
 * the user.
 */
export async function attachmentLink(
  caller: Caller,
  taskId: Task['id'],
  attachmentId: Attachment['id'],
  thumbnail: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const which = thumbnail ? 'thumbnail-link' : 'link'
  const data = await send(caller, 'GET', `/api/tasks/${taskId}/attachments/${attachmentId}/${which}`, fetchImpl)
  const url = validateLinkResponse(data) ? storageUrl(data.url) : null
  if (!url) {
    throw new ContractBreachError('a link to a file')
  }
  return url
}

/** Where to upload a file announced, and its thumbnail, signed for the upload alone. */
export type Announcement = {
  attachment: Attachment
  url: string
  headers: Record<string, string>
  thumbnailUpload?: { url: string; headers: Record<string, string> }
}

/** What is announced of a file before it is uploaded. */
export type FileAnnouncement = { fileName: string; contentType: string; sizeBytes: number; thumbnailSizeBytes?: number }

/**
 * Announces a file for a task (#274), and hands back where to upload it -- and its thumbnail, when
 * one was announced -- with the headers the links were signed for. Both links must pass the
 * website's rule for links to storage.
 *
 * @throws AttachmentRefusedError when the backend refuses the file, saying why
 */
export async function announceAttachment(
  caller: Caller,
  taskId: Task['id'],
  file: FileAnnouncement,
  fetchImpl: typeof fetch = fetch,
): Promise<Announcement> {
  const data = await send(caller, 'POST', `/api/tasks/${taskId}/attachments`, fetchImpl, file)
  if (!validateUploadResponse(data)) {
    throw new ContractBreachError('an upload')
  }
  const url = storageUrl(data.url)
  const thumbnailUrl = data.thumbnailUpload ? storageUrl(data.thumbnailUpload.url) : undefined
  if (!url || thumbnailUrl === null) {
    throw new ContractBreachError('an upload')
  }
  return {
    attachment: data.attachment,
    url,
    headers: data.headers,
    ...(data.thumbnailUpload && thumbnailUrl ? { thumbnailUpload: { url: thumbnailUrl, headers: data.thumbnailUpload.headers } } : {}),
  }
}

/**
 * Says a file announced has been uploaded; the backend checks it arrived as announced and lists it
 * from then on.
 *
 * @throws AttachmentRefusedError when it did not arrive as announced (`MISMATCH`)
 */
export async function confirmAttachment(
  caller: Caller,
  taskId: Task['id'],
  attachmentId: Attachment['id'],
  fetchImpl: typeof fetch = fetch,
): Promise<Attachment> {
  const data = await send(caller, 'POST', `/api/tasks/${taskId}/attachments/${attachmentId}/confirm`, fetchImpl)
  if (!validateAttachmentResponse(data)) {
    throw new ContractBreachError('an attachment')
  }
  return data
}

/**
 * Adds a link to a task (#414): its address, and the page's title where the sharing app gave one.
 * Available at once; nothing is uploaded.
 *
 * @throws AttachmentRefusedError when the backend refuses it, saying why: the task or the user full
 */
export async function addLink(
  caller: Caller,
  taskId: Task['id'],
  link: { url: string; title: string | null },
  fetchImpl: typeof fetch = fetch,
): Promise<Attachment> {
  const body = link.title === null ? { url: link.url } : link
  const data = await send(caller, 'POST', `/api/tasks/${taskId}/attachments/links`, fetchImpl, body)
  if (!validateAttachmentResponse(data)) {
    throw new ContractBreachError('an attachment')
  }
  return data
}

/** An app session as the backend starts it (#281): its token, and when it ends. */
export type AppSession = { token: string; expiresAt: number }

/**
 * Trades a provider's ID token for an app session (#281), once: the backend refuses the same
 * token a second time. The ID token goes as the bearer token of this one request only.
 *
 * @returns the app session, its end in milliseconds since the epoch
 * @throws SignedOutError when the backend refuses the ID token
 */
export async function startAppSession(
  caller: Omit<Caller, 'token'>,
  idToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AppSession> {
  const data = await send({ ...caller, token: idToken }, 'POST', '/api/auth/app-session', fetchImpl)
  if (!validateAppSessionResponse(data)) {
    throw new ContractBreachError('an app session')
  }
  // The schema checks the format; whether this engine's Date reads every date-time it allows is
  // another matter, and a session with no end would never end.
  const expiresAt = Date.parse(data.expiresAt)
  if (Number.isNaN(expiresAt)) {
    throw new ContractBreachError('an app session')
  }
  return { token: data.token, expiresAt }
}

/** Ends the app session the caller's token names, which is how the app signs out (#281). */
export async function endAppSession(caller: Caller, fetchImpl: typeof fetch = fetch): Promise<void> {
  await send(caller, 'DELETE', '/api/auth/app-session', fetchImpl)
}

/**
 * Registers this phone for push (#277), or updates its token or language: under the installation's
 * id, for the app session the caller's token names, which the device then lasts as long as. The
 * backend answers 204, with nothing to read.
 */
export async function registerDevice(
  caller: Caller,
  installationId: string,
  registration: DeviceRegistration,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await send(caller, 'PUT', `/api/devices/${installationId}`, fetchImpl, registration)
}

/** Removes a file from its task, for good: unlike a task, a removed file has no undo. */
export async function removeAttachment(
  caller: Caller,
  taskId: Task['id'],
  attachmentId: Attachment['id'],
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  await send(caller, 'DELETE', `/api/tasks/${taskId}/attachments/${attachmentId}`, fetchImpl)
}

/**
 * One request, signed in when there is a token, and the one place requests are made and their
 * failures read: the answer's body, none for a DELETE or a 204, within `ms` or a `TimedOutError`.
 */
async function send(
  caller: Omit<Caller, 'token'> & { token?: string },
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  fetchImpl: typeof fetch,
  body?: object,
  ms = REQUEST_MS,
): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (caller.token) {
    headers.Authorization = `Bearer ${caller.token}`
  }
  if (caller.appVersion) {
    headers[APP_VERSION_HEADER] = caller.appVersion
  }
  if (body) {
    headers['Content-Type'] = 'application/json'
  }
  return withinLimit(async (signal) => {
    const init: RequestInit =
      method === 'GET'
        ? { headers, signal }
        : body
          ? { method, headers, body: JSON.stringify(body), signal }
          : { method, headers, signal }
    const response = await fetchImpl(`${caller.baseUrl}${path}`, init)
    if (response.status === 401) {
      throw new SignedOutError()
    }
    if (response.status === 422) {
      // A file refused, with the backend's reason (#274).
      const refusal: unknown = await response.json().catch(() => null)
      if (validateRefusalResponse(refusal)) {
        throw new AttachmentRefusedError(refusal.refusal)
      }
    }
    if (!response.ok) {
      throw new RequestFailedError(response.status)
    }
    return method === 'DELETE' || response.status === 204 ? undefined : response.json()
  }, ms)
}
