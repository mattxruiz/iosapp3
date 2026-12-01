import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  FlatList,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { formatTimer } from '../settings';
import {
  type AppRecording,
  type RecordingMarker,
  deleteRecording,
  formatRecordingStamp,
  listRecordings,
  normalizeMarkers,
  saveRecordingRangeToPhotos,
  saveRecordingToPhotos,
  updateRecordingMarkers,
} from '../recordings';

type Props = {
  visible: boolean;
  onClose: () => void;
};

const DELETE_WIDTH = 84;

function TrashIcon() {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m2 0v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7h12Z"
        stroke="#fecaca"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path d="M10 11v6M14 11v6" stroke="#fecaca" strokeWidth={1.7} strokeLinecap="round" />
    </Svg>
  );
}

export default function RecordingsLibrary({ visible, onClose }: Props) {
  const [items, setItems] = useState<AppRecording[]>([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState<AppRecording | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setItems(await listRecordings());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      void refresh();
      setActive(null);
    }
  }, [visible, refresh]);

  function confirmDeleteItem(item: AppRecording) {
    Alert.alert(
      'Delete recording?',
      item.photosAssetId ? 'Also delete the Photos copy?' : 'Remove from BlacRec?',
      item.photosAssetId
        ? [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'App only',
              onPress: () => void runDeleteItem(item, false),
            },
            {
              text: 'App + Photos',
              style: 'destructive',
              onPress: () => void runDeleteItem(item, true),
            },
          ]
        : [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Delete',
              style: 'destructive',
              onPress: () => void runDeleteItem(item, false),
            },
          ],
    );
  }

  async function runDeleteItem(item: AppRecording, photosToo: boolean) {
    try {
      await deleteRecording(item, photosToo);
      await refresh();
    } catch (error) {
      Alert.alert('Delete failed', error instanceof Error ? error.message : 'Unknown error');
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.screen}>
        {active ? (
          <RecordingPlayer
            recording={active}
            onBack={async () => {
              setActive(null);
              await refresh();
            }}
          />
        ) : (
          <>
            <View style={styles.header}>
              <Text style={styles.title}>Recordings</Text>
              <Pressable onPress={onClose}>
                <Text style={styles.link}>Close</Text>
              </Pressable>
            </View>
            {loading ? (
              <ActivityIndicator color="#fafafa" style={{ marginTop: 40 }} />
            ) : (
              <FlatList
                data={items}
                keyExtractor={(item) => item.id}
                contentContainerStyle={styles.list}
                ListEmptyComponent={<Text style={styles.empty}>No recordings yet.</Text>}
                renderItem={({ item }) => (
                  <SwipeableRow
                    onOpen={() => setActive(item)}
                    onDelete={() => confirmDeleteItem(item)}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>{formatRecordingStamp(item.createdAt)}</Text>
                      <Text style={styles.rowMeta}>
                        {formatTimer(item.durationSec)} · {item.markers.length} markers
                      </Text>
                    </View>
                    <Text style={styles.chev}>›</Text>
                  </SwipeableRow>
                )}
              />
            )}
          </>
        )}
      </SafeAreaView>
    </Modal>
  );
}

