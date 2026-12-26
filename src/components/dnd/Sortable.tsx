import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
  type ScreenReaderInstructions,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, type SortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { orderByIds, planReorder, type Reorderable, type ReorderPlan } from '@/core/reorder';

/** Elements that keep their own pointer behaviour: a press on them never starts a drag. */
const NO_DRAG =
  'button:not([data-drag-handle]), input, textarea, select, [contenteditable=true], [role=menu], [role=menuitem], [data-no-drag]';

const startsDrag = (target: EventTarget | null): boolean => !(target instanceof Element && target.closest(NO_DRAG));

class DragMouseSensor extends MouseSensor {
  static activators = [
    {
      eventName: 'onMouseDown' as const,
      handler: ({ nativeEvent: e }: React.MouseEvent): boolean =>
        e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && startsDrag(e.target),
    },
  ];
}

class DragTouchSensor extends TouchSensor {
  static activators = [
    {
      eventName: 'onTouchStart' as const,
      handler: ({ nativeEvent: e }: React.TouchEvent): boolean => startsDrag(e.target),
    },
  ];
}

/** Space picks up and drops; Enter is left to the element (links navigate, buttons act). */
const KEYS = { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter'] };

// Sensor options are module constants: `useSensor` memoizes on the options object, so inline literals would create new
// sensors on every render, which makes dnd-kit hand every draggable new listeners and re-render all of them.
const MOUSE_OPTIONS = { activationConstraint: { distance: 6 } };
const TOUCH_OPTIONS = { activationConstraint: { delay: 250, tolerance: 8 } };
const KEYBOARD_OPTIONS = { coordinateGetter: sortableKeyboardCoordinates, keyboardCodes: KEYS };

export interface SortableListProps<T extends Reorderable> {
  items: T[];
  /** Human name of an item for screen reader announcements. */
  label: (item: T) => string;
  /** Persists the move. The list shows `plan.next` right away and falls back to `items` once it settles. */
  onReorder: (plan: ReorderPlan<T>) => Promise<void> | void;
  strategy?: SortingStrategy;
  disabled?: boolean;
  /** Rendered in a portal under the pointer instead of moving the item itself (needed inside virtualized rows). */
  overlay?: (item: T) => ReactNode;
  /** Fires when a drag starts (id) and ends (null); lets the host pause its own arrow key handling. */
  onActiveChange?: (id: string | null) => void;
  /**
   * Fires with true when a drop shows the moved order ahead of its write and with false once `onReorder` settled
   * (the write is committed by then). Hosts mark their list `aria-busy` in between; a reload in that window
   * could still lose the move.
   */
  onSettlingChange?: (settling: boolean) => void;
  children: (items: T[], activeId: string | null) => ReactNode;
}

/**
 * dnd-kit wiring shared by Cards, Tabs and Boxes: mouse (6 px), touch (250 ms hold) and keyboard sensors,
 * optimistic order while the store writes, pinned groups respected, localized announcements.
 */
export function SortableList<T extends Reorderable>({
  items,
  label,
  onReorder,
  strategy,
  disabled,
  overlay,
  onActiveChange,
  onSettlingChange,
  children,
}: SortableListProps<T>) {
  const { t } = useTranslation();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [optimistic, setOptimistic] = useState<string[] | null>(null);
  const sensors = useSensors(
    useSensor(DragMouseSensor, MOUSE_OPTIONS),
    useSensor(DragTouchSensor, TOUCH_OPTIONS),
    useSensor(KeyboardSensor, KEYBOARD_OPTIONS),
  );

  const shown = useMemo(() => (optimistic ? orderByIds(items, optimistic) : items), [items, optimistic]);
  const ids = useMemo(() => shown.map((i) => i.id), [shown]);
  const nameOf = useCallback(
    (id: string | number | undefined) => {
      const item = items.find((i) => i.id === id);
      return item ? label(item) : '';
    },
    [items, label],
  );
  const positionOf = (id: string | number | undefined) => ids.indexOf(String(id)) + 1;
  const count = ids.length;

  const announcements: Announcements = {
    onDragStart: ({ active }) => t('dnd.start', { name: nameOf(active.id), position: positionOf(active.id), count }),
    onDragOver: ({ active, over }) =>
      over ? t('dnd.over', { name: nameOf(active.id), position: positionOf(over.id), count }) : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? t('dnd.end', { name: nameOf(active.id), position: positionOf(over.id), count })
        : t('dnd.cancel', { name: nameOf(active.id) }),
    onDragCancel: ({ active }) => t('dnd.cancel', { name: nameOf(active.id) }),
  };
  const instructions: ScreenReaderInstructions = { draggable: t('dnd.instructions') };

  // A pointer drag ends with a click on the item. dnd-kit stops that click from reaching React, but the
  // browser still runs the default action, which for a Link (Tab, Box) is a full page navigation.
  // The default is cancelled for the one click that follows a pointer drag.
  const swallowClick = useRef(false);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!swallowClick.current) return;
      swallowClick.current = false;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, []);
  const settle = (activator: Event | null) => {
    setActiveId(null);
    onActiveChange?.(null);
    if (activator && !(activator instanceof KeyboardEvent)) {
      swallowClick.current = true;
      window.setTimeout(() => {
        swallowClick.current = false;
      }, 300);
    }
  };

  const onDragStart = (e: DragStartEvent) => {
    setActiveId(String(e.active.id));
    onActiveChange?.(String(e.active.id));
  };
  const onDragEnd = (e: DragEndEvent) => {
    settle(e.activatorEvent);
    const over = e.over;
    if (!over || over.id === e.active.id) return;
    const plan = planReorder(shown, String(e.active.id), String(over.id));
    if (!plan) return;
    setOptimistic(plan.next.map((i) => i.id));
    onSettlingChange?.(true);
    void Promise.resolve(onReorder(plan)).finally(() => {
      setOptimistic(null);
      onSettlingChange?.(false);
    });
  };
  const activeItem = activeId ? items.find((i) => i.id === activeId) : undefined;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{ announcements, screenReaderInstructions: instructions }}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={(e) => settle(e.activatorEvent)}
    >
      <SortableContext items={ids} strategy={strategy} disabled={disabled}>
        {children(shown, activeId)}
      </SortableContext>
      {overlay ? <DragOverlay>{activeItem ? overlay(activeItem) : null}</DragOverlay> : null}
    </DndContext>
  );
}

