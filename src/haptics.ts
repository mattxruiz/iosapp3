import * as Haptics from 'expo-haptics';

/** Gentle pulse for take start / stop. Best-effort — iOS may skip while camera is hot. */
export async function pulseRecordingHaptic(kind: 'start' | 'stop'): Promise<void> {
  try {
    if (kind === 'start') {
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft);
      return;
    }
    await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  } catch {
    // Device / Low Power / camera may block haptics.
  }
}
