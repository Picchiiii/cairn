import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

declare global {
  const __NATIVE__: boolean;
}

export const isNative = Capacitor.isNativePlatform();
export const platform = Capacitor.getPlatform(); // 'web' | 'android' | 'ios'

/** Small key/value store: SharedPreferences on Android, localStorage on the web. */
export const prefs = {
  async get(key: string): Promise<string | null> {
    if (isNative) return (await Preferences.get({ key })).value;
    return localStorage.getItem(`cairn.${key}`);
  },
  async set(key: string, value: string | null) {
    if (isNative) {
      if (value === null) await Preferences.remove({ key });
      else await Preferences.set({ key, value });
    } else if (value === null) localStorage.removeItem(`cairn.${key}`);
    else localStorage.setItem(`cairn.${key}`, value);
  },
};

export function deviceId(): string {
  let id = localStorage.getItem('cairn.deviceId');
  if (!id) {
    id = (crypto.randomUUID?.() ?? String(Math.random()).slice(2)).slice(0, 12);
    localStorage.setItem('cairn.deviceId', id);
  }
  return id;
}
