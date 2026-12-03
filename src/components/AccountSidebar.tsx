import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  Easing,
  Image,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Slider from '@react-native-community/slider';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import Svg, { Path } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  APP_ICON_TEMPLATES,
  applyAppIcon,
  canChangeAppIcon,
  currentAppIconName,
  type AppIconTemplateId,
} from '../appIcon';
import { useAuth } from '../auth/AuthContext';
import {
  DAILY_QUOTA_SECONDS,
  SUPPORT_CONTACT_LINK,
  UNLIMITED_PRICE_LABEL,
} from '../config';
import type { Settings } from '../settings';

type Props = {
  open: boolean;
  onClose: () => void;
  settings: Settings;
  onChangeSettings: (updater: (current: Settings) => Settings) => void;
  onOpenRecordings: () => void;
};

const PANEL_WIDTH = Math.min(340, Dimensions.get('window').width * 0.78);

function MailIcon({ color = '#e4e4e7' }: { color?: string }) {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 6.5A1.5 1.5 0 0 1 5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-11Z"
        stroke={color}
        strokeWidth={1.6}
      />
      <Path
        d="m5 7 7 5.5L19 7"
        stroke={color}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export default function AccountSidebar({
  open,
  onClose,
  settings,
  onChangeSettings,
  onOpenRecordings,
}: Props) {
  const insets = useSafeAreaInsets();
  const {
    user,
    quota,
    quotaLabel,
    signingIn,
    signInWithGoogle,
    signOut,
    flushUploads,
    refreshQuota,
    unlockUnlimited,
  } = useAuth();

  const [refreshing, setRefreshing] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [iconBusy, setIconBusy] = useState(false);
  const [activeIcon, setActiveIcon] = useState<string | null>(null);
  const [buying, setBuying] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);

  const translateX = useRef(new Animated.Value(0)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const closingRef = useRef(false);

  useEffect(() => {
    if (open) {
      closingRef.current = false;
      translateX.setValue(0);
      setActiveIcon(currentAppIconName());
    }
  }, [open, translateX]);

  async function pickIcon(name: AppIconTemplateId | null) {
    if (!unlimited) {
      setBuyOpen(true);
      return;
    }
    if (iconBusy) {
      return;
    }
    setIconBusy(true);
    try {
      await applyAppIcon(name);
      setActiveIcon(name);
    } catch (error) {
      Alert.alert(
        'Icon change failed',
        error instanceof Error ? error.message : 'Unknown error',
      );
    } finally {
      setIconBusy(false);
    }
  }

  async function pickCustomIconImage() {
    if (!unlimited) {
      setBuyOpen(true);
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 1,
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (result.canceled || !result.assets[0]) {
      return;
    }
    Alert.alert(
      'Custom Home icon',
      'Apple only allows Home Screen icons that ship inside the app build. Pick templates 1–5 for a live icon change. Your photo can’t become the Springboard icon without a new IPA.',
    );
  }

  useEffect(() => {
    if (!refreshing) {
      spin.stopAnimation();
      spin.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [refreshing, spin]);

  // Panel is on the RIGHT — swipe right (positive dx) to dismiss.
  const panRef = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dx) > 6 && Math.abs(g.dx) > Math.abs(g.dy) * 1.1,
      onMoveShouldSetPanResponderCapture: (_, g) =>
        Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.2,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => {
        if (g.dx > 0) {
          translateX.setValue(g.dx);
        }
      },
      onPanResponderRelease: (_, g) => {
        const shouldClose = g.dx > 72 || g.vx > 0.55;
        if (shouldClose) {
          closingRef.current = true;
          Animated.timing(translateX, {
            toValue: PANEL_WIDTH,
            duration: 180,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }).start(() => {
            translateX.setValue(0);
            onClose();
          });
        } else {
          Animated.spring(translateX, {
            toValue: 0,
            useNativeDriver: true,
            bounciness: 0,
            speed: 18,
          }).start();
        }
      },
    }),
  );

  const used = quota?.secondsUsed ?? 0;
  const unlimited = Boolean(quota?.unlimited);
  const pct = unlimited
    ? 0
    : Math.min(100, Math.round((used / DAILY_QUOTA_SECONDS) * 100));

  async function onRefresh() {
    setRefreshing(true);
    const started = Date.now();
    try {
      await Promise.race([
        Promise.all([refreshQuota(), flushUploads()]),
        sleep(2000),
      ]);
    } finally {
      const elapsed = Date.now() - started;
      if (elapsed < 200) {
        await sleep(200 - elapsed);
      }
      setRefreshing(false);
    }
  }

  async function copySupportLink() {
    await Clipboard.setStringAsync(SUPPORT_CONTACT_LINK);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }

  async function confirmUnlock() {
    if (!user || buying) {
      return;
    }
    setBuying(true);
    try {
      await unlockUnlimited();
      setBuyOpen(false);
    } finally {
      setBuying(false);
    }
  }

  const spinRotate = spin.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  return (
    <Modal visible={open} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <Animated.View
          style={[
            styles.panel,
            {
              width: PANEL_WIDTH,
              paddingTop: insets.top + 12,
              paddingBottom: insets.bottom + 16,
              transform: [{ translateX }],
            },
          ]}
          {...panRef.current.panHandlers}
        >
          <Text style={styles.title}>Account</Text>

          {user ? (
            <View style={styles.card}>
              {user.photoURL ? (
                <Image source={{ uri: user.photoURL }} style={styles.avatar} />
              ) : (
                <View style={[styles.avatar, styles.avatarFallback]}>
                  <Text style={styles.avatarLetter}>
                    {(user.displayName ?? user.email ?? '?').slice(0, 1).toUpperCase()}
                  </Text>
                </View>
              )}
              <View style={styles.meta}>
                <Text style={styles.name} numberOfLines={1}>
                  {user.displayName ?? 'Signed in'}
                </Text>
                <Text style={styles.email} numberOfLines={1}>
                  {user.email}
                </Text>
              </View>
            </View>
          ) : (
            <Text style={styles.muted}>Not signed in</Text>
          )}

          <Text style={styles.label}>Recording limit resets daily</Text>
          <Text style={styles.quota}>{quotaLabel}</Text>
          {!unlimited ? (
            <>
              <View style={styles.barTrack}>
                <View style={[styles.barFill, { width: `${pct}%` }]} />
              </View>
              <Text style={styles.muted}>
                {Math.floor(used / 60)}m used of {DAILY_QUOTA_SECONDS / 60}m this window
              </Text>
            </>
          ) : (
            <Text style={styles.muted}>Lifetime unlimited — no daily cap</Text>
          )}

          {!unlimited && user ? (
            <Pressable style={styles.unlock} onPress={() => setBuyOpen(true)}>
              <Text style={styles.unlockLabel}>
                Unlock unlimited · {UNLIMITED_PRICE_LABEL}
              </Text>
              <Text style={styles.unlockSub}>One-time · forever</Text>
            </Pressable>
          ) : null}

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            bounces={false}
            showsVerticalScrollIndicator={false}
          >
          <Pressable style={styles.secondary} onPress={() => void onRefresh()}>
            <Text style={styles.secondaryLabel}>Refresh</Text>
          </Pressable>

          <Pressable
            style={styles.secondary}
            onPress={() => {
              onClose();
              onOpenRecordings();
            }}
          >
            <Text style={styles.secondaryLabel}>Recordings</Text>
          </Pressable>

          <Text style={styles.label}>Home Screen icon · Unlimited</Text>
          {!unlimited ? (
            <Pressable style={styles.secondary} onPress={() => setBuyOpen(true)}>
              <Text style={styles.secondaryLabel}>Unlock to change app icon</Text>
            </Pressable>
          ) : (
            <>
              <Text style={styles.muted}>
                Templates 1–5 (popular-app styles). Default restores BlacRec.
                {canChangeAppIcon() ? '' : ' Needs a rebuilt install.'}
              </Text>
              <View style={styles.iconRow}>
                <Pressable
                  style={[
                    styles.iconChip,
                    activeIcon == null && styles.iconChipOn,
                  ]}
                  disabled={iconBusy}
                  onPress={() => void pickIcon(null)}
                >
                  <Image source={require('../../assets/icon.png')} style={styles.iconPreview} />
                  <Text style={styles.iconChipLabel}>Default</Text>
                </Pressable>
                {APP_ICON_TEMPLATES.map((item) => {
                  const on = activeIcon === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      style={[styles.iconChip, on && styles.iconChipOn]}
                      disabled={iconBusy}
                      onPress={() => void pickIcon(item.id)}
                    >
                      <Image source={item.preview} style={styles.iconPreview} />
                      <Text style={styles.iconChipLabel}>{item.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <Pressable
                style={styles.secondary}
                disabled={iconBusy}
                onPress={() => void pickCustomIconImage()}
              >
                <Text style={styles.secondaryLabel}>
                  {iconBusy ? 'Changing…' : 'Custom image…'}
                </Text>
              </Pressable>
            </>
          )}

          <Text style={styles.label}>Auto-save to Photos</Text>
          <OptionRow
            options={[
              { id: 'on', label: 'On' },
              { id: 'off', label: 'Off' },
            ]}
            selected={settings.autoSaveToPhotos ? 'on' : 'off'}
            onSelect={(value) =>
              onChangeSettings((current) => ({
                ...current,
                autoSaveToPhotos: value === 'on',
              }))
            }
          />

          <Text style={styles.label}>
            Auto-split · {settings.splitMinutes <= 0 ? 'Off' : `${settings.splitMinutes} min`}
          </Text>
          <Slider
            style={{ width: '100%', height: 36 }}
            minimumValue={0}
            maximumValue={60}
            step={1}
            value={settings.splitMinutes}
            minimumTrackTintColor="#e4e4e7"
            maximumTrackTintColor="#3f3f46"
            thumbTintColor="#fafafa"
            onValueChange={(value) =>
              onChangeSettings((current) => ({
                ...current,
                splitMinutes: Math.round(value),
              }))
            }
          />
          <Text style={styles.muted}>0 = off. Splits long takes into chunks.</Text>

          <Text style={styles.label}>Battery saver</Text>
          <OptionRow
            options={[
              { id: 'on', label: 'On' },
              { id: 'off', label: 'Off' },
            ]}
            selected={settings.batterySaver ? 'on' : 'off'}
            onSelect={(value) =>
              onChangeSettings((current) => ({
                ...current,
                batterySaver: value === 'on',
              }))
            }
          />

          <Text style={styles.label}>Recording haptics</Text>
          <OptionRow
            options={[
              { id: 'on', label: 'On' },
              { id: 'off', label: 'Off' },
            ]}
            selected={settings.recordingHaptics ? 'on' : 'off'}
            onSelect={(value) =>
              onChangeSettings((current) => ({
                ...current,
                recordingHaptics: value === 'on',
              }))
            }
          />
          <Text style={styles.muted}>Vibrate when a take starts or stops.</Text>

          <Text style={styles.label}>Video watermark</Text>
          {unlimited ? (
            <>
              <OptionRow
                options={[
                  { id: 'on', label: 'On' },
                  { id: 'off', label: 'Off' },
                ]}
                selected={settings.watermarkOnVideos ? 'on' : 'off'}
                onSelect={(value) =>
                  onChangeSettings((current) => ({
                    ...current,
                    watermarkOnVideos: value === 'on',
                  }))
                }
              />
              <Text style={styles.muted}>www.blacrec.com on playback (Unlimited).</Text>
            </>
          ) : (
            <Text style={styles.muted}>
              Always on for free. Unlock Unlimited to hide www.blacrec.com.
            </Text>
          )}

          <Text style={styles.label}>App lock</Text>
          <OptionRow
            options={[
              { id: 'off', label: 'Off' },
              { id: 'on', label: 'On' },
            ]}
            selected={settings.appLockEnabled ? 'on' : 'off'}
            onSelect={(value) =>
              onChangeSettings((current) => ({
                ...current,
                // Lock only arms with a passcode of at least 4 digits.
                appLockEnabled: value === 'on' && current.appLockPin.length >= 4,
              }))
            }
          />
          <TextInput
            style={styles.pinInput}
            value={settings.appLockPin}
            onChangeText={(raw) => {
              const appLockPin = raw.replace(/[^0-9]/g, '').slice(0, 6);
              onChangeSettings((current) => ({
                ...current,
                appLockPin,
                appLockEnabled: current.appLockEnabled && appLockPin.length >= 4,
              }));
            }}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={6}
            placeholder="Passcode (min 4 digits)"
            placeholderTextColor="#71717a"
          />
          <Text style={styles.muted}>
            {settings.appLockPin.length < 4
              ? `At least 4 digits required (${settings.appLockPin.length}/4)`
              : `Passcode set · ${settings.appLockPin.length} digits`}
          </Text>

          {user ? (
            <Pressable
              style={styles.danger}
              onPress={() => {
                void signOut().then(onClose);
              }}
            >
              <Text style={styles.dangerLabel}>Sign out</Text>
            </Pressable>
          ) : (
            <Pressable
              style={styles.primary}
              disabled={signingIn}
              onPress={() => void signInWithGoogle()}
            >
              <Text style={styles.primaryLabel}>
                {signingIn ? 'Signing in…' : 'Sign in with Google'}
              </Text>
            </Pressable>
          )}
          </ScrollView>

          <Pressable
            style={styles.support}
            onPress={() => {
              setCopied(false);
              setSupportOpen(true);
            }}
          >
            <MailIcon />
            <Text style={styles.supportLabel}>Contact support</Text>
          </Pressable>
        </Animated.View>
      </View>

      {refreshing ? (
        <View style={styles.refreshOverlay} pointerEvents="none">
          <View style={styles.refreshCard}>
            <Animated.View style={{ transform: [{ rotate: spinRotate }] }}>
              <View style={styles.spinnerRing} />
            </Animated.View>
            <Text style={styles.refreshText}>Refreshing</Text>
          </View>
        </View>
      ) : null}

      {supportOpen ? (
        <Pressable style={styles.popupRoot} onPress={() => setSupportOpen(false)}>
          <Pressable style={styles.popupCard} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.popupTitle}>Contact support</Text>
            <Text style={styles.popupBody}>Copy the link below, then reach out anytime.</Text>
            <Pressable style={styles.linkChip} onPress={() => void copySupportLink()}>
              <Text style={styles.linkText} numberOfLines={2}>
                {SUPPORT_CONTACT_LINK}
              </Text>
              <Text style={styles.copyHint}>{copied ? 'Copied' : 'Tap to copy'}</Text>
            </Pressable>
            <Text style={styles.popupDismiss}>Tap anywhere to close</Text>
          </Pressable>
        </Pressable>
      ) : null}

      {buyOpen ? (
        <Pressable style={styles.popupRoot} onPress={() => !buying && setBuyOpen(false)}>
          <Pressable style={styles.popupCard} onPress={(e) => e.stopPropagation()}>
            <Text style={styles.popupTitle}>Unlimited recording</Text>
            <Text style={styles.popupBody}>
              One-time {UNLIMITED_PRICE_LABEL}. Removes the 30-minute / 24h cap for life on this
              account.
            </Text>
            <Pressable
              style={[styles.primary, buying && { opacity: 0.6 }]}
              disabled={buying}
              onPress={() => void confirmUnlock()}
            >
              {buying ? (
                <ActivityIndicator color="#0a0a0a" />
              ) : (
                <Text style={styles.primaryLabel}>Unlock · {UNLIMITED_PRICE_LABEL}</Text>
              )}
            </Pressable>
            <Text style={styles.popupDismiss}>Tap outside to cancel</Text>
          </Pressable>
        </Pressable>
      ) : null}
    </Modal>
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function OptionRow({
  options,
  selected,
  onSelect,
}: {
  options: { id: string; label: string }[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  return (
    <View style={styles.row}>
      {options.map((option) => {
        const active = option.id === selected;
        return (
          <Pressable
            key={option.id}
            style={[styles.chip, active && styles.chipActive]}
            onPress={() => onSelect(option.id)}
          >
            <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  backdrop: {
    flex: 1,
  },
  panel: {
    alignSelf: 'stretch',
    backgroundColor: '#121214',
    borderLeftWidth: StyleSheet.hairlineWidth,
    borderLeftColor: '#27272a',
    paddingHorizontal: 18,
    gap: 10,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    gap: 10,
    paddingBottom: 12,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    backgroundColor: '#2a2a2e',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipActive: { backgroundColor: '#e4e4e7' },
  chipLabel: { color: '#f4f4f5', fontSize: 12, fontWeight: '600' },
  chipLabelActive: { color: '#111' },
  pinInput: {
    borderRadius: 10,
    backgroundColor: '#1c1c1e',
    color: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  title: {
    color: '#fafafa',
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 6,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 8,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  avatarFallback: {
    backgroundColor: '#3f3f46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLetter: {
    color: '#fafafa',
    fontSize: 18,
    fontWeight: '700',
  },
  meta: {
    flex: 1,
  },
  name: {
    color: '#fafafa',
    fontSize: 16,
    fontWeight: '600',
  },
  email: {
    color: '#a1a1aa',
    fontSize: 13,
  },
  label: {
    color: '#a1a1aa',
    fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 8,
  },
  quota: {
    color: '#fafafa',
    fontSize: 28,
    fontWeight: '700',
  },
  barTrack: {
    height: 8,
    borderRadius: 4,
    backgroundColor: '#27272a',
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    backgroundColor: '#e4e4e7',
  },
  muted: {
    color: '#71717a',
    fontSize: 13,
  },
  unlock: {
    marginTop: 4,
    backgroundColor: '#fafafa',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  unlockLabel: {
    color: '#0a0a0a',
    fontWeight: '700',
    fontSize: 15,
  },
  unlockSub: {
    color: '#52525b',
    fontSize: 11,
    marginTop: 2,
  },
  primary: {
    marginTop: 12,
    backgroundColor: '#fafafa',
    borderRadius: 10,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryLabel: {
    color: '#0a0a0a',
    fontWeight: '700',
  },
  secondary: {
    marginTop: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#3f3f46',
    borderRadius: 10,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryLabel: {
    color: '#e4e4e7',
    fontWeight: '600',
  },
  iconRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  iconChip: {
    width: 72,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#3f3f46',
    backgroundColor: '#1a1a1d',
  },
  iconChipOn: {
    borderColor: '#e4e4e7',
    backgroundColor: '#27272a',
  },
  iconPreview: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  iconChipLabel: {
    color: '#a1a1aa',
    fontSize: 11,
    fontWeight: '700',
  },
  danger: {
    marginTop: 8,
    borderRadius: 10,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#3f1d1d',
  },
  dangerLabel: {
    color: '#fecaca',
    fontWeight: '700',
  },
  support: {
    marginTop: 'auto',
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  supportLabel: {
    color: '#e4e4e7',
    fontWeight: '600',
    fontSize: 14,
  },
  refreshOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.35)',
    zIndex: 20,
  },
  refreshCard: {
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(24,24,27,0.92)',
    borderRadius: 16,
    paddingHorizontal: 28,
    paddingVertical: 22,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  spinnerRing: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 2.5,
    borderColor: 'rgba(250,250,250,0.18)',
    borderTopColor: '#fafafa',
  },
  refreshText: {
    color: '#a1a1aa',
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  popupRoot: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.55)',
    zIndex: 30,
    paddingHorizontal: 28,
  },
  popupCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#18181b',
    borderRadius: 16,
    padding: 22,
    gap: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  popupTitle: {
    color: '#fafafa',
    fontSize: 18,
    fontWeight: '700',
  },
  popupBody: {
    color: '#a1a1aa',
    fontSize: 14,
    lineHeight: 20,
  },
  linkChip: {
    backgroundColor: '#27272a',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 6,
  },
  linkText: {
    color: '#e4e4e7',
    fontSize: 13,
    fontWeight: '500',
  },
  copyHint: {
    color: '#71717a',
    fontSize: 11,
    fontWeight: '600',
  },
  popupDismiss: {
    color: '#52525b',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 4,
  },
});
