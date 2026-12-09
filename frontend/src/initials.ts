/**
 * Up to two initials for whoever is signed in.
 *
 * Taken from the display name when there is one, because "GH" identifies a person and "G" from
 * an email barely does. Falls back to the email's local part, which is the only thing always
 * present.
 */
export function initialsFor(email: string, name?: string | null) {
  const source = name?.trim() ? name.trim() : email.split('@')[0]
  const words = source.split(/[\s._-]+/).filter(Boolean)
  return words
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase()
}
