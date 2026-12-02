/**
 * Firebase on Android started only by the app (#277), as the manifest says it.
 *
 * Firebase Cloud Messaging, which expo-notifications brings, by default registers the app's
 * installation with Google at every start: it creates a Firebase installation ID and sends it with
 * the app's version and the phone's model and Android version, whether or not notifications are
 * allowed. Gunnar's decision: it starts only when the app asks for the push token, which it does
 * once notifications are allowed (`createPush` in `src/push.ts`), and the privacy policy says so.
 * Firebase's guide turns off Analytics' collection beside it, which the app does not include; off
 * all the same, should a library ever bring it. Here rather than in the plugin so that it is
 * tested; `plugins/withoutFirebaseAutoStart.ts` applies it.
 */

import type { AndroidConfig } from 'expo/config-plugins'

/** The manifest's meta-data Firebase reads at start, each set to false. */
export const FIREBASE_AUTO_START = ['firebase_messaging_auto_init_enabled', 'firebase_analytics_collection_enabled']

/** The manifest with each of FIREBASE_AUTO_START set to false, once. */
export function withoutFirebaseAutoStart(
  androidManifest: AndroidConfig.Manifest.AndroidManifest,
): AndroidConfig.Manifest.AndroidManifest {
  for (const application of androidManifest.manifest.application ?? []) {
    const metaData = (application['meta-data'] ?? []).filter(
      (item) => !FIREBASE_AUTO_START.includes(item.$['android:name']),
    )
    for (const name of FIREBASE_AUTO_START) {
      metaData.push({ $: { 'android:name': name, 'android:value': 'false' } })
    }
    application['meta-data'] = metaData
  }
  return androidManifest
}
