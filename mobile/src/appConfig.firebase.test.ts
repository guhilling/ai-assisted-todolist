import type { ConfigContext, ExpoConfig } from 'expo/config'
import appConfig from '../app.config'

// The plugins are written for Expo's config loader, which Jest is not; what they add is tested in
// their own modules. This one marks the config, to show it is applied.
jest.mock('../plugins/withShareExtensionName.ts', () => ({ withShareExtensionName: (config: ExpoConfig) => config }))
jest.mock('../plugins/withShareLabel.ts', () => ({ withShareLabel: (config: ExpoConfig) => config }))
jest.mock('../plugins/withTimeZoneReceiver.ts', () => ({ withTimeZoneReceiver: (config: ExpoConfig) => config }))
jest.mock('../plugins/withoutAppleSignIn.ts', () => ({ withoutAppleSignIn: (config: ExpoConfig) => config }))
jest.mock('../plugins/withoutFirebaseAutoStart.ts', () => ({
  withoutFirebaseAutoStart: (config: ExpoConfig) => ({ ...config, extra: { ...config.extra, firebaseAutoStart: false } }),
}))

describe("Firebase's start in the app's configuration (#277)", () => {
  const appVariant = process.env.APP_VARIANT

  afterEach(() => {
    process.env.APP_VARIANT = appVariant
  })

  it.each(['dev', 'qa', 'prod'])('is left to the app in the %s build', (variant) => {
    process.env.APP_VARIANT = variant

    expect(appConfig({ config: {} } as ConfigContext).extra?.firebaseAutoStart).toBe(false)
  })
})
