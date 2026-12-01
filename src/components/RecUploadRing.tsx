import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View } from 'react-native';
import type { DriveRingStatus } from '../driveUpload';

type Props = {
  status: DriveRingStatus;
  onPress: () => void;
  children: ReactNode;
};

/** Soft glow around the account avatar while Drive uploads. */
export default function RecUploadRing({ status, onPress, children }: Props) {
  const glow = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    glow.stopAnimation();

    if (status === 'idle') {
      glow.setValue(0);
      return;
    }

    if (status === 'uploading') {
      glow.setValue(0.22);
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(glow, {
            toValue: 0.4,
            duration: 1100,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
          Animated.timing(glow, {
            toValue: 0.16,
            duration: 1100,
            easing: Easing.inOut(Easing.sin),
            useNativeDriver: true,
          }),
        ]),
      );
      loop.start();
      return () => loop.stop();
    }

    glow.setValue(0.5);
    const fade = Animated.timing(glow, {
      toValue: 0,
      duration: 520,
      delay: 280,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    fade.start();
    return () => fade.stop();
  }, [status, glow]);

  const borderColor =
    status === 'uploading'
      ? 'rgba(250,250,250,0.4)'
      : status === 'success'
        ? 'rgba(74,222,128,0.45)'
        : status === 'error'
          ? 'rgba(248,113,113,0.45)'
          : 'transparent';

  return (
    <Pressable style={styles.hit} onPress={onPress}>
      <Animated.View
        pointerEvents="none"
        style={[styles.outline, { borderColor, opacity: glow }]}
      />
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  outline: {
    position: 'absolute',
    top: -4,
    left: -4,
    right: -4,
    bottom: -4,
    borderRadius: 22,
    borderWidth: 1.5,
  },
});
