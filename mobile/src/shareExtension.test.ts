import { readFileSync } from 'node:fs'
import { SHARE_ACTIVATION_RULE, withDisplayName, withPageTitle } from './shareExtension'

/** The iOS share extension (#356), as expo-sharing's plugin writes it and the app's plugin names it. */
const written = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
  <dict>
    <key>AppGroupId</key>
    <string>group.de.hilling.taskfest.qa</string>
    <key>CFBundleDisplayName</key>
    <string>$(PRODUCT_NAME)</string>
    <key>CFBundleName</key>
    <string>$(PRODUCT_NAME)</string>
  </dict>
</plist>`

describe('the share extension’s name in the share sheet (#356)', () => {
  it('is the app’s, not the target’s', () => {
    const named = withDisplayName(written, 'TaskFest QA')

    expect(named).toContain('<key>CFBundleDisplayName</key>\n    <string>TaskFest QA</string>')
    expect(named).toContain('<key>CFBundleName</key>\n    <string>$(PRODUCT_NAME)</string>')
  })

  it('is written as XML writes it', () => {
    expect(withDisplayName(written, 'Tasks & <more>')).toContain('<string>Tasks &amp; &lt;more&gt;</string>')
  })

  it('says so when the plugin no longer writes the name as it did', () => {
    expect(() => withDisplayName('<plist version="1.0"><dict></dict></plist>', 'TaskFest')).toThrow(
      'The share extension’s Info.plist has no CFBundleDisplayName to set.',
    )
  })
})

describe('what the share extension accepts (#356)', () => {
  it('is images, PDFs, links and text, in every item: mobile-ci.yml checks the rule against shares', () => {
    for (const type of ['public.image', 'com.adobe.pdf', 'public.url', 'public.plain-text']) {
      expect(SHARE_ACTIVATION_RULE).toContain(`UTI-CONFORMS-TO "${type}"`)
    }
  })
})

describe('where the share extension leaves a shared file for the app (#356)', () => {
  it('is a folder of its own, so two files of one name do not overwrite each other', () => {
    // expo-sharing does so itself since SDK 58; the app's plugin did before.
    const store = readFileSync(require.resolve('expo-sharing/ios/shared/ShareIntoFileStore.swift'), 'utf8')
    const template = readFileSync(require.resolve('expo-sharing/plugin/template-files/ios/ShareIntoViewController.swift'), 'utf8')

    expect(store).toContain('let directory = rootURL.appendingPathComponent(UUID().uuidString, isDirectory: true)')
    expect(store).toContain('return directory.appendingPathComponent(fileName, isDirectory: false)')
    // The extension puts every file it copies or writes there, and nowhere else.
    expect(template.match(/makeDestination\(fileName: fileName\)/g)).toHaveLength(2)
    expect(template).not.toContain('containerURL.appendingPathComponent(fileName)')
  })
})

describe('the title of a page shared with its link (#414)', () => {
  const template = readFileSync(require.resolve('expo-sharing/plugin/template-files/ios/ShareIntoViewController.swift'), 'utf8')

  it('is passed on as text beside the link, from what Safari hands the extension with it', () => {
    const changed = withPageTitle(template)

    expect(changed).toContain('item.attributedContentText?.string')
    expect(changed).toContain('SharePayload(type: .text, value: title, mimeType: "text/plain", metadata: nil)')
    // Only beside a link, and only where the item brought no text of its own.
    expect(changed).toContain('if linked && !texted')
  })

  it('says so when expo-sharing no longer reads an item as it did', () => {
    expect(() => withPageTitle('class ShareIntoViewController {}')).toThrow(
      'The share extension no longer reads a shared item where TaskFest takes the page’s title from it.',
    )
  })
})
