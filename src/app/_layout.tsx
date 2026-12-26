import { DarkTheme, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import AppTabs from '@/components/app-tabs';
import { ToastHost } from '@/components/toast-host';
import { useMqtt } from '@/hooks/useMqtt';

function MqttConnector() {
  useMqtt();
  return null;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider value={DarkTheme}>
        <StatusBar style="light" />
        <MqttConnector />
        <AppTabs />
        <ToastHost />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
