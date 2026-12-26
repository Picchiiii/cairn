import { registerPlugin } from '@capacitor/core';

/** The Android shell's native helpers (android/app/src/main/java/app/cairn/planner/CairnBridgePlugin.java). */
export type Bridge = {
  updateWidget(o: { json: string }): Promise<void>;
  getSharedText(): Promise<{ text?: string | null }>;
  takeWidgetActions(): Promise<{ done: { id: string; at: number }[] }>;
  getLaunchRoute(): Promise<{ route?: string | null }>;
  downloadUpdate(o: { url: string; sha256: string; versionCode: number }): Promise<void>;
  addListener(ev: 'share', fn: (d: { text: string }) => void): Promise<{ remove: () => void }>;
  addListener(ev: 'route', fn: (d: { route: string }) => void): Promise<{ remove: () => void }>;
  addListener(ev: 'widgetAction', fn: () => void): Promise<{ remove: () => void }>;
  addListener(ev: 'updateProgress', fn: (d: { pct: number; bytes: number }) => void): Promise<{ remove: () => void }>;
};

export const Cairn = registerPlugin<Bridge>('CairnBridge');
