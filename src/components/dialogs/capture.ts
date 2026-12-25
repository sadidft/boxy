import type { BoxId, BoxMeta, Tab, TabId } from '@/data/types';
import { isSmartTab } from '@/data/repo/tabs';

/**
 * Where a quick capture goes by default: the Box being viewed, else the last Box, else the first; inside it the
 * Tab being viewed, else the last Tab used there, else the first regular Tab. Smart Tabs never receive Cards.
 */
export function pickCaptureBox(
  boxes: readonly BoxMeta[],
  current: BoxId | undefined,
  last: BoxId | undefined,
): BoxId | undefined {
  const visible = boxes.filter((b) => !b.archived);
  const pick = (id: BoxId | undefined) => (id && visible.some((b) => b.id === id) ? id : undefined);
  return pick(current) ?? pick(last) ?? visible[0]?.id;
}

export function pickCaptureTab(
  tabs: readonly Tab[],
  current: TabId | undefined,
  last: TabId | undefined,
): TabId | undefined {
  const regular = tabs.filter((t) => !isSmartTab(t));
  const pick = (id: TabId | undefined) => (id && regular.some((t) => t.id === id) ? id : undefined);
  return pick(current) ?? pick(last) ?? regular[0]?.id;
}
