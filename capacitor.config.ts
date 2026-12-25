import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.cairn.planner',
  appName: 'Cairn',
  webDir: 'dist',
  android: { allowMixedContent: false, backgroundColor: '#F4F4F2' },
  plugins: {
    LocalNotifications: { smallIcon: 'ic_stat_cairn', iconColor: '#171717' },
  },
};

export default config;
