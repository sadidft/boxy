/**
 * Platform facts that change what Boxy tells the user. Pure functions take their inputs so tests can
 * cover every browser without faking globals; the no-argument wrappers read the real ones.
 */

export interface PlatformInput {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
}

/** iPhone, iPad and iPod, including iPadOS 13+, which reports itself as a Mac with a touch screen. */
export function isIosDevice({ userAgent, platform, maxTouchPoints }: PlatformInput): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return platform === 'MacIntel' && maxTouchPoints > 1;
}

function readPlatform(): PlatformInput | null {
  if (typeof navigator === 'undefined') return null;
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
  };
}

export function onIos(): boolean {
  const p = readPlatform();
  return p ? isIosDevice(p) : false;
}

/** Opened from the Home Screen (or as an installed app) rather than in a browser tab. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  return typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
}

/**
 * On iOS every browser uses WebKit, and WebKit deletes the storage of a site that has not been opened for
 * seven days, unless the site was added to the Home Screen. Boxy keeps its data in that storage, so this
 * is the one platform where "offline first" needs an extra step from the user.
 */
export function iosStorageAtRisk(): boolean {
  return onIos() && !isStandalone();
}
