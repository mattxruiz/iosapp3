import { useEffect, useMemo, useRef, useState, type ElementRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Dimensions,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Battery from 'expo-battery';
import { createAssetAsync, requestPermissionsAsync } from 'expo-media-library/legacy';
import * as Brightness from 'expo-brightness';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import { setAudioModeAsync } from 'expo-audio';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';
import { VolumeManager } from 'react-native-volume-manager';
import {
  Camera,
  type CameraDevice,
  type Constraint,
  type Recorder,
  useCameraDevice,
  useCameraPermission,
  useMicrophonePermission,
  useVideoOutput,
} from 'react-native-vision-camera';
import NetInfo from '@react-native-community/netinfo';
import { useAuth } from './auth/AuthContext';
import AccountSidebar from './components/AccountSidebar';
import AppLockGate from './components/AppLockGate';
import LockScreenCover, { type LockSurface } from './components/LockScreenCover';
import RecUploadRing from './components/RecUploadRing';
import RecordingHud from './components/RecordingHud';
import RecordingsLibrary from './components/RecordingsLibrary';
import TapRippleLayer from './components/TapRippleLayer';
import TextPresetEditor from './components/TextPresetEditor';
import { goToPhoneHome } from './goHome';
import { pulseRecordingHaptic } from './haptics';
import { ingestRecording } from './recordings';
import {
  applyUserPreset,
  type CoverPreset,
  coverReady,
  DEFAULT_SETTINGS,
  deleteUserPreset,
  type FitId,
  formatBytes,
  type FpsId,
  imageCoverUris,
  type LensId,
  loadSettings,
  newTextPreset,
  type OrientationId,
  lockHomeUris,
  persistCoverImage,
  persistHomeShotPage,
  persistLockWallpaper,
  persistPlaylistImage,
  renameUserPreset,
  type ResolutionId,
  RESOLUTION_SIZE,
  saveSettings,
  saveUserPreset,
  type Settings,
  type TextPreset,
  withHomeShotUris,
} from './settings';

type Phase = 'idle' | 'standby' | 'starting' | 'recording' | 'stopping';

const FPS_OPTIONS: FpsId[] = [24, 30, 60];
const LOW_STORAGE_BYTES = 2.5 * 1024 * 1024 * 1024;

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Something went wrong.';
}

function includesLens(device: CameraDevice | undefined, lens: 'ultra-wide-angle' | 'wide-angle'): boolean {
  if (!device) {
    return false;
  }
  if (device.type === lens) {
    return true;
  }
  return device.physicalDevices.some((item) => item.type === lens);
}

function zoomFor(device: CameraDevice, lens: LensId): number | undefined {
  if (lens === 'front') {
    return undefined;
  }
  const switchZoom = device.zoomLensSwitchFactors.find((value) => value > device.minZoom + 0.05);
  if (lens === 'ultra') {
    if (includesLens(device, 'ultra-wide-angle') && switchZoom != null) {
      return device.minZoom;
    }
    return undefined;
  }
  return switchZoom;
}

async function saveVideoToPhotos(path: string): Promise<void> {
  const permission = await requestPermissionsAsync(true, ['video']);
  if (!permission.granted) {
    throw new Error('Photos access was denied. Allow saving to Photos, then tap Save to Photos.');
  }
  const uri = path.startsWith('file://') ? path : `file://${path}`;
  await createAssetAsync(uri);
}

