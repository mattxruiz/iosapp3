import * as Haptics from 'expo-haptics';

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** Stronger take start/stop pulse (~3 stacked impacts). Best-effort on device. */
export async function pulseRecordingHaptic(kind: 'start' | 'stop'): Promise<void> {
  try {
    const style =
      kind === 'start'
        ? Haptics.ImpactFeedbackStyle.Heavy
        : Haptics.ImpactFeedbackStyle.Rigid;
    for (let i = 0; i < 3; i += 1) {
      await Haptics.impactAsync(style);
      if (i < 2) {
        await wait(42);
      }
    }
  } catch {
    // Device / Low Power / camera may block haptics.
  }
}