function SwipeableRow({
  children,
  onOpen,
  onDelete,
}: {
  children: ReactNode;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const x = useRef(new Animated.Value(0)).current;
  const openRef = useRef(false);

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_, g) =>
        Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.15,
      onMoveShouldSetPanResponderCapture: (_, g) =>
        Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.2,
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => {
        const next = Math.min(0, Math.max(-DELETE_WIDTH, g.dx));
        x.setValue(next);
      },
      onPanResponderRelease: (_, g) => {
        const shouldOpen = g.dx < -DELETE_WIDTH / 2 || g.vx < -0.4;
        openRef.current = shouldOpen;
        Animated.spring(x, {
          toValue: shouldOpen ? -DELETE_WIDTH : 0,
          useNativeDriver: true,
          bounciness: 0,
          speed: 20,
        }).start();
      },
    }),
  ).current;

  return (
    <View style={styles.swipeWrap}>
      <Pressable style={styles.deleteAction} onPress={onDelete}>
        <TrashIcon />
      </Pressable>
      <Animated.View
        style={[styles.row, { transform: [{ translateX: x }] }]}
        {...pan.panHandlers}
      >
        <Pressable
          style={styles.rowInner}
          onPress={() => {
            if (openRef.current) {
              openRef.current = false;
              Animated.spring(x, {
                toValue: 0,
                useNativeDriver: true,
                bounciness: 0,
              }).start();
              return;
            }
            onOpen();
          }}
        >
          {children}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const VIDEO_COLLAPSED = 220;

function RecordingPlayer({
  recording,
  onBack,
}: {
  recording: AppRecording;
  onBack: () => void;
}) {
  const winH = Dimensions.get('window').height;
  const videoExpanded = Math.max(winH - 24, winH * 0.92);

  const [draft, setDraft] = useState<AppRecording>(recording);
  const [fromId, setFromId] = useState('begin');
  const [toId, setToId] = useState('end');
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [scrubPos, setScrubPos] = useState(0);
  const [scrubbing, setScrubbing] = useState(false);
  const [durationSec, setDurationSec] = useState(Math.max(1, recording.durationSec || 1));

  const uri = draft.localPath.startsWith('file://')
    ? draft.localPath
    : `file://${draft.localPath}`;

  const player = useVideoPlayer(uri, (p) => {
    p.loop = false;
    p.timeUpdateEventInterval = 0.25;
  });

  const { isPlaying } = useEvent(player, 'playingChange', {
    isPlaying: player.playing,
  });

  const timePayload = useEvent(player, 'timeUpdate', {
    currentTime: player.currentTime,
    currentLiveTimestamp: null,
    currentOffsetFromLive: null,
    bufferedPosition: 0,
  });

  const statusPayload = useEvent(player, 'statusChange', {
    status: player.status,
  });

  useEffect(() => {
    const d = player.duration;
    if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
      setDurationSec(Math.max(1, d));
    }
  }, [player, statusPayload.status, timePayload.currentTime]);

  useEffect(() => {
    if (!scrubbing) {
      setScrubPos(timePayload.currentTime ?? player.currentTime ?? 0);
    }
  }, [timePayload.currentTime, scrubbing, player]);

  const sorted = useMemo(
    () => normalizeMarkers(draft.markers, draft.durationSec),
    [draft.markers, draft.durationSec],
  );

  const heightAnim = useRef(new Animated.Value(VIDEO_COLLAPSED)).current;
  const dragStartH = useRef(VIDEO_COLLAPSED);
  const expandedRef = useRef(false);
  const videoExpandedRef = useRef(videoExpanded);
  const durationRef = useRef(durationSec);
  const scrubPosRef = useRef(scrubPos);
  const trackWidthRef = useRef(1);
  videoExpandedRef.current = videoExpanded;
  durationRef.current = durationSec;
  scrubPosRef.current = scrubPos;

  const dragPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 2,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        heightAnim.stopAnimation((value) => {
          dragStartH.current = value;
        });
      },
      onPanResponderMove: (_, g) => {
        const max = videoExpandedRef.current;
        const next = Math.min(max, Math.max(VIDEO_COLLAPSED, dragStartH.current + g.dy));
        heightAnim.setValue(next);
      },
      onPanResponderRelease: (_, g) => {
        const max = videoExpandedRef.current;
        const current = Math.min(max, Math.max(VIDEO_COLLAPSED, dragStartH.current + g.dy));
        const mid = (VIDEO_COLLAPSED + max) / 2;
        let nextExpanded = expandedRef.current;
        if (g.vy > 0.45) {
          nextExpanded = true;
        } else if (g.vy < -0.45) {
          nextExpanded = false;
        } else {
          nextExpanded = current > mid;
        }
        expandedRef.current = nextExpanded;
        setExpanded(nextExpanded);
        Animated.spring(heightAnim, {
          toValue: nextExpanded ? max : VIDEO_COLLAPSED,
          useNativeDriver: false,
          bounciness: 0,
          speed: 22,
        }).start();
      },
    }),
  ).current;

  const scrubPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        setScrubbing(true);
        const ratio = Math.min(
          1,
          Math.max(0, evt.nativeEvent.locationX / Math.max(1, trackWidthRef.current)),
        );
        const next = ratio * durationRef.current;
        scrubPosRef.current = next;
        setScrubPos(next);
      },
      onPanResponderMove: (evt) => {
        const ratio = Math.min(
          1,
          Math.max(0, evt.nativeEvent.locationX / Math.max(1, trackWidthRef.current)),
        );
        const next = ratio * durationRef.current;
        scrubPosRef.current = next;
        setScrubPos(next);
      },
      onPanResponderRelease: (evt) => {
        const ratio = Math.min(
          1,
          Math.max(0, evt.nativeEvent.locationX / Math.max(1, trackWidthRef.current)),
        );
        const next = ratio * durationRef.current;
        player.currentTime = next;
        scrubPosRef.current = next;
        setScrubPos(next);
        setScrubbing(false);
      },
      onPanResponderTerminate: () => {
        player.currentTime = scrubPosRef.current;
        setScrubbing(false);
      },
    }),
  ).current;

  async function persistMarkers(next: RecordingMarker[]) {
    const updated = await updateRecordingMarkers(draft.id, next);
    if (updated) {
      setDraft(updated);
    }
  }

  function addMarker() {
    const sec = Math.floor(player.currentTime);
    const next = normalizeMarkers(
      [
        ...draft.markers.filter((m) => !m.locked),
        {
          id: `m-${Date.now()}`,
          sec,
          label: formatTimer(sec),
        },
      ],
      draft.durationSec,
    );
    void persistMarkers(next);
  }

  function moveMarker(id: string, delta: number) {
    const next = draft.markers.map((m) =>
      m.id === id && !m.locked
        ? { ...m, sec: Math.max(0, Math.min(draft.durationSec, m.sec + delta)) }
        : m,
    );
    void persistMarkers(next);
  }

  function removeMarker(id: string) {
    const target = draft.markers.find((m) => m.id === id);
    if (!target || target.locked) {
      return;
    }
    void persistMarkers(draft.markers.filter((m) => m.id !== id));
  }

  async function saveWhole() {
    setBusy(true);
    try {
      const assetId = await saveRecordingToPhotos(draft);
      setDraft((current) => ({ ...current, photosAssetId: assetId }));
      Alert.alert('Saved', 'Saved to Photos.');
    } catch (error) {
      Alert.alert('Save failed', error instanceof Error ? error.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  }

  async function saveRange() {
    const from = sorted.find((m) => m.id === fromId);
    const to = sorted.find((m) => m.id === toId);
    if (!from || !to || to.sec <= from.sec) {
      Alert.alert('Pick markers', 'Start must be before end.');
      return;
    }
    setBusy(true);
    try {
      const result = await saveRecordingRangeToPhotos(draft, from.sec, to.sec);
      setDraft((current) => ({ ...current, photosAssetId: result.assetId }));
      Alert.alert('Saved', 'Saved to Photos.');
    } catch (error) {
      Alert.alert('Save failed', error instanceof Error ? error.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete() {
    Alert.alert(
      'Delete recording?',
      draft.photosAssetId ? 'Also delete the Photos copy?' : 'Remove from BlacRec?',
      draft.photosAssetId
        ? [
            { text: 'Cancel', style: 'cancel' },
            { text: 'App only', onPress: () => void runDelete(false) },
            {
              text: 'App + Photos',
              style: 'destructive',
              onPress: () => void runDelete(true),
            },
          ]
        : [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Delete',
              style: 'destructive',
              onPress: () => void runDelete(false),
            },
          ],
    );
  }

  async function runDelete(photosToo: boolean) {
    setBusy(true);
    try {
      await deleteRecording(draft, photosToo);
      onBack();
    } catch (error) {
      Alert.alert('Delete failed', error instanceof Error ? error.message : 'Unknown error');
    } finally {
      setBusy(false);
    }
  }

  const duration = Math.max(1, durationSec, draft.durationSec || 0);
  const displayPos = scrubbing ? scrubPos : timePayload.currentTime ?? scrubPos;
  const progress = Math.min(1, Math.max(0, displayPos / duration));

  return (
    <View style={styles.playerRoot}>
      {!expanded ? (
        <View style={styles.header}>
          <Pressable onPress={onBack}>
            <Text style={styles.link}>‹ Back</Text>
          </Pressable>
          <Text style={styles.titleSmall} numberOfLines={1}>
            {formatRecordingStamp(draft.createdAt)}
          </Text>
          <View style={{ width: 48 }} />
        </View>
      ) : null}

      <Animated.View style={[styles.videoWrap, { height: heightAnim }]}>
        <View style={styles.video} pointerEvents="none">
          <VideoView
            style={StyleSheet.absoluteFill}
            player={player}
            nativeControls={false}
            contentFit="contain"
            fullscreenOptions={{ enable: false }}
          />
        </View>

        {expanded ? (
          <View style={styles.expandTopBar} pointerEvents="box-none">
            <Pressable onPress={onBack} hitSlop={12}>
              <Text style={styles.link}>‹ Back</Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.playerChrome}>
          <View style={styles.dragHandle} {...dragPan.panHandlers}>
            <View style={styles.dragBar} />
            <Text style={styles.dragHint}>
              {expanded ? 'Drag up to shrink' : 'Drag down for fullscreen'}
            </Text>
          </View>

          <View style={styles.scrubRow}>
            <Text style={styles.scrubTime}>{formatTimer(Math.floor(displayPos))}</Text>
            <View
              style={styles.scrubTrackHit}
              onLayout={(e) => {
                trackWidthRef.current = Math.max(1, e.nativeEvent.layout.width);
              }}
              {...scrubPan.panHandlers}
            >
              <View style={styles.scrubTrack}>
                <View style={[styles.scrubFill, { width: `${progress * 100}%` }]} />
                <View style={[styles.scrubThumb, { left: `${progress * 100}%` }]} />
              </View>
            </View>
            <Text style={styles.scrubTime}>{formatTimer(Math.floor(duration))}</Text>
          </View>

          <View style={styles.transport}>
            <Pressable
              style={styles.btn}
              onPress={() => {
                if (isPlaying) {
                  player.pause();
                } else {
                  player.play();
                }
              }}
            >
              <Text style={styles.btnLabel}>{isPlaying ? 'Pause' : 'Play'}</Text>
            </Pressable>
            <Pressable style={styles.btn} onPress={addMarker}>
              <Text style={styles.btnLabel}>Add marker</Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>

      {!expanded ? (
        <ScrollView style={styles.editor} contentContainerStyle={{ paddingBottom: 16, gap: 6 }}>
          <Text style={styles.section}>Markers</Text>
          {sorted.map((item) => (
            <View key={item.id} style={styles.markerRow}>
              <Pressable
                onPress={() => {
                  player.currentTime = item.sec;
                }}
                style={{ flex: 1 }}
              >
                <Text style={styles.markerText}>
                  {formatTimer(item.sec)}
                  {item.locked ? ' · fixed' : ''}
                </Text>
              </Pressable>
              {!item.locked ? (
                <View style={styles.markerActions}>
                  <Pressable onPress={() => moveMarker(item.id, -1)}>
                    <Text style={styles.link}>-1s</Text>
                  </Pressable>
                  <Pressable onPress={() => moveMarker(item.id, 1)}>
                    <Text style={styles.link}>+1s</Text>
                  </Pressable>
                  <Pressable onPress={() => removeMarker(item.id)}>
                    <Text style={styles.danger}>Del</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ))}

          <Text style={styles.section}>Save range</Text>
          <View style={styles.rangeRow}>
            <Text style={styles.meta}>From</Text>
            {sorted.map((m) => (
              <Pressable
                key={`from-${m.id}`}
                style={[styles.chip, fromId === m.id && styles.chipOn]}
                onPress={() => setFromId(m.id)}
              >
                <Text style={[styles.chipLabel, fromId === m.id && styles.chipLabelOn]}>
                  {formatTimer(m.sec)}
                </Text>
              </Pressable>
            ))}
          </View>
          <View style={styles.rangeRow}>
            <Text style={styles.meta}>To</Text>
            {sorted.map((m) => (
              <Pressable
                key={`to-${m.id}`}
                style={[styles.chip, toId === m.id && styles.chipOn]}
                onPress={() => setToId(m.id)}
              >
                <Text style={[styles.chipLabel, toId === m.id && styles.chipLabelOn]}>
                  {formatTimer(m.sec)}
                </Text>
              </Pressable>
            ))}
          </View>

          <Pressable style={styles.btn} disabled={busy} onPress={() => void saveWhole()}>
            <Text style={styles.btnLabel}>Save whole to Photos</Text>
          </Pressable>
          <Pressable style={styles.btn} disabled={busy} onPress={() => void saveRange()}>
            <Text style={styles.btnLabel}>Save From→To to Photos</Text>
          </Pressable>
          <Pressable style={styles.dangerBtn} disabled={busy} onPress={confirmDelete}>
            <Text style={styles.danger}>Delete</Text>
          </Pressable>
          {busy ? <ActivityIndicator color="#fafafa" /> : null}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0a0a0a' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  title: { color: '#fafafa', fontSize: 22, fontWeight: '700' },
  titleSmall: { color: '#e4e4e7', fontSize: 12, fontWeight: '600', flex: 1, textAlign: 'center' },
  link: { color: '#a1a1aa', fontSize: 14, fontWeight: '600' },
  list: { padding: 14, gap: 8 },
  empty: { color: '#71717a', textAlign: 'center', marginTop: 40 },
  swipeWrap: {
    marginBottom: 8,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#3f1d1d',
  },
  deleteAction: {
    ...StyleSheet.absoluteFill,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 28,
  },
  row: {
    backgroundColor: '#18181b',
    borderRadius: 12,
  },
  rowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
  },
  rowTitle: { color: '#fafafa', fontSize: 15, fontWeight: '600' },
  rowMeta: { color: '#71717a', fontSize: 12, marginTop: 3 },
  chev: { color: '#52525b', fontSize: 22 },
  playerRoot: { flex: 1 },
  videoWrap: {
    width: '100%',
    backgroundColor: '#000',
    overflow: 'hidden',
    position: 'relative',
  },
  video: {
    ...StyleSheet.absoluteFill,
  },
  expandTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 4,
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  playerChrome: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 5,
    paddingBottom: 10,
    backgroundColor: 'rgba(10,10,10,0.72)',
  },
  dragHandle: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 10,
    paddingBottom: 4,
  },
  dragBar: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.55)',
    marginBottom: 4,
  },
  dragHint: {
    color: 'rgba(255,255,255,0.5)',
    fontSize: 10,
  },
  scrubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 4,
    paddingBottom: 2,
  },
  scrubTrackHit: {
    flex: 1,
    height: 36,
    justifyContent: 'center',
  },
  scrubTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: '#3f3f46',
    overflow: 'visible',
    position: 'relative',
  },
  scrubFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: '#fafafa',
    borderRadius: 2,
  },
  scrubThumb: {
    position: 'absolute',
    top: -6,
    marginLeft: -8,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#fafafa',
  },
  scrubTime: {
    color: '#e4e4e7',
    fontSize: 11,
    fontWeight: '600',
    minWidth: 36,
    fontVariant: ['tabular-nums'],
  },
  transport: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 4,
    paddingBottom: 4,
  },
  editor: { flex: 1, paddingHorizontal: 12 },
  btn: {
    flex: 1,
    backgroundColor: '#27272a',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    alignItems: 'center',
  },
  btnLabel: { color: '#fafafa', fontWeight: '600', fontSize: 13 },
  section: {
    color: '#a1a1aa',
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginTop: 4,
  },
  markerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#27272a',
  },
  markerText: { color: '#e4e4e7', fontSize: 13 },
  markerActions: { flexDirection: 'row', gap: 10 },
  rangeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
    marginBottom: 4,
  },
  meta: { color: '#71717a', fontSize: 12, marginRight: 4 },
  chip: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#3f3f46',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipOn: { backgroundColor: '#fafafa', borderColor: '#fafafa' },
  chipLabel: { color: '#e4e4e7', fontSize: 12, fontWeight: '600' },
  chipLabelOn: { color: '#0a0a0a' },
  dangerBtn: { alignItems: 'center', paddingVertical: 10 },
  danger: { color: '#fca5a5', fontWeight: '700' },
});
