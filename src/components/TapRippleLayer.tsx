import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

type Ripple = {
  id: number;
  x: number;
  y: number;
};

type Props = {
  children: ReactNode;
};

function RippleDot({
  x,
  y,
  onDone,
}: {
  x: number;
  y: number;
  onDone: () => void;
}) {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(progress, {
      toValue: 1,
      duration: 320,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        onDone();
      }
    });
  }, [onDone, progress]);

  const scale = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.55, 1.55],
  });
  const opacity = progress.interpolate({
    inputRange: [0, 0.35, 1],
    outputRange: [0.42, 0.22, 0],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ripple,
        {
          left: x - 14,
          top: y - 14,
          opacity,
          transform: [{ scale }],
        },
      ]}
    />
  );
}

/** Soft tap flash at press point — does not steal gestures. */
export default function TapRippleLayer({ children }: Props) {
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const seq = useRef(0);

  return (
    <View
      style={styles.root}
      onTouchStart={(event) => {
        const { pageX, pageY } = event.nativeEvent;
        const id = ++seq.current;
        setRipples((current) => [...current.slice(-5), { id, x: pageX, y: pageY }]);
      }}
    >
      {children}
      <View style={styles.overlay} pointerEvents="none">
        {ripples.map((item) => (
          <RippleDot
            key={item.id}
            x={item.x}
            y={item.y}
            onDone={() =>
              setRipples((current) => current.filter((ripple) => ripple.id !== item.id))
            }
          />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 80,
  },
  ripple: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(250,250,250,0.55)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.65)',
  },
});
