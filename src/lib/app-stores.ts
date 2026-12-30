// The Songdance member app in the two stores, and which one a visitor's device
// should be sent to. Used by songdance.co/app (the short address for posts and
// the Instagram bio: an iPhone goes to the App Store, an Android phone to
// Google Play, a computer gets both and the web) and by the app card on
// /links. Jacob, 22 Dec 2026: "depending on the device visiting it shows the
// right link to the right store".
//
// Ids: the App Store's is the app record's (`ascAppId` in songdance-app's
// apps/app/eas.json), Google Play's is the Android package (`co.songdance.app`).

export const APP_STORE_URL = 'https://apps.apple.com/app/songdance/id6815650505';
export const GOOGLE_PLAY_URL = 'https://play.google.com/store/apps/details?id=co.songdance.app';
/** The same app in a browser, for a computer and as the way in without a store. */
export const APP_WEB_URL = 'https://circle.songdance.co';

export type AppPlatform = 'ios' | 'android' | 'other';

/**
 * Which store a user agent belongs to. Android is tested first: some Android
 * browsers mention "like iPhone" nowhere, but a few in-app browsers carry both
 * words, and the Android one is then the phone in the hand. An iPad on iPadOS
 * 13+ says "Macintosh" like a Mac, so on the server it reads as `other` (both
 * stores shown); the pages correct that in the browser by its touch screen.
 */
export function appPlatform(userAgent: string | null | undefined): AppPlatform {
  const ua = userAgent ?? '';
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  return 'other';
}

/** The store page for a platform, or null where both are offered. */
export function storeUrlFor(platform: AppPlatform): string | null {
  if (platform === 'ios') return APP_STORE_URL;
  if (platform === 'android') return GOOGLE_PLAY_URL;
  return null;
}