export interface SortableItem {
  /** Ref for the element that moves (the whole item). */
  setNodeRef: (node: HTMLElement | null) => void;
  /** Ref for the element whose Space key picks the item up; defaults to the node itself when unused. */
  setActivatorNodeRef: (node: HTMLElement | null) => void;
  style: CSSProperties;
  isDragging: boolean;
  /** Mouse, touch and keyboard listeners: spread on the node (compose with existing handlers). */
  listeners: Record<string, (e: React.SyntheticEvent) => void>;
  /** ARIA for the activator: role description and the instructions id. */
  activatorProps: { 'aria-roledescription'?: string; 'aria-describedby'?: string };
}

export function useSortableItem(id: string, opts: { disabled?: boolean } = {}): SortableItem {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: opts.disabled,
  });
  const x = transform?.x ?? 0;
  const y = transform?.y ?? 0;
  const style = useMemo<CSSProperties>(
    () => ({
      transform: transform ? CSS.Translate.toString({ x, y, scaleX: 1, scaleY: 1 }) : undefined,
      transition,
      ...(isDragging ? { zIndex: 5, position: 'relative' as const, opacity: 0.85 } : {}),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [x, y, Boolean(transform), transition, isDragging],
  );
  const activatorProps = useMemo(
    () => ({
      'aria-roledescription': attributes['aria-roledescription'],
      'aria-describedby': attributes['aria-describedby'],
    }),
    [attributes],
  );
  // One object for as long as nothing changed, so a memoized item does not re-render on every scroll frame.
  return useMemo<SortableItem>(
    () => ({
      setNodeRef,
      setActivatorNodeRef,
      style,
      isDragging,
      listeners: (listeners ?? {}) as Record<string, (e: React.SyntheticEvent) => void>,
      activatorProps,
    }),
    [setNodeRef, setActivatorNodeRef, style, isDragging, listeners, activatorProps],
  );
}