async function saveMarksFile(marks: number[]): Promise<void> {
  if (marks.length === 0 || !FileSystem.documentDirectory) {
    return;
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const lines = marks.map((sec, index) => `#${index + 1}\t${sec}s`).join('\n');
  await FileSystem.writeAsStringAsync(
    `${FileSystem.documentDirectory}blacrec-marks-${stamp}.txt`,
    `BlacRec marks\n${lines}\n`,
  );
}

export default function BlacRec() {
  const cameraPermission = useCameraPermission();
  const microphonePermission = useMicrophonePermission();
  const wideDevice = useCameraDevice('back', {
    physicalDevices: ['ultra-wide-angle', 'wide-angle'],
  });
  const wideOnlyDevice = useCameraDevice('back', { physicalDevices: ['wide-angle'] });
  const ultraOnlyDevice = useCameraDevice('back', { physicalDevices: ['ultra-wide-angle'] });
  const frontDevice = useCameraDevice('front');
  const {
    user,
    quota,
    recordConsumedSeconds,
    queueRecordingUpload,
    flushUploads,
    refreshQuota,
    driveRing,
  } = useAuth();

  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [settingsReady, setSettingsReady] = useState(false);
  const [phase, setPhaseState] = useState<Phase>('idle');
  const [cameraReady, setCameraReady] = useState(false);
  const [appActive, setAppActive] = useState(true);
  const [appUnlocked, setAppUnlocked] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [unsavedPath, setUnsavedPath] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorDraft, setEditorDraft] = useState<TextPreset | null>(null);
  const [lockSurface, setLockSurface] = useState<LockSurface>('lock');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [marks, setMarks] = useState<number[]>([]);
  const [freeBytes, setFreeBytes] = useState<number | null>(null);
  const [batteryLevel, setBatteryLevel] = useState<number | null>(null);
  const [lowPower, setLowPower] = useState(false);
  const [playlistIndex, setPlaylistIndex] = useState(0);
  const [markFlash, setMarkFlash] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [hudVisible, setHudVisible] = useState(false);
  const [recordingsOpen, setRecordingsOpen] = useState(false);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const [previewSlot, setPreviewSlot] = useState({ x: 0, y: 0, w: 0, h: 0 });
  /** Main-page Start: keep idle UI + allow Home/multitasking while taking. */
  const [mainUiRec, setMainUiRec] = useState(false);
  const phaseRef = useRef<Phase>('idle');
  const previewSlotRef = useRef<ElementRef<typeof View>>(null);
  const mainUiRecRef = useRef(false);
  const keepStandbyRef = useRef(false);
  const exitStandbyRef = useRef<() => Promise<void>>(async () => {});
  const armStandbyVolumeRef = useRef<() => Promise<void>>(async () => {});
  const settingsRef = useRef(settings);
  const canRecordRef = useRef(false);
  const cameraReadyRef = useRef(false);
  const lastLitSurfaceRef = useRef<Exclude<LockSurface, 'off'>>('lock');
  const recorderRef = useRef<Recorder | null>(null);
  const cancelRef = useRef(false);
  const continueSplitRef = useRef(false);
  const releaseVolumeRef = useRef<(() => Promise<void>) | null>(null);
  const previousVolumeRef = useRef<number | null>(null);
  const previousBrightnessRef = useRef<number | null>(null);
  const stopRef = useRef<() => Promise<void>>(async () => {});
  const startRef = useRef<() => Promise<void>>(async () => {});
  const continueRef = useRef<() => Promise<void>>(async () => {});
  const powerRef = useRef<() => void>(() => {});
  const markRef = useRef<() => void>(() => {});
  const videoOutputRef = useRef<ReturnType<typeof useVideoOutput> | null>(null);
  const handledRef = useRef(false);
  const stopWatchRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAtRef = useRef(0);
  const segmentStartedAtRef = useRef(0);
  const quotaLeftAtStartRef = useRef(0);
  const marksRef = useRef<number[]>([]);
  const lastStartTapRef = useRef(0);
  const recordConsumedSecondsRef = useRef(recordConsumedSeconds);
  const queueRecordingUploadRef = useRef(queueRecordingUpload);
  const quotaLeftRef = useRef(0);

  settingsRef.current = settings;
  cameraReadyRef.current = cameraReady;
  marksRef.current = marks;
  recordConsumedSecondsRef.current = recordConsumedSeconds;
  queueRecordingUploadRef.current = queueRecordingUpload;
  quotaLeftRef.current = quota?.secondsLeft ?? 0;

  const device = useMemo(() => {
    if (settings.lens === 'front') {
      return frontDevice;
    }
    if (settings.lens === 'ultra') {
      if (includesLens(wideDevice, 'ultra-wide-angle')) {
        return wideDevice;
      }
      return ultraOnlyDevice ?? wideDevice ?? wideOnlyDevice;
    }
    if (includesLens(wideDevice, 'wide-angle')) {
      return wideDevice;
    }
    return wideOnlyDevice ?? wideDevice;
  }, [frontDevice, settings.lens, ultraOnlyDevice, wideDevice, wideOnlyDevice]);

  const lensZoom = device ? zoomFor(device, settings.lens) : undefined;
  const zoom = (() => {
    if (!device) {
      return undefined;
    }
    if (settings.cameraZoom != null) {
      return Math.min(device.maxZoom, Math.max(device.minZoom, settings.cameraZoom));
    }
    return lensZoom;
  })();
  const recordAudio = settings.mic && microphonePermission.hasPermission;
  const videoOutput = useVideoOutput({
    targetResolution: RESOLUTION_SIZE[settings.resolution],
    enableAudio: recordAudio,
    fileType: 'mp4',
  });
  videoOutputRef.current = videoOutput;

  const constraints = useMemo<Constraint[]>(
    () => [
      { resolutionBias: videoOutput },
      { fps: settings.fps },
      { videoStabilizationMode: 'standard' },
    ],
    [settings.fps, videoOutput],
  );

  // Standby / vol-down takes use the cover shell. Main Start keeps the home UI + Stop.
  const covering =
    phase === 'standby' ||
    ((phase === 'starting' || phase === 'recording' || phase === 'stopping') && !mainUiRec);
  const torchOn = settings.flash && settings.lens !== 'front' && device?.hasTorch === true;
  const activeText =
    settings.textPresets.find((item) => item.id === settings.activeTextPresetId) ?? null;
  const canRecord = coverReady(settings);
  canRecordRef.current = canRecord;
  const needsAppLock =
    settingsReady && settings.appLockEnabled && settings.appLockPin.length >= 4 && !appUnlocked;

  function setPhase(next: Phase) {
    phaseRef.current = next;
    setPhaseState(next);
  }

  useEffect(() => {
    let alive = true;
    loadSettings().then((stored) => {
      if (!alive) {
        return;
      }
      setSettings(stored);
      setAppUnlocked(!(stored.appLockEnabled && stored.appLockPin.length >= 4));
      setSettingsReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!settingsReady) {
      return;
    }
    saveSettings(settings).catch(() => {});
  }, [settings, settingsReady]);

  useEffect(() => {
    if (!settingsReady) {
      return;
    }
    const lock =
      settings.orientationLock === 'portrait'
        ? ScreenOrientation.OrientationLock.PORTRAIT_UP
        : settings.orientationLock === 'landscape'
          ? ScreenOrientation.OrientationLock.LANDSCAPE
          : ScreenOrientation.OrientationLock.DEFAULT;
    void ScreenOrientation.lockAsync(lock).catch(() => {});
  }, [settings.orientationLock, settingsReady]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      // Control Center / notification shade = "inactive". Keep recording.
      if (state === 'active') {
        setAppActive(true);
        void flushUploads();
        return;
      }
      if (state === 'inactive') {
        setAppActive(true);
        return;
      }
      // True background (home / other apps) — keep take alive for phone-regularly / main Start.
      if (
        phaseRef.current !== 'idle' &&
        (settingsRef.current.usePhoneRegularly ||
          mainUiRecRef.current ||
          keepStandbyRef.current)
      ) {
        setAppActive(true);
        return;
      }
      setAppActive(false);
      void stopRef.current();
      if (settingsRef.current.appLockEnabled && settingsRef.current.appLockPin.length >= 4) {
        setAppUnlocked(false);
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    let alive = true;
    async function poll() {
      try {
        const free = await FileSystem.getFreeDiskStorageAsync();
        const level = await Battery.getBatteryLevelAsync();
        const power = await Battery.isLowPowerModeEnabledAsync();
        if (!alive) {
          return;
        }
        setFreeBytes(free);
        setBatteryLevel(level);
        setLowPower(power);
      } catch {
        // Device APIs unavailable in some environments.
      }
    }
    void poll();
    const timer = setInterval(() => void poll(), 20000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (phase !== 'recording') {
      return;
    }
    const timer = setInterval(() => {
      const elapsed = Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000));
      setElapsedSec(elapsed);
      if (quotaLeftAtStartRef.current > 0 && elapsed >= quotaLeftAtStartRef.current) {
        void stopRef.current();
      }
    }, 500);
    return () => clearInterval(timer);
  }, [phase]);

  useEffect(() => {
    void refreshQuota();
    const unsub = NetInfo.addEventListener((state) => {
      if (state.type === 'wifi' && state.isConnected) {
        void flushUploads();
      }
    });
    return () => unsub();
  }, [flushUploads, refreshQuota, user?.uid]);

  useEffect(() => {
    const uris = imageCoverUris(settings);
    if (!covering || settings.coverPreset !== 'image' || uris.length < 2) {
      return;
    }
    const timer = setInterval(() => {
      setPlaylistIndex((current) => (current + 1) % uris.length);
    }, Math.max(10, settings.playlistSeconds) * 1000);
    return () => clearInterval(timer);
  }, [covering, settings.coverPreset, settings.playlistSeconds, settings.playlistUris, settings.coverUri]);

  useEffect(() => {
    if (covering || needsAppLock || !settingsReady) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        await parkVolumeListener(() => {
          if (cancelled || phaseRef.current !== 'idle') {
            return;
          }
          const now = Date.now();
          if (now - lastStartTapRef.current < 900) {
            return;
          }
          lastStartTapRef.current = now;
          void startRef.current();
        });
      } catch {
        // Installed app only.
      }
    })();

    return () => {
      cancelled = true;
      // Standby/recording already replaced releaseVolumeRef — do not tear theirs down.
      if (phaseRef.current === 'idle') {
        const release = releaseVolumeRef.current;
        releaseVolumeRef.current = null;
        void release?.();
      }
    };
  }, [covering, needsAppLock, settingsReady]);

  async function finishCover() {
    const release = releaseVolumeRef.current;
    releaseVolumeRef.current = null;
    if (release) {
      await release().catch(() => {});
    }
    if (previousBrightnessRef.current != null) {
      await Brightness.setBrightnessAsync(previousBrightnessRef.current).catch(() => {});
      previousBrightnessRef.current = null;
    }
    await deactivateKeepAwake().catch(() => {});
    setLockSurface('lock');
    lastLitSurfaceRef.current = 'lock';
    setElapsedSec(0);
  }

  async function returnAfterTake() {
    if (keepStandbyRef.current) {
      setPhase('standby');
      setElapsedSec(0);
      await armStandbyVolumeRef.current();
      return;
    }
    mainUiRecRef.current = false;
    setMainUiRec(false);
    setPhase('idle');
    await finishCover();
  }

  async function toggleMainRecording() {
    const phaseNow = phaseRef.current;
    if (phaseNow === 'recording' || phaseNow === 'starting' || phaseNow === 'stopping') {
      await stopRef.current();
      return;
    }
    if (phaseNow !== 'idle') {
      return;
    }
    mainUiRecRef.current = true;
    setMainUiRec(true);
    // Background survival on iOS needs an active mic/audio session.
    if (!settingsRef.current.mic) {
      setSettings((current) => ({ ...current, mic: true }));
      settingsRef.current = { ...settingsRef.current, mic: true };
    }
    await startRef.current();
    if (cancelRef.current || phaseRef.current === 'idle') {
      mainUiRecRef.current = false;
      setMainUiRec(false);
      return;
    }
    if (Platform.OS === 'android') {
      void goToPhoneHome();
    } else {
      setMessage('Swipe Home — recording keeps going. Open BlacRec → Stop recording.');
    }
  }

  powerRef.current = () => {
    if (settingsRef.current.coverPreset !== 'lock') {
      return;
    }
    setLockSurface((current) => {
      if (current === 'off') {
        // Wake like a real phone: always land on the fake lock picture.
        const restore = previousBrightnessRef.current;
        if (restore != null) {
          void Brightness.setBrightnessAsync(restore).catch(() => {});
        }
        lastLitSurfaceRef.current = 'lock';
        return 'lock';
      }
      lastLitSurfaceRef.current = current;
      void Brightness.setBrightnessAsync(0).catch(() => {});
      return 'off';
    });
  };

  markRef.current = () => {
    if (phaseRef.current !== 'recording') {
      return;
    }
    const sec = Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000));
    setMarks((current) => [...current, sec]);
    setMarkFlash(true);
    setTimeout(() => setMarkFlash(false), 500);
  };

  async function parkVolumeListener(
    onDown: () => void,
    onUp?: () => void,
  ): Promise<void> {
    const prior = releaseVolumeRef.current;
    releaseVolumeRef.current = null;
    if (prior) {
      await prior().catch(() => {});
    }
    const current = await VolumeManager.getVolume();
    previousVolumeRef.current = current.volume;
    let armed = false;
    let lastVolume = 0.5;
    let ignoreUntil = 0;
    const hush = (ms = 220) => {
      ignoreUntil = Date.now() + ms;
    };
    const subscription = VolumeManager.addVolumeListener((result) => {
      if (!armed || Date.now() < ignoreUntil) {
        lastVolume = result.volume;
        return;
      }
      const goingUp =
        result.volume > lastVolume + 0.012 || (lastVolume >= 0.97 && result.volume >= 0.97);
      const goingDown =
        result.volume < lastVolume - 0.012 || (lastVolume <= 0.03 && result.volume <= 0.03);
      lastVolume = result.volume;
      if (goingUp) {
        hush();
        onUp?.();
        void VolumeManager.setVolume(0.55, { showUI: false, playSound: false })
          .then(() => {
            lastVolume = 0.55;
            hush();
          })
          .catch(() => {});
        lastVolume = 0.55;
        return;
      }
      if (goingDown) {
        hush();
        void VolumeManager.setVolume(0.55, { showUI: false, playSound: false })
          .then(() => {
            lastVolume = 0.55;
            hush();
          })
          .catch(() => {});
        lastVolume = 0.55;
        onDown();
      }
    });
    await VolumeManager.showNativeVolumeUI({ enabled: false });
    hush(450);
    await VolumeManager.setVolume(0.5, { showUI: false, playSound: false }).catch(() => {});
    lastVolume = 0.5;
    const armTimer = setTimeout(() => {
      armed = true;
      hush(120);
    }, 450);
    releaseVolumeRef.current = async () => {
      clearTimeout(armTimer);
      armed = false;
      subscription.remove();
      if (previousVolumeRef.current != null) {
        await VolumeManager.setVolume(previousVolumeRef.current, {
          showUI: false,
          playSound: false,
        }).catch(() => {});
        previousVolumeRef.current = null;
      }
      await VolumeManager.showNativeVolumeUI({ enabled: true }).catch(() => {});
    };
  }

  async function armRecordingVolumeButtons() {
    if (keepStandbyRef.current) {
      await armStandbyVolumeRef.current();
      return;
    }
    await parkVolumeListener(
      () => {
        void stopRef.current();
      },
      () => {
        const lockMode = settingsRef.current.coverPreset === 'lock';
        if (lockMode) {
          powerRef.current();
        } else {
          markRef.current();
        }
      },
    );
  }

  async function armStandbyVolumeButtons() {
    let taps = 0;
    let lastTapAt = 0;
    let singleTimer: ReturnType<typeof setTimeout> | null = null;
    await parkVolumeListener(() => {
      const now = Date.now();
      // Ignore setVolume echo / bounce as a second tap.
      if (now - lastTapAt < 90) {
        return;
      }
      lastTapAt = now;
      taps += 1;
      if (taps >= 2) {
        if (singleTimer) {
          clearTimeout(singleTimer);
          singleTimer = null;
        }
        taps = 0;
        // Double vol-down: start or stop take, stay on cover.
        const phase = phaseRef.current;
        if (phase === 'standby') {
          void startRef.current();
        } else if (phase === 'recording' || phase === 'starting') {
          void stopRef.current();
        }
        return;
      }
      if (singleTimer) {
        clearTimeout(singleTimer);
      }
      singleTimer = setTimeout(() => {
        singleTimer = null;
        taps = 0;
        // Single vol-down: end take if any, leave cover → main.
        void exitStandbyRef.current();
      }, 650);
    });
  }

  armStandbyVolumeRef.current = () => armStandbyVolumeButtons();

  exitStandbyRef.current = async () => {
    keepStandbyRef.current = false;
    const current = phaseRef.current;
    if (current === 'recording' || current === 'starting' || current === 'stopping') {
      await stopRef.current();
      return;
    }
    if (current === 'standby') {
      setPhase('idle');
      await finishCover();
    }
  };

  async function enterStandby() {
    if (phaseRef.current !== 'idle') {
      return;
    }
    if (!canRecordRef.current) {
      setMessage(
        settingsRef.current.usePhoneRegularly
          ? 'Not ready yet.'
          : 'Set up a cover first.',
      );
      return;
    }
    keepStandbyRef.current = true;
    setLockSurface('lock');
    lastLitSurfaceRef.current = 'lock';
    setPlaylistIndex(0);
    setHudVisible(false);
    setMessage(null);
    setPhase('standby');
    await activateKeepAwakeAsync().catch(() => {});
    previousBrightnessRef.current = await Brightness.getBrightnessAsync().catch(() => null);
    // Let idle volume effect release before we park standby listener.
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    if (!keepStandbyRef.current) {
      return;
    }
    try {
      await armStandbyVolumeButtons();
    } catch (error) {
      // Stay on cover — volume arm can retry via badge tap exit / re-enter.
      setMessage(errorText(error));
    }
  }

  function clearStopWatch() {
    if (stopWatchRef.current) {
      clearTimeout(stopWatchRef.current);
      stopWatchRef.current = null;
    }
  }

  async function storeFinishedVideo(path: string, keepGoing: boolean) {
    const segmentSeconds = Math.max(
      1,
      Math.floor((Date.now() - segmentStartedAtRef.current) / 1000),
    );
    try {
      await recordConsumedSecondsRef.current(segmentSeconds);
    } catch {
      // Quota write can fail offline; still keep the take.
    }
    void queueRecordingUploadRef.current(path);

    let photosAssetId: string | null = null;
    let photosFailed = false;
    const autoSave = settingsRef.current.autoSaveToPhotos;
    if (autoSave) {
      try {
        const uri = path.startsWith('file://') ? path : `file://${path}`;
        const permission = await requestPermissionsAsync(true, ['video']);
        if (!permission.granted) {
          throw new Error('Photos access was denied.');
        }
        const asset = await createAssetAsync(uri);
        photosAssetId = asset.id;
      } catch (error) {
        photosFailed = true;
        if (!keepGoing) {
          setMessage(errorText(error));
        }
      }
    }

    try {
      await ingestRecording({
        sourcePath: path,
        durationSec: segmentSeconds,
        marks: keepGoing ? [] : marksRef.current,
        photosAssetId,
      });
      if (!keepGoing) {
        await saveMarksFile(marksRef.current);
        if (autoSave && !photosFailed) {
          setUnsavedPath(null);
          setMessage(
            marksRef.current.length > 0
              ? `In Recordings + Photos. ${marksRef.current.length} mark(s).`
              : 'In Recordings + Photos.',
          );
        } else {
          setUnsavedPath(path);
          if (!photosFailed) {
            setMessage('Saved in Recordings. Photos auto-save is off.');
          }
        }
      }
    } catch (error) {
      if (!keepGoing) {
        setUnsavedPath(path);
        setMessage(errorText(error));
      }
    }
    segmentStartedAtRef.current = Date.now();
  }

  async function beginRecorder(isContinuation: boolean) {
    const output = videoOutputRef.current;
    if (!output) {
      throw new Error('Camera is not ready.');
    }
    const split = settingsRef.current.splitMinutes;
    const recorder = await output.createRecorder({
      maxDuration: split > 0 ? split * 60 : undefined,
    });
    if (cancelRef.current && !isContinuation) {
      return;
    }
    recorderRef.current = recorder;
    handledRef.current = false;
    if (!isContinuation) {
      startedAtRef.current = Date.now();
      segmentStartedAtRef.current = startedAtRef.current;
      setElapsedSec(0);
      setMarks([]);
      marksRef.current = [];
    } else if (!segmentStartedAtRef.current) {
      segmentStartedAtRef.current = Date.now();
    }
    await recorder.startRecording(
      (path, reason) => {
        recorderRef.current = null;
        const splitContinue =
          reason === 'max-duration-reached' &&
          settingsRef.current.splitMinutes > 0 &&
          !cancelRef.current;
        continueSplitRef.current = splitContinue;
        void (async () => {
          await storeFinishedVideo(path, splitContinue);
          if (splitContinue) {
            setMessage(`Auto-split saved. Continuing…`);
            await continueRef.current();
            return;
          }
          handledRef.current = true;
          clearStopWatch();
          setSaving(false);
          await returnAfterTake();
        })();
      },
      (error) => {
        if (handledRef.current) {
          return;
        }
        handledRef.current = true;
        clearStopWatch();
        recorderRef.current = null;
        const text = errorText(error);
        if (/audio|microphone|mic/i.test(text)) {
          setSettings((current) => ({ ...current, mic: false }));
          setMessage('Audio blocked. Sound Off — press vol↓ for silent video.');
        } else {
          setMessage(text);
        }
        void returnAfterTake();
      },
    );
    if (cancelRef.current && !isContinuation) {
      if (recorder.isRecording) {
        await recorder.stopRecording();
      }
      return;
    }
    setPhase('recording');
    if (!isContinuation && settingsRef.current.recordingHaptics) {
      void pulseRecordingHaptic('start');
    }
  }

  continueRef.current = async () => {
    if (cancelRef.current) {
      await returnAfterTake();
      return;
    }
    try {
      await beginRecorder(true);
    } catch (error) {
      setMessage(errorText(error));
      await returnAfterTake();
    }
  };

  stopRef.current = async () => {
    const current = phaseRef.current;
    if (current === 'idle' || current === 'standby' || current === 'stopping') {
      return;
    }
    cancelRef.current = true;
    continueSplitRef.current = false;
    setPhase('stopping');
    if (settingsRef.current.recordingHaptics) {
      void pulseRecordingHaptic('stop');
    }
    const recorder = recorderRef.current;
    try {
      if (recorder?.isRecording) {
        clearStopWatch();
        stopWatchRef.current = setTimeout(() => {
          if (phaseRef.current !== 'stopping' || handledRef.current) {
            return;
          }
          handledRef.current = true;
          recorderRef.current = null;
          setMessage('Recording stopped.');
          void returnAfterTake();
        }, 20000);
        await recorder.stopRecording();
        return;
      }
    } catch (error) {
      clearStopWatch();
      setMessage(errorText(error));
    }
    if (current === 'starting') {
      return;
    }
    await returnAfterTake();
  };

  startRef.current = async () => {
    if (
      (phaseRef.current !== 'idle' && phaseRef.current !== 'standby') ||
      !videoOutputRef.current
    ) {
      return;
    }
    keepStandbyRef.current = phaseRef.current === 'standby';
    if (!canRecordRef.current) {
      setMessage(
        settingsRef.current.usePhoneRegularly
          ? 'Not ready to record yet.'
          : 'Set up a cover first.',
      );
      return;
    }
    if (!cameraReadyRef.current || !device) {
      setMessage('Camera still starting.');
      return;
    }

    // Use cached quota only — never await network before arming the take (vol-down lag).
    const left = quotaLeftRef.current;
    if (left <= 0) {
      setMessage('No recording time left. Resets 24h after your window started — check Account.');
      void refreshQuota();
      return;
    }
    quotaLeftAtStartRef.current = left;
    void refreshQuota();
    void FileSystem.getFreeDiskStorageAsync()
      .then((free) => {
        setFreeBytes(free);
        if (free < LOW_STORAGE_BYTES) {
          setMessage(
            `Low storage (${formatBytes(free)}). Use 1080p/30 or free space before a long take.`,
          );
        }
      })
      .catch(() => {});
    void Battery.getBatteryLevelAsync()
      .then((level) => {
        if (level >= 0) {
          setBatteryLevel(level);
        }
      })
      .catch(() => {});
    void Battery.isLowPowerModeEnabledAsync()
      .then((power) => setLowPower(power))
      .catch(() => {});

    // Background keep-alive needs an active mic session when leaving the app mid-take.
    if (
      (settingsRef.current.usePhoneRegularly || mainUiRecRef.current) &&
      !settingsRef.current.mic
    ) {
      setSettings((current) => ({ ...current, mic: true }));
      settingsRef.current = { ...settingsRef.current, mic: true };
    }

    if (settingsRef.current.mic && !microphonePermission.hasPermission) {
      if (microphonePermission.canRequestPermission) {
        const granted = await microphonePermission.requestPermission();
        if (!granted) {
          setSettings((current) => ({ ...current, mic: false }));
          setMessage('Mic denied. Sound Off — press vol↓ again.');
          return;
        }
      } else {
        setSettings((current) => ({ ...current, mic: false }));
        setMessage('Mic blocked. Sound Off — press vol↓ again.');
        return;
      }
    }

    cancelRef.current = false;
    continueSplitRef.current = false;
    handledRef.current = false;
    clearStopWatch();
    setUnsavedPath(null);
    setLockSurface('lock');
    lastLitSurfaceRef.current = 'lock';
    setPlaylistIndex(0);
    setHudVisible(false);
    setPhase('starting');

    try {
      await activateKeepAwakeAsync();
      if (
        settingsRef.current.usePhoneRegularly ||
        settingsRef.current.mic ||
        mainUiRecRef.current ||
        keepStandbyRef.current
      ) {
        // Keep AVAudioSession alive so iOS can continue the take after Home.
        await setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
          allowsBackgroundRecording: true,
          shouldPlayInBackground: true,
        }).catch(() => {});
      }
      previousBrightnessRef.current = await Brightness.getBrightnessAsync().catch(() => null);
      await armRecordingVolumeButtons();
      if (cancelRef.current) {
        await returnAfterTake();
        return;
      }
      await beginRecorder(false);
      // Cover / phone-regularly path: Android → launcher.
      // Main Start goes home from toggleMainRecording so Stop stays on return.
      if (
        settingsRef.current.usePhoneRegularly &&
        !mainUiRecRef.current &&
        !cancelRef.current &&
        Platform.OS === 'android'
      ) {
        void goToPhoneHome();
      }
    } catch (error) {
      recorderRef.current = null;
      const text = errorText(error);
      if (/audio|microphone|mic/i.test(text)) {
        setSettings((current) => ({ ...current, mic: false }));
        setMessage('Audio blocked. Sound Off — press vol↓ again.');
      } else {
        setMessage(text);
      }
      await returnAfterTake();
    }
  };

  async function chooseCover() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.9,
    });
    if (result.canceled || !result.assets[0]) {
      return;
    }
    const coverUri = await persistCoverImage(result.assets[0].uri);
    setSettings((current) => ({
      ...current,
      coverUri,
      coverPreset: 'image',
      // First picture also seeds the rotate list when empty.
      playlistUris:
        current.playlistUris.length === 0 ? [coverUri] : current.playlistUris,
    }));
  }

  async function chooseLockWallpaper() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.95,
    });
    if (result.canceled || !result.assets[0]) {
      return;
    }
    const lockWallpaperUri = await persistLockWallpaper(result.assets[0].uri);
    setSettings((current) => ({ ...current, lockWallpaperUri, coverPreset: 'lock' }));
  }

  async function addHomeShotPages() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.95,
      allowsMultipleSelection: true,
      selectionLimit: 8,
    });
    if (result.canceled || result.assets.length === 0) {
      return;
    }
    const saved: string[] = [];
    for (let i = 0; i < result.assets.length; i += 1) {
      saved.push(await persistHomeShotPage(result.assets[i].uri, i));
    }
    setSettings((current) => ({
      ...withHomeShotUris(current, [...lockHomeUris(current), ...saved].slice(0, 8)),
      coverPreset: 'lock',
    }));
  }

  async function addPlaylistImages() {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.9,
      allowsMultipleSelection: true,
      selectionLimit: 8,
    });
    if (result.canceled || result.assets.length === 0) {
      return;
    }
    const saved: string[] = [];
    for (let index = 0; index < result.assets.length; index += 1) {
      saved.push(await persistPlaylistImage(result.assets[index].uri, index));
    }
    setSettings((current) => {
      const playlistUris = [...current.playlistUris, ...saved].slice(0, 12);
      return {
        ...current,
        playlistUris,
        coverUri: current.coverUri ?? playlistUris[0] ?? null,
        coverPreset: 'image',
      };
    });
  }

  async function enableSound(on: boolean) {
    if (!on) {
      setSettings((current) => ({ ...current, mic: false }));
      return;
    }
    if (!microphonePermission.hasPermission) {
      if (!microphonePermission.canRequestPermission) {
        setMessage('Mic blocked in iPhone Settings.');
        return;
      }
      const granted = await microphonePermission.requestPermission();
      if (!granted) {
        setMessage('Mic denied — staying silent.');
        return;
      }
    }
    setSettings((current) => ({ ...current, mic: true }));
  }

  function loadSelectedPreset(id: string) {
    const preset = settings.userPresets.find((item) => item.id === id);
    if (!preset) {
      return;
    }
    setSettings((current) => applyUserPreset(current, preset));
    setRenameDraft(preset.name);
    setMessage(`Loaded “${preset.name}”.`);
  }

  function saveCurrentAsPreset() {
    const name = presetNameDraft.trim() || renameDraft.trim();
    if (!name) {
      Alert.alert('Name needed', 'Type a preset name first.');
      return;
    }
    setSettings((current) => {
      const existed = current.userPresets.some(
        (p) => p.name.toLowerCase() === name.toLowerCase(),
      );
      const next = saveUserPreset(current, name);
      setMessage(existed ? `Overwrote preset “${name}”.` : `Saved preset “${name}”.`);
      return next;
    });
    setPresetNameDraft('');
    setRenameDraft(name);
  }

  if (!cameraPermission.hasPermission) {
    return (
      <SafeAreaView style={styles.permissionScreen}>
        <StatusBar style="light" />
        <Text style={styles.body}>Allow the camera to record under a cover screen.</Text>
        <Pressable
          style={styles.secondaryButton}
          onPress={() => {
            if (cameraPermission.canRequestPermission) {
              void cameraPermission.requestPermission();
            } else {
              void Linking.openSettings();
            }
          }}
        >
          <Text style={styles.secondaryLabel}>
            {cameraPermission.canRequestPermission ? 'Allow camera' : 'Open Settings'}
          </Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  const coverImages = imageCoverUris(settings);
  const playlistUri = coverImages[playlistIndex] ?? coverImages[0] ?? null;

  return (
    <TapRippleLayer>
    <View style={styles.root}>
      <StatusBar hidden={covering || needsAppLock} style="light" />

      {device ? (
        <View
          style={
            covering || !settings.showPreview || previewSlot.w < 8
              ? styles.hiddenCameraHost
              : {
                  position: 'absolute',
                  left: previewSlot.x,
                  top: previewSlot.y,
                  width: previewSlot.w,
                  height: previewSlot.h,
                  borderRadius: 16,
                  overflow: 'hidden',
                  zIndex: 1,
                }
          }
          pointerEvents="none"
        >
          <Camera
            style={StyleSheet.absoluteFill}
            device={device}
            isActive={
              cameraPermission.hasPermission &&
              (covering || appActive || phase !== 'idle' || settings.showPreview)
            }
            outputs={[videoOutput]}
            constraints={constraints}
            torchMode={torchOn ? 'on' : 'off'}
            zoom={zoom}
            enableLowLightBoost={device.supportsLowLightBoost ? settings.lowLight : undefined}
            resizeMode="cover"
            onStarted={() => setCameraReady(true)}
            onStopped={() => setCameraReady(false)}
            onError={(error) => {
              if (phaseRef.current === 'idle') {
                setMessage(errorText(error));
              }
            }}
          />
        </View>
      ) : null}

      <AccountSidebar
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        settings={settings}
        onChangeSettings={setSettings}
        onOpenRecordings={() => setRecordingsOpen(true)}
      />

      {!covering ? (
        <SafeAreaView style={styles.idleLayer} pointerEvents="box-none">
          <View style={styles.topBar}>
            <View style={styles.topBarSpacer} />
            <View style={styles.topBarSpacer} />
            <RecUploadRing status={driveRing.status} onPress={() => setAccountOpen(true)}>
              {user?.photoURL ? (
                <Image source={{ uri: user.photoURL }} style={styles.accountAvatar} />
              ) : (
                <View style={[styles.accountAvatar, styles.accountAvatarFallback]}>
                  <Text style={styles.accountAvatarLetter}>
                    {(user?.displayName ?? user?.email ?? 'A').slice(0, 1).toUpperCase()}
                  </Text>
                </View>
              )}
            </RecUploadRing>
          </View>
          <View
            ref={previewSlotRef}
            style={styles.previewWindowSpacer}
            onLayout={() => {
              previewSlotRef.current?.measureInWindow((x, y, w, h) => {
                setPreviewSlot({ x, y, w, h });
              });
            }}
          >
            {!settings.showPreview ? (
              <CoverLookPreview
                usePhoneRegularly={settings.usePhoneRegularly}
                coverPreset={settings.coverPreset}
                coverUri={playlistUri}
                fit={settings.fit}
                activeText={activeText}
                lockWallpaperUri={settings.lockWallpaperUri}
                homeShotUris={lockHomeUris(settings)}
              />
            ) : (
              <View style={styles.previewWindowFrame} />
            )}
          </View>

          <ScrollView style={styles.panel} contentContainerStyle={styles.panelContent} bounces={false}>
            {(freeBytes != null && freeBytes < LOW_STORAGE_BYTES) ||
            (batteryLevel != null && batteryLevel < 0.2) ||
            lowPower ? (
              <Text style={styles.warn}>
                {freeBytes != null && freeBytes < LOW_STORAGE_BYTES
                  ? `Low storage: ${formatBytes(freeBytes)}. `
                  : ''}
                {batteryLevel != null && batteryLevel < 0.2
                  ? `Battery ${Math.round(batteryLevel * 100)}%. `
                  : ''}
                {lowPower ? 'Low Power Mode on. ' : ''}
                Prefer 1080p/30 and plug in.
              </Text>
            ) : null}

            <Pressable
              style={[
                styles.secondaryButton,
                (phase === 'recording' || phase === 'starting') && styles.recStopButton,
              ]}
              onPress={() => void toggleMainRecording()}
            >
              <Text
                style={[
                  styles.secondaryLabel,
                  (phase === 'recording' || phase === 'starting') && styles.recStopLabel,
                ]}
              >
                {phase === 'stopping'
                  ? 'Stopping…'
                  : phase === 'recording' || phase === 'starting'
                    ? 'Stop recording'
                    : 'Start recording'}
              </Text>
            </Pressable>
            <Text style={styles.note}>
              Start → leave to Home (swipe apps) while it records → open BlacRec → Stop.
            </Text>

            <Pressable
              style={styles.secondaryButton}
              onPress={() => void enterStandby()}
              disabled={phase !== 'idle'}
            >
              <Text style={styles.secondaryLabel}>Standby</Text>
            </Pressable>
            <Text style={styles.note}>
              Standby = cover only. Double vol-down start/stop. Single vol-down back to main.
            </Text>

            <Text style={styles.label}>Presets</Text>
            {settings.userPresets.length === 0 ? (
              <Text style={styles.note}>No saved presets yet. Save your current setup below.</Text>
            ) : (
              <View style={styles.row}>
                {settings.userPresets.map((preset) => (
                  <Pressable
                    key={preset.id}
                    style={[
                      styles.presetChip,
                      settings.activeUserPresetId === preset.id && styles.presetChipOn,
                    ]}
                    onPress={() => loadSelectedPreset(preset.id)}
                    onLongPress={() => {
                      Alert.alert(preset.name, undefined, [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Delete',
                          style: 'destructive',
                          onPress: () =>
                            setSettings((current) => deleteUserPreset(current, preset.id)),
                        },
                      ]);
                    }}
                  >
                    <Text
                      style={[
                        styles.presetChipLabel,
                        settings.activeUserPresetId === preset.id && styles.presetChipLabelOn,
                      ]}
                    >
                      {preset.name}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
            <TextInput
              style={styles.pinInput}
              value={presetNameDraft}
              onChangeText={setPresetNameDraft}
              placeholder="New preset name"
              placeholderTextColor="#71717a"
            />
            <Pressable style={styles.secondaryButton} onPress={saveCurrentAsPreset}>
              <Text style={styles.secondaryLabel}>Save current as preset</Text>
            </Pressable>
            {settings.activeUserPresetId ? (
              <>
                <TextInput
                  style={styles.pinInput}
                  value={renameDraft}
                  onChangeText={setRenameDraft}
                  placeholder="Rename selected preset"
                  placeholderTextColor="#71717a"
                />
                <Pressable
                  style={styles.secondaryButton}
                  onPress={() => {
                    const id = settings.activeUserPresetId;
                    if (!id || !renameDraft.trim()) {
                      return;
                    }
                    setSettings((current) => renameUserPreset(current, id, renameDraft.trim()));
                    setMessage(`Renamed to “${renameDraft.trim()}”.`);
                  }}
                >
                  <Text style={styles.secondaryLabel}>Rename selected preset</Text>
                </Pressable>
              </>
            ) : null}

            <Text style={styles.note}>
              Vol down starts. While recording: vol down stops
              {settings.coverPreset === 'lock'
                ? '; vol up = power (black → wake to lock)'
                : '; vol up = mark'}
              . Triple-tap top-left on cover shows timer/space. Tiny top-right tap marks.
            </Text>

            <Text style={styles.label}>Use phone regularly</Text>
            <OptionRow
              options={[
                { id: 'on', label: 'On' },
                { id: 'off', label: 'Off' },
              ]}
              selected={settings.usePhoneRegularly ? 'on' : 'off'}
              onSelect={(value) =>
                setSettings((current) => ({
                  ...current,
                  usePhoneRegularly: value === 'on',
                  // Mic keeps the iOS audio session alive in background.
                  mic: value === 'on' ? true : current.mic,
                }))
              }
            />
            {!settings.usePhoneRegularly ? (
              <>
            <Text style={styles.label}>Cover</Text>
            <OptionRow<CoverPreset>
              options={[
                { id: 'black', label: 'Black' },
                { id: 'image', label: 'Img' },
                { id: 'text', label: 'Txt' },
                { id: 'lock', label: 'Lock' },
              ]}
              selected={settings.coverPreset}
              onSelect={(coverPreset) => setSettings((current) => ({ ...current, coverPreset }))}
            />

            {settings.coverPreset === 'image' ? (
              <>
                <Pressable style={styles.secondaryButton} onPress={() => void chooseCover()}>
                  {(settings.coverUri || coverImages[0]) ? (
                    <Image
                      source={{ uri: settings.coverUri ?? coverImages[0]! }}
                      style={styles.thumb}
                    />
                  ) : null}
                  <Text style={styles.secondaryLabel}>
                    {coverImages.length > 0 ? 'Change first picture' : 'Choose picture'}
                  </Text>
                </Pressable>
                <Pressable style={styles.secondaryButton} onPress={() => void addPlaylistImages()}>
                  <Text style={styles.secondaryLabel}>
                    Add more to rotate ({coverImages.length})
                  </Text>
                </Pressable>
                {coverImages.length > 1 ? (
                  <>
                    <Text style={styles.note}>
                      Rotates every {settings.playlistSeconds}s while recording.
                    </Text>
                    <OptionRow<string>
                      options={[
                        { id: '30', label: '30s' },
                        { id: '45', label: '45s' },
                        { id: '60', label: '60s' },
                        { id: '90', label: '90s' },
                      ]}
                      selected={String(settings.playlistSeconds)}
                      onSelect={(value) =>
                        setSettings((current) => ({
                          ...current,
                          playlistSeconds: Number(value),
                        }))
                      }
                    />
                    <Pressable
                      style={styles.secondaryButton}
                      onPress={() =>
                        setSettings((current) => {
                          const first =
                            current.coverUri ?? current.playlistUris[0] ?? null;
                          return {
                            ...current,
                            coverUri: first,
                            playlistUris: first ? [first] : [],
                          };
                        })
                      }
                    >
                      <Text style={styles.secondaryLabel}>Keep only first picture</Text>
                    </Pressable>
                  </>
                ) : null}
                <OptionRow<FitId>
                  options={[
                    { id: 'fill', label: 'Fill' },
                    { id: 'fit', label: 'Fit' },
                  ]}
                  selected={settings.fit}
                  onSelect={(fit) => setSettings((current) => ({ ...current, fit }))}
                />
              </>
            ) : null}

            {settings.coverPreset === 'text' ? (
              <Pressable
                style={styles.secondaryButton}
                onPress={() => {
                  const draft =
                    activeText ?? newTextPreset(`Text ${settings.textPresets.length + 1}`);
                  setEditorDraft(draft);
                  setEditorOpen(true);
                }}
              >
                <Text style={styles.secondaryLabel}>
                  {activeText ? 'Edit text' : 'Make text'}
                </Text>
              </Pressable>
            ) : null}

            {settings.coverPreset === 'lock' ? (
              <>
                <Pressable style={styles.secondaryButton} onPress={() => void chooseLockWallpaper()}>
                  {settings.lockWallpaperUri ? (
                    <Image source={{ uri: settings.lockWallpaperUri }} style={styles.thumb} />
                  ) : null}
                  <Text style={styles.secondaryLabel}>Lock picture</Text>
                </Pressable>
                <Text style={styles.note}>
                  Add Springboard screenshots as home pages. After unlock, swipe left/right.
                  Long-press a thumb to remove.
                </Text>
                <Pressable style={styles.secondaryButton} onPress={() => void addHomeShotPages()}>
                  <Text style={styles.secondaryLabel}>
                    {lockHomeUris(settings).length > 0
                      ? `Add home pages (${lockHomeUris(settings).length}/8)`
                      : 'Add home pages'}
                  </Text>
                </Pressable>
                {lockHomeUris(settings).length > 0 ? (
                  <View style={styles.homePageRow}>
                    {lockHomeUris(settings).map((uri, index) => (
                      <Pressable
                        key={`${uri}-${index}`}
                        style={styles.homePageThumbWrap}
                        onLongPress={() =>
                          setSettings((current) =>
                            withHomeShotUris(
                              current,
                              lockHomeUris(current).filter((_, i) => i !== index),
                            ),
                          )
                        }
                      >
                        <Image source={{ uri }} style={styles.homePageThumb} />
                        <Text style={styles.homePageIndex}>{index + 1}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                {lockHomeUris(settings).length > 0 ? (
                  <Pressable
                    style={styles.secondaryButton}
                    onPress={() => setSettings((current) => withHomeShotUris(current, []))}
                  >
                    <Text style={styles.secondaryLabel}>Clear home pages</Text>
                  </Pressable>
                ) : null}
                <TextInput
                  style={styles.pinInput}
                  value={settings.lockPin}
                  onChangeText={(lockPin) =>
                    setSettings((current) => ({
                      ...current,
                      lockPin: lockPin.replace(/[^0-9]/g, '').slice(0, 6),
                    }))
                  }
                  keyboardType="number-pad"
                  secureTextEntry
                  maxLength={6}
                  placeholder="Passcode (4–6 digits)"
                  placeholderTextColor="#71717a"
                />
                {settings.lockPin.length > 0 && settings.lockPin.length < 4 ? (
                  <Text style={styles.warn}>Need at least 4 digits.</Text>
                ) : null}
              </>
            ) : null}
              </>
            ) : null}

            <Text style={styles.label}>Orientation</Text>
            <OptionRow<OrientationId>
              options={[
                { id: 'portrait', label: 'Portrait' },
                { id: 'landscape', label: 'Landscape' },
                { id: 'auto', label: 'Auto' },
              ]}
              selected={settings.orientationLock}
              onSelect={(orientationLock) =>
                setSettings((current) => ({ ...current, orientationLock }))
              }
            />

            <Text style={styles.label}>Resolution</Text>
            <OptionRow<ResolutionId>
              options={[
                { id: '720', label: '720' },
                { id: '1080', label: '1080' },
                { id: '4k', label: '4K' },
              ]}
              selected={settings.resolution}
              onSelect={(resolution) => setSettings((current) => ({ ...current, resolution }))}
            />

            <Text style={styles.label}>FPS</Text>
            <OptionRow<string>
              options={FPS_OPTIONS.map((fps) => ({ id: String(fps), label: String(fps) }))}
              selected={String(settings.fps)}
              onSelect={(fps) =>
                setSettings((current) => ({ ...current, fps: Number(fps) as FpsId }))
              }
            />

            <Text style={styles.label}>Lens</Text>
            <OptionRow<LensId>
              options={[
                { id: 'ultra', label: '0.5' },
                { id: 'wide', label: '1x' },
                { id: 'front', label: 'Front' },
              ]}
              selected={settings.lens}
              onSelect={(lens) => setSettings((current) => ({ ...current, lens }))}
            />

            <Text style={styles.label}>Sound</Text>
            <OptionRow
              options={[
                { id: 'off', label: 'Off' },
                { id: 'on', label: 'On' },
              ]}
              selected={settings.mic ? 'on' : 'off'}
              onSelect={(value) => void enableSound(value === 'on')}
            />

            <Text style={styles.label}>Flash</Text>
            <OptionRow
              options={[
                { id: 'off', label: 'Off' },
                { id: 'on', label: 'On' },
              ]}
              selected={settings.flash ? 'on' : 'off'}
              onSelect={(value) =>
                setSettings((current) => ({ ...current, flash: value === 'on' }))
              }
            />

            <Text style={styles.note}>
              Cover uses your phone’s current brightness. Volume up (Lock) only dims to black for
              fake power, then restores that same brightness.
            </Text>

            {message ? <Text style={styles.message}>{message}</Text> : null}
            {saving ? <ActivityIndicator color="#fff" /> : null}
            {unsavedPath ? (
              <Pressable
                style={styles.secondaryButton}
                onPress={() => {
                  void (async () => {
                    setSaving(true);
                    try {
                      await saveVideoToPhotos(unsavedPath);
                      setUnsavedPath(null);
                      setMessage('Saved to Photos.');
                    } catch (error) {
                      setMessage(errorText(error));
                    } finally {
                      setSaving(false);
                    }
                  })();
                }}
              >
                <Text style={styles.secondaryLabel}>Save to Photos</Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </SafeAreaView>
      ) : (
        <View style={styles.cover}>
          {settings.usePhoneRegularly || settings.coverPreset === 'black' ? (
            <View style={styles.blackCover} />
          ) : null}
          {!settings.usePhoneRegularly &&
          settings.coverPreset === 'image' &&
          playlistUri ? (
            <Image
              source={{ uri: playlistUri }}
              style={styles.coverImage}
              resizeMode={settings.fit === 'fill' ? 'cover' : 'contain'}
            />
          ) : null}
          {!settings.usePhoneRegularly && settings.coverPreset === 'text' && activeText ? (
            <View style={[styles.blackCover, { backgroundColor: activeText.background }]}>
              {activeText.layers.map((layer) => (
                <Text
                  key={layer.id}
                  style={{
                    position: 'absolute',
                    left: layer.x * Dimensions.get('window').width - 90,
                    top: layer.y * Dimensions.get('window').height - 20,
                    width: 180,
                    textAlign: 'center',
                    color: layer.color,
                    fontSize: layer.size,
                    fontWeight: '700',
                  }}
                >
                  {layer.text}
                </Text>
              ))}
            </View>
          ) : null}
          {!settings.usePhoneRegularly && settings.coverPreset === 'lock' ? (
            <LockScreenCover
              surface={lockSurface}
              wallpaperUri={settings.lockWallpaperUri}
              homeShotUris={lockHomeUris(settings)}
              pin={settings.lockPin}
              onSwipeToPasscode={() => {
                lastLitSurfaceRef.current = 'passcode';
                setLockSurface('passcode');
              }}
              onUnlock={() => {
                lastLitSurfaceRef.current = 'home';
                setLockSurface('home');
              }}
              onBackToLock={() => {
                lastLitSurfaceRef.current = 'lock';
                setLockSurface('lock');
              }}
            />
          ) : null}

          {phase === 'recording' ? (
            <RecordingHud
              elapsedSec={elapsedSec}
              freeBytes={freeBytes}
              marks={marks}
              batterySaver={settings.batterySaver}
              hudVisible={hudVisible}
              onToggleHud={() => setHudVisible((v) => !v)}
              onMark={() => markRef.current()}
            />
          ) : null}
          {phase === 'standby' ? (
            <Pressable
              style={styles.standbyBadge}
              onPress={() => void exitStandbyRef.current()}
              hitSlop={12}
            >
              <Text style={styles.standbyBadgeText}>Standby · double vol↓ rec · tap exit</Text>
            </Pressable>
          ) : null}
          {markFlash ? <View style={styles.markFlash} pointerEvents="none" /> : null}
        </View>
      )}

      {!covering ? (
        <Pressable
          style={[
            styles.previewEyeHit,
            previewSlot.w > 8
              ? {
                  left: previewSlot.x,
                  top: previewSlot.y,
                  width: previewSlot.w,
                  height: previewSlot.h,
                }
              : styles.previewEyeHitFallback,
          ]}
          onPress={() =>
            setSettings((current) => ({ ...current, showPreview: !current.showPreview }))
          }
        >
          <View style={styles.eyePill}>
            <Text style={styles.eyeLabel}>{settings.showPreview ? 'Hide' : 'Show'}</Text>
          </View>
        </Pressable>
      ) : null}

      <RecordingsLibrary
        visible={recordingsOpen}
        onClose={() => setRecordingsOpen(false)}
        showWatermark={!quota?.unlimited || settings.watermarkOnVideos}
      />

      {needsAppLock ? (
        <AppLockGate pin={settings.appLockPin} onUnlock={() => setAppUnlocked(true)} />
      ) : null}

      {editorDraft ? (
        <TextPresetEditor
          visible={editorOpen}
          initial={editorDraft}
          onCancel={() => {
            setEditorOpen(false);
            setEditorDraft(null);
          }}
          onSave={(preset) => {
            setSettings((current) => {
              const exists = current.textPresets.some((item) => item.id === preset.id);
              return {
                ...current,
                coverPreset: 'text',
                activeTextPresetId: preset.id,
                textPresets: exists
                  ? current.textPresets.map((item) => (item.id === preset.id ? preset : item))
                  : [...current.textPresets, preset],
              };
            });
            setEditorOpen(false);
            setEditorDraft(null);
          }}
        />
      ) : null}
    </View>
    </TapRippleLayer>
  );
}

function CoverLookPreview({
  usePhoneRegularly,
  coverPreset,
  coverUri,
  fit,
  activeText,
  lockWallpaperUri,
  homeShotUris,
}: {
  usePhoneRegularly: boolean;
  coverPreset: CoverPreset;
  coverUri: string | null;
  fit: FitId;
  activeText: TextPreset | null;
  lockWallpaperUri: string | null;
  homeShotUris: string[];
}) {
  if (usePhoneRegularly || coverPreset === 'black') {
    return <View style={styles.coverLookRoot} />;
  }

  if (coverPreset === 'image' && coverUri) {
    return (
      <Image
        source={{ uri: coverUri }}
        style={styles.coverLookRoot}
        resizeMode={fit === 'fill' ? 'cover' : 'contain'}
      />
    );
  }

  if (coverPreset === 'text' && activeText) {
    return (
      <View style={[styles.coverLookRoot, { backgroundColor: activeText.background }]}>
        {activeText.layers.map((layer) => (
          <Text
            key={layer.id}
            numberOfLines={2}
            style={{
              position: 'absolute',
              left: `${Math.max(4, Math.min(70, layer.x * 100))}%`,
              top: `${Math.max(4, Math.min(80, layer.y * 100))}%`,
              width: '55%',
              textAlign: 'center',
              color: layer.color,
              fontSize: Math.max(10, Math.round(layer.size * 0.35)),
              fontWeight: '700',
            }}
          >
            {layer.text}
          </Text>
        ))}
      </View>
    );
  }

  if (coverPreset === 'lock') {
    const uri = lockWallpaperUri ?? homeShotUris[0] ?? null;
    return (
      <View style={styles.coverLookRoot}>
        {uri ? (
          <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        ) : null}
        <View style={styles.coverLookLockChrome}>
          <Text style={styles.coverLookLockTime}>9:41</Text>
          <Text style={styles.coverLookLockDate}>
            {homeShotUris.length > 1
              ? `Lock · ${homeShotUris.length} home pages`
              : 'Lock cover'}
          </Text>
        </View>
      </View>
    );
  }

  return <View style={styles.coverLookRoot} />;
}

function OptionRow<T extends string>({
  options,
  selected,
  onSelect,
}: {
  options: { id: T; label: string }[];
  selected: T;
  onSelect: (id: T) => void;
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
            <Text style={[styles.chipLabel, active && styles.chipLabelActive]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0a0b' },
  permissionScreen: {
    flex: 1,
    backgroundColor: '#111',
    padding: 24,
    justifyContent: 'center',
    gap: 16,
  },
  idleLayer: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 4,
    marginBottom: 4,
  },
  accountAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  accountAvatarFallback: {
    backgroundColor: '#3f3f46',
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountAvatarLetter: {
    color: '#fafafa',
    fontSize: 13,
    fontWeight: '700',
  },
  topBarSpacer: {
    width: 40,
  },
  homePageRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  homePageThumbWrap: {
    width: 56,
    height: 96,
    borderRadius: 10,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: '#18181b',
  },
  homePageThumb: {
    width: '100%',
    height: '100%',
  },
  homePageIndex: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    color: '#fafafa',
    fontSize: 10,
    fontWeight: '700',
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 4,
    borderRadius: 4,
    overflow: 'hidden',
  },
  previewEyeHit: {
    position: 'absolute',
    zIndex: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewEyeHitFallback: {
    top: 92,
    alignSelf: 'center',
    width: '72%',
    aspectRatio: 3 / 4,
    maxHeight: 240,
  },
  eyePill: {
    backgroundColor: 'rgba(10,10,12,0.72)',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.28)',
  },
  eyeLabel: {
    color: '#fafafa',
    fontSize: 13,
    fontWeight: '700',
  },
  previewWindowSpacer: {
    alignSelf: 'center',
    width: '72%',
    aspectRatio: 3 / 4,
    maxHeight: 240,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#111',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  previewWindowFrame: { flex: 1 },
  standbyBadge: {
    position: 'absolute',
    top: 54,
    alignSelf: 'center',
    zIndex: 40,
    backgroundColor: 'rgba(24,24,27,0.75)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  standbyBadgeText: {
    color: '#a1a1aa',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  coverLookRoot: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#000',
  },
  coverLookLockChrome: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    paddingTop: '18%',
  },
  coverLookLockTime: {
    color: '#fafafa',
    fontSize: 28,
    fontWeight: '200',
    letterSpacing: 1,
  },
  coverLookLockDate: {
    color: 'rgba(250,250,250,0.75)',
    fontSize: 11,
    marginTop: 2,
  },
  hiddenCameraHost: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    left: 0,
    top: 0,
    overflow: 'hidden',
  },
  panel: { flex: 1, marginTop: 10 },
  panelContent: {
    paddingHorizontal: 14,
    paddingBottom: 28,
    gap: 8,
  },
  body: { color: '#d4d4d8', fontSize: 15, lineHeight: 21 },
  label: { color: '#fff', fontSize: 13, fontWeight: '600', marginTop: 4 },
  note: { color: '#a1a1aa', fontSize: 12, lineHeight: 17 },
  warn: {
    color: '#fbbf24',
    backgroundColor: 'rgba(120,53,15,0.35)',
    borderRadius: 10,
    padding: 10,
    fontSize: 12,
    lineHeight: 17,
  },
  message: {
    color: '#fff',
    backgroundColor: '#27272a',
    borderRadius: 10,
    padding: 10,
    fontSize: 13,
  },
  row: { flexDirection: 'row', gap: 8 },
  chip: {
    flex: 1,
    minHeight: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#2a2a2e',
    paddingHorizontal: 4,
  },
  chipActive: { backgroundColor: '#e4e4e7' },
  chipLabel: { color: '#f4f4f5', fontSize: 12, fontWeight: '600' },
  chipLabelActive: { color: '#111' },
  presetChipOn: {
    backgroundColor: '#fafafa',
    borderColor: '#fafafa',
  },
  presetChipLabelOn: {
    color: '#0a0a0a',
  },
  presetChip: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: '#1f2937',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  presetChipLabel: { color: '#e5e7eb', fontSize: 12, fontWeight: '700' },
  secondaryButton: {
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: '#2a2a2e',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 12,
  },
  secondaryLabel: { color: '#fff', fontSize: 14, fontWeight: '600' },
  recStopButton: {
    backgroundColor: '#7f1d1d',
    borderColor: '#fca5a5',
  },
  recStopLabel: {
    color: '#fecaca',
  },
  thumb: { width: 34, height: 34, borderRadius: 7, backgroundColor: '#000' },
  pinInput: {
    borderRadius: 10,
    backgroundColor: '#1c1c1e',
    color: '#fff',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 18,
    letterSpacing: 4,
    textAlign: 'center',
  },
  cover: { ...StyleSheet.absoluteFill, backgroundColor: '#000', zIndex: 30 },
  coverImage: { width: '100%', height: '100%', backgroundColor: '#000' },
  blackCover: { ...StyleSheet.absoluteFill, backgroundColor: '#000' },
  markFlash: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
});
