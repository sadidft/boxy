import { describe, expect, it } from 'vitest';
import type { BoxMeta, Tab } from '@/data/types';
import { pickCaptureBox, pickCaptureTab } from './capture';

const box = (id: string, archived = false) => ({ id, archived }) as BoxMeta;
const tab = (id: string, kind: 'manual' | 'smart' = 'manual') => ({ id, kind }) as Tab;

describe('quick capture target', () => {
  it('prefers the Box being viewed, then the last Box, then the first visible one', () => {
    const boxes = [box('a'), box('b'), box('c', true)];
    expect(pickCaptureBox(boxes, 'b', 'a')).toBe('b');
    expect(pickCaptureBox(boxes, undefined, 'a')).toBe('a');
    expect(pickCaptureBox(boxes, 'c', 'c')).toBe('a');
    expect(pickCaptureBox(boxes, 'gone', 'gone')).toBe('a');
    expect(pickCaptureBox([box('c', true)], undefined, undefined)).toBeUndefined();
  });

  it('never picks a Smart Tab', () => {
    const tabs = [tab('s', 'smart'), tab('m1'), tab('m2')];
    expect(pickCaptureTab(tabs, 's', 'm2')).toBe('m2');
    expect(pickCaptureTab(tabs, undefined, undefined)).toBe('m1');
    expect(pickCaptureTab(tabs, 'm2', undefined)).toBe('m2');
    expect(pickCaptureTab([tab('s', 'smart')], 's', 's')).toBeUndefined();
  });
});
