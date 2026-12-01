import { Platform } from 'react-native';
import * as IntentLauncher from 'expo-intent-launcher';

/**
 * Leave BlacRec for the phone home screen (Android).
 * iOS: no-op — UIApplication.suspend freezes the process and kills the take.
 */
export async function goToPhoneHome(): Promise<void> {
  if (Platform.OS === 'android') {
    await IntentLauncher.startActivityAsync('android.intent.action.MAIN', {
      category: 'android.intent.category.HOME',
    });
  }
}
