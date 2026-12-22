import type { ConfigContext, ExpoConfig } from 'expo/config'
import appConfig from '../app.config'

// The plugins are written for Expo's config loader, which Jest is not; what they add is tested in
// their own modules.
jest.mock('../plugins/withShareExtensionName.ts', () => ({ withShareExtensionName: (config: ExpoConfig) => config }))
jest.mock('../plugins/withShareLabel.ts', () => ({ withShareLabel: (config: ExpoConfig) => config }))
jest.mock('../plugins/withTimeZoneReceiver.ts', () => ({ withTimeZoneReceiver: (config: ExpoConfig) => config }))
jest.mock('../plugins/withoutAppleSignIn.ts', () => ({ withoutAppleSignIn: (config: ExpoConfig) => config }))
jest.mock('../plugins/withoutFirebaseAutoStart.ts', () => ({ withoutFirebaseAutoStart: (config: ExpoConfig) => config }))

describe('the app’s Android permissions', () => {
  it('include exact alarms, which the user may allow for reminders on time (#665)', () => {
    const config = appConfig({ config: {} } as ConfigContext)

    expect(config.android?.permissions).toContain('android.permission.SCHEDULE_EXACT_ALARM')
  })
})

describe('the app’s Android release build', () => {
  it('is shrunk and obfuscated by R8, as Google Play asks of a public app (#819)', () => {
    const plugins = appConfig({ config: {} } as ConfigContext).plugins ?? []
    const buildProperties = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties')

    expect(buildProperties?.[1]).toMatchObject({ android: { enableMinifyInReleaseBuilds: true } })
  })
})

describe('push in the app’s configuration (#277)', () => {
  const { mkdtempSync, rmSync, writeFileSync } = jest.requireActual<typeof import('fs')>('fs')
  const { tmpdir } = jest.requireActual<typeof import('os')>('os')
  const { join } = jest.requireActual<typeof import('path')>('path')
  let projectRoot: string
  const appVariant = process.env.APP_VARIANT

  beforeEach(() => {
    projectRoot = mkdtempSync(join(tmpdir(), 'taskfest-config-'))
  })

  afterEach(() => {
    rmSync(projectRoot, { recursive: true, force: true })
    if (appVariant === undefined) {
      delete process.env.APP_VARIANT
    } else {
      process.env.APP_VARIANT = appVariant
    }
  })

  function configOf(variant: string): ExpoConfig {
    process.env.APP_VARIANT = variant
    return appConfig({ config: {}, projectRoot } as unknown as ConfigContext)
  }

  function notificationsOptions(config: ExpoConfig) {
    const plugin = (config.plugins ?? []).find((each) => Array.isArray(each) && each[0] === 'expo-notifications')
    return (plugin as [string, Record<string, unknown>])[1]
  }

  it('gives qa and prod the push entitlement for TestFlight and the App Store, and FCM’s channel', () => {
    for (const variant of ['qa', 'prod']) {
      expect(notificationsOptions(configOf(variant))).toMatchObject({
        enableRemoteNotifications: true,
        mode: 'production',
        defaultChannel: 'changes',
      })
    }
  })

  it('gives dev none of it: its unsigned simulator build has no push', () => {
    const options = notificationsOptions(configOf('dev'))

    expect(options.enableRemoteNotifications).toBe(false)
    expect(options).not.toHaveProperty('mode')
    expect(options).not.toHaveProperty('defaultChannel')
  })

  it('keeps the reminders’ icon and colour in every variant', () => {
    for (const variant of ['dev', 'qa', 'prod']) {
      expect(notificationsOptions(configOf(variant))).toMatchObject({ icon: './assets/notification-icon.png', color: '#7fae1c' })
    }
  })

  it('names the variant’s Firebase configuration where the release build wrote it', () => {
    writeFileSync(join(projectRoot, 'google-services.qa.json'), '{}')
    writeFileSync(join(projectRoot, 'google-services.prod.json'), '{}')

    expect(configOf('qa').android?.googleServicesFile).toBe('./google-services.qa.json')
    expect(configOf('prod').android?.googleServicesFile).toBe('./google-services.prod.json')
  })

  it('names none where there is no such file: CI’s and local builds carry on without push', () => {
    writeFileSync(join(projectRoot, 'google-services.prod.json'), '{}')

    expect(configOf('qa').android).not.toHaveProperty('googleServicesFile')
  })

  it('names none for dev, even with a file there', () => {
    writeFileSync(join(projectRoot, 'google-services.dev.json'), '{}')

    expect(configOf('dev').android).not.toHaveProperty('googleServicesFile')
  })
})
