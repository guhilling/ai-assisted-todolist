import type { AndroidConfig } from 'expo/config-plugins'
import { FIREBASE_AUTO_START, withoutFirebaseAutoStart } from './firebaseAutoStart'

/** An app's manifest with its main activity and nothing else, as `expo prebuild` starts it. */
function manifest(): AndroidConfig.Manifest.AndroidManifest {
  return {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      queries: [],
      application: [{ $: { 'android:name': '.MainApplication' }, activity: [{ $: { 'android:name': '.MainActivity' } }] }],
    },
  }
}

const metaDataOf = (androidManifest: AndroidConfig.Manifest.AndroidManifest) =>
  (androidManifest.manifest.application?.[0]['meta-data'] ?? []).map((item) => item.$)

describe("Firebase's start without asking (#277)", () => {
  it("turns off Firebase Cloud Messaging's registration at every start, and Analytics' collection", () => {
    expect(metaDataOf(withoutFirebaseAutoStart(manifest()))).toEqual([
      { 'android:name': 'firebase_messaging_auto_init_enabled', 'android:value': 'false' },
      { 'android:name': 'firebase_analytics_collection_enabled', 'android:value': 'false' },
    ])
  })

  it('is added once however often prebuild applies it', () => {
    expect(metaDataOf(withoutFirebaseAutoStart(withoutFirebaseAutoStart(manifest())))).toHaveLength(2)
  })

  it('names the settings Firebase reads', () => {
    expect(FIREBASE_AUTO_START).toEqual(['firebase_messaging_auto_init_enabled', 'firebase_analytics_collection_enabled'])
  })
})
