import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ConfigContext, ExpoConfig } from 'expo/config'
import { withShareExtensionName } from './plugins/withShareExtensionName.ts'
import { withShareLabel } from './plugins/withShareLabel.ts'
import { withTimeZoneReceiver } from './plugins/withTimeZoneReceiver.ts'
import { withoutFirebaseAutoStart } from './plugins/withoutFirebaseAutoStart.ts'
import { withoutAppleSignIn } from './plugins/withoutAppleSignIn.ts'
import { fontFiles } from './src/fonts.ts'
import { PUSH_CHANNEL } from './src/push.ts'
import { releaseOf } from './src/release.ts'
import { SHARE_ACTIVATION_RULE } from './src/shareExtension.ts'
import { googleUrlScheme, variantOf } from './src/variants.ts'

/**
 * The app's configuration, made per build from the variant `APP_VARIANT` names (#267).
 *
 * `ios/` and `android/` are generated from this by `expo prebuild` and never committed
 * (doc/decisions/mobile-app.md), so everything native about the app is said here.
 */
export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const variant = variantOf(process.env.APP_VARIANT, process.env)
  const dev = variant.bundleId.endsWith('.dev')
  const release = releaseOf(process.env)
  // Firebase's configuration for push on Android (#277): written by the release build from the
  // environment's secret, never committed. Without it -- CI's builds, a local one -- the app builds
  // all the same, and its registration for push fails quietly.
  const googleServices = `./google-services.${process.env.APP_VARIANT ?? 'dev'}.json`
  const withFirebase = !!variant.push && existsSync(join(projectRoot ?? process.cwd(), googleServices))
  const app: ExpoConfig = {
    ...config,
    name: variant.name,
    slug: 'taskfest',
    scheme: variant.scheme,
    // The release tag sets the version (doc/releasing.md), the release run the build number
    // (doc/mobile/distribution.md); a build from a branch is 0.0.0, build 1.
    version: release.version,
    orientation: 'portrait',
    icon: './assets/icon.png',
    userInterfaceStyle: 'automatic',
    ios: {
      bundleIdentifier: variant.bundleId,
      buildNumber: String(release.buildNumber),
      // Only a signed build needs the team; the simulator builds sign nothing.
      ...(process.env.APPLE_TEAM_ID ? { appleTeamId: process.env.APPLE_TEAM_ID } : {}),
      supportsTablet: true,
      config: { usesNonExemptEncryption: false },
      // The dev build's plain HTTP to localhost; App Transport Security allows nothing else.
      ...(dev ? { infoPlist: { NSAppTransportSecurity: { NSAllowsLocalNetworking: true } } } : {}),
      // Sign in with Apple (#281), only where the build says the App ID has the capability: the
      // entitlement fails the signing of an App ID without it (doc/mobile/sign-in.md).
      ...(variant.apple ? { usesAppleSignIn: true } : {}),
    },
    android: {
      package: variant.bundleId,
      versionCode: release.buildNumber,
      adaptiveIcon: {
        backgroundColor: '#E9F5E1',
        foregroundImage: './assets/android-icon-foreground.png',
        backgroundImage: './assets/android-icon-background.png',
        monochromeImage: './assets/android-icon-monochrome.png',
      },
      predictiveBackGestureEnabled: false,
      ...(withFirebase ? { googleServicesFile: googleServices } : {}),
      // Reminders on time for whoever allows it in the system settings, from Android 14 on: without
      // it Android may bring one an hour late, and later in Doze (#665; doc/mobile/reminders.md).
      permissions: ['android.permission.SCHEDULE_EXACT_ALARM'],
      // Drawing over other apps comes with Expo's template, the app does not need it, and Play's
      // listing would show it (#608). Debug builds keep it, from a manifest of their own.
      blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW'],
    },
    plugins: [
      'expo-secure-store',
      'expo-localization',
      'expo-web-browser',
      // hilling.it's faces (#527), embedded at build time; assets/fonts/make-fonts.sh cuts them.
      [
        'expo-font',
        {
          fonts: fontFiles,
        },
      ],
      // The due-day reminders (#273) and the pushes (#277): Android shows the mark's single-colour
      // form in the status bar. The plugin adds the push entitlement, aps-environment, unless told
      // not to: qa and prod get it as "production", which TestFlight and the App Store need, and
      // FCM's default channel, the pushes' own; dev gets neither, as it has no push.
      [
        'expo-notifications',
        {
          icon: './assets/notification-icon.png',
          color: '#7fae1c',
          ...(variant.push
            ? { enableRemoteNotifications: true, mode: 'production', defaultChannel: PUSH_CHANNEL }
            : { enableRemoteNotifications: false }),
        },
      ],
      [
        'expo-build-properties',
        // Only the dev build talks plain HTTP, to the end-to-end stack on localhost. R8 shrinks and
        // obfuscates every release build, as Google Play asks of a public app (#819); CI's Maestro
        // flows run on such a build, so a class a native module needs and R8 removes shows there.
        // Its mapping file travels inside the bundle, where Google Play reads it.
        {
          android: { enableMinifyInReleaseBuilds: true, ...(dev ? { usesCleartextTraffic: true } : {}) },
          ios: {},
        },
      ],
      // Google's sign-in (#280). In every build, because the native module is linked in every build
      // and its pods only build with what the plugin adds to the Podfile. The plugin also registers
      // the URL scheme Google's iOS SDK returns to the app by, the iOS client id reversed; a build
      // without Google's client ids gets one that no Google client will ever use.
      [
        'react-native-nitro-google-signin',
        { iosUrlScheme: variant.google ? googleUrlScheme(variant.google) : 'com.googleusercontent.apps.taskfest-without-google' },
      ],
      // Sign in with Apple (#281): the entitlement, and the button in the phone's language. Expo
      // applies the plugin to every build by itself, entitlement and all; where the variant has no
      // Apple, withoutAppleSignIn below takes the entitlement out again. The native module is
      // linked in every build, and simply never called there.
      'expo-apple-authentication',
      // Attaching photos (#274): what iOS says when it asks for the camera and the library. The app
      // takes no videos, so it never asks for the microphone; Android's photo picker needs no
      // permission at all.
      [
        'expo-image-picker',
        {
          cameraPermission: 'TaskFest uses the camera to attach a photo you take to a task.',
          photosPermission: 'TaskFest opens your photos to attach one you choose to a task.',
          microphonePermission: false,
        },
      ],
      // Sharing into the app (#355, #356): offered for text and links, and for images and PDFs --
      // one, or several. A file of another type is not offered TaskFest at all. On iOS, through a
      // share extension and the App Group group.<bundle id> it shares with the app; the Apple
      // Developer portal must know both (doc/mobile/distribution.md).
      [
        'expo-sharing',
        {
          ios: { enabled: true, activationRule: SHARE_ACTIVATION_RULE },
          android: {
            enabled: true,
            singleShareMimeTypes: ['text/plain', 'image/*', 'application/pdf'],
            multipleShareMimeTypes: ['image/*', 'application/pdf'],
          },
        },
      ],
    ],
    extra: { variant },
  }
  // What the share sheets offer the app as (#355, #356), applied here rather than listed in
  // plugins: the changes must follow expo-sharing's, as plugins/withShareExtensionName.ts says.
  // The reminders follow a change of time zone on Android (#479): a receiver of the app's own.
  // Firebase registers with Google only once the app asks for the push token (#277), in every
  // build: the dev build has no Firebase to start.
  const built = withoutFirebaseAutoStart(
    withTimeZoneReceiver(withShareLabel(withShareExtensionName(app, variant.shareName), variant.shareName)),
  )
  // Without Apple, its entitlement goes again, after the plugin that adds it to every build (#281).
  return variant.apple ? built : withoutAppleSignIn(built)
}
