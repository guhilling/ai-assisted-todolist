import configPlugins, { type ConfigPlugin } from 'expo/config-plugins'
import { withoutFirebaseAutoStart as inManifest } from '../src/firebaseAutoStart.ts'

/**
 * Keeps Firebase Cloud Messaging from registering with Google at every start on Android (#277):
 * it starts when the app asks for the push token, once notifications are allowed
 * (`src/firebaseAutoStart.ts` says why).
 */
export const withoutFirebaseAutoStart: ConfigPlugin = (config) =>
  configPlugins.withAndroidManifest(config, (config) => {
    config.modResults = inManifest(config.modResults)
    return config
  })
