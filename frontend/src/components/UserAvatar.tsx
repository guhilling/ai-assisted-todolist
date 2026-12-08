import { useState } from 'react'
import { initialsFor } from '../initials'

type UserAvatarProps = {
  email: string
  name?: string | null
  pictureUrl?: string | null
}

/**
 * The signed-in person, as a picture or as their initials.
 *
 * Three sources in order: the provider's picture, a Gravatar the backend has already confirmed
 * exists, and initials. The first two arrive as one `pictureUrl` — the backend decides between
 * them, because only it can ask Gravatar whether an image is there.
 *
 * It is decorative on purpose: `alt=""` and `aria-hidden` on the initials, because the name or
 * email sits beside it as real text. Labelling it would make a screen reader say the name twice.
 */
function UserAvatar({ email, name, pictureUrl }: Readonly<UserAvatarProps>) {
  // Keyed by URL rather than a boolean, so a new picture is tried afresh instead of inheriting
  // the previous one's failure.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  if (pictureUrl && failedUrl !== pictureUrl) {
    return (
      <img
        className="user-avatar"
        src={pictureUrl}
        alt=""
        // A URL the backend confirmed can still 404 later, and a broken image icon is worse
        // than initials.
        onError={() => setFailedUrl(pictureUrl)}
      />
    )
  }

  return (
    <span className="user-avatar user-avatar--initials" aria-hidden="true">
      {initialsFor(email, name)}
    </span>
  )
}

export default UserAvatar
