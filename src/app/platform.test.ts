import { describe, expect, it } from 'vitest';
import { isIosDevice } from './platform';

const ua = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  chromeIos:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.0.0 Mobile/15E148 Safari/604.1',
  ipadOs:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  android:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
};

describe('isIosDevice', () => {
  it('recognises iPhone and every iOS browser, since all of them are WebKit', () => {
    expect(isIosDevice({ userAgent: ua.iphone, platform: 'iPhone', maxTouchPoints: 5 })).toBe(true);
    expect(isIosDevice({ userAgent: ua.chromeIos, platform: 'iPhone', maxTouchPoints: 5 })).toBe(true);
  });

  it('tells an iPad with a desktop user agent from a Mac by its touch screen', () => {
    expect(isIosDevice({ userAgent: ua.ipadOs, platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
    expect(isIosDevice({ userAgent: ua.mac, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
  });

  it('leaves Android, Windows and Linux alone', () => {
    expect(isIosDevice({ userAgent: ua.android, platform: 'Linux armv81', maxTouchPoints: 5 })).toBe(false);
    expect(isIosDevice({ userAgent: ua.windows, platform: 'Win32', maxTouchPoints: 10 })).toBe(false);
  });
});
