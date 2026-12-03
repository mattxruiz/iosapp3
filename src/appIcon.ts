import {
  getAppIconName,
  resetAppIcon,
  setAlternateAppIcon,
  supportsAlternateIcons,
} from 'expo-alternate-app-icons';

/** Bundled disguise templates — labels shown as 1–5 in UI. */
export const APP_ICON_TEMPLATES = [
  {
    id: 'Icon1',
    label: '1',
    preview: require('../assets/icons/icon-1.png'),
    hint: 'Messages-style',
  },
  {
    id: 'Icon2',
    label: '2',
    preview: require('../assets/icons/icon-2.png'),
    hint: 'Camera-style',
  },
  {
    id: 'Icon3',
    label: '3',
    preview: require('../assets/icons/icon-3.png'),
    hint: 'Photos-style',
  },
  {
    id: 'Icon4',
    label: '4',
    preview: require('../assets/icons/icon-4.png'),
    hint: 'Video-style',
  },
  {
    id: 'Icon5',
    label: '5',
    preview: require('../assets/icons/icon-5.png'),
    hint: 'Maps-style',
  },
] as const;

export type AppIconTemplateId = (typeof APP_ICON_TEMPLATES)[number]['id'];

export function canChangeAppIcon(): boolean {
  return supportsAlternateIcons;
}

export function currentAppIconName(): string | null {
  try {
    return getAppIconName();
  } catch {
    return null;
  }
}

export async function applyAppIcon(name: AppIconTemplateId | null): Promise<void> {
  if (!supportsAlternateIcons) {
    throw new Error('App icon change needs a rebuilt iPhone install (not Expo Go).');
  }
  if (name == null) {
    await resetAppIcon();
    return;
  }
  await setAlternateAppIcon(name);
}
