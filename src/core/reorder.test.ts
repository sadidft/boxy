import { describe, expect, it } from 'vitest';
import { arrayMove, orderByIds, planReorder } from './reorder';

const ids = (xs: { id: string }[]) => xs.map((x) => x.id).join('');

describe('planReorder', () => {
  const plain = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

  it('moves forward and backward inside a flat list', () => {
    const fwd = planReorder(plain, 'a', 'c')!;
    expect(ids(fwd.next)).toBe('bcad');
    expect(fwd).toMatchObject({ afterId: 'c', beforeId: 'd' });

    const back = planReorder(plain, 'd', 'b')!;
    expect(ids(back.next)).toBe('adbc');
    expect(back).toMatchObject({ afterId: 'a', beforeId: 'b' });
  });

  it('handles the edges', () => {
    expect(planReorder(plain, 'c', 'a')).toMatchObject({ afterId: null, beforeId: 'a' });
    expect(ids(planReorder(plain, 'c', 'a')!.next)).toBe('cabd');
    expect(planReorder(plain, 'a', 'd')).toMatchObject({ afterId: 'd', beforeId: null });
    expect(ids(planReorder(plain, 'a', 'd')!.next)).toBe('bcda');
  });

  it('returns null when nothing changes', () => {
    expect(planReorder(plain, 'a', 'a')).toBeNull();
    expect(planReorder(plain, 'zz', 'a')).toBeNull();
    expect(planReorder(plain, 'a', 'zz')).toBeNull();
    expect(planReorder([{ id: 'only' }], 'only', 'only')).toBeNull();
  });

  it('keeps pinned and unpinned groups apart', () => {
    const mixed = [{ id: 'p1', pinned: true }, { id: 'p2', pinned: true }, { id: 'u1' }, { id: 'u2' }, { id: 'u3' }];
    // Dropping an unpinned card onto a pinned one lands it first among the unpinned ones.
    const up = planReorder(mixed, 'u3', 'p1')!;
    expect(ids(up.next)).toBe('p1p2u3u1u2');
    expect(up).toMatchObject({ afterId: null, beforeId: 'u1' });
    // Dropping a pinned card onto the last unpinned one lands it last among the pinned ones.
    const down = planReorder(mixed, 'p1', 'u3')!;
    expect(ids(down.next)).toBe('p2p1u1u2u3');
    expect(down).toMatchObject({ afterId: 'p2', beforeId: null });
    // A lone pinned card has nowhere to go.
    expect(planReorder([{ id: 'p', pinned: true }, { id: 'u' }], 'p', 'u')).toBeNull();
    // Already in place inside its group: no write.
    expect(planReorder(mixed, 'u1', 'p2')).toBeNull();
  });
});

describe('helpers', () => {
  it('arrayMove does not mutate and moves both ways', () => {
    const src = [1, 2, 3, 4];
    expect(arrayMove(src, 0, 2)).toEqual([2, 3, 1, 4]);
    expect(arrayMove(src, 3, 1)).toEqual([1, 4, 2, 3]);
    expect(src).toEqual([1, 2, 3, 4]);
  });

  it('orderByIds follows the given order and appends unknown items', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'x' }];
    expect(ids(orderByIds(items, ['c', 'a', 'b']))).toBe('cabx');
  });
});
