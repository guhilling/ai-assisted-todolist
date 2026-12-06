import { FilePreview } from 'frontend'

/**
 * The large preview is a modal `<dialog>`, so it covers the card's whole frame as it covers the
 * board's window. One story only: a second modal would open over the first.
 *
 * The photo is a data URI, for the same reason as `UserAvatar`'s and `AttachmentList`'s: a real
 * link would not load offline, and the card would quietly show a broken image.
 */
const PHOTO =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">' +
      '<rect width="640" height="400" fill="#a6d8f5"/>' +
      '<rect y="250" width="640" height="150" fill="#7eae2a"/>' +
      '<circle cx="500" cy="110" r="46" fill="#ffffff"/>' +
      '</svg>',
  )

const noop = () => {}

export function Photo() {
  return (
    <FilePreview
      file={{ fileName: 'garden-before.jpg', contentType: 'image/jpeg', url: PHOTO }}
      link={() => Promise.resolve(PHOTO)}
      onClose={noop}
      inlinePdf={false}
    />
  )
}
