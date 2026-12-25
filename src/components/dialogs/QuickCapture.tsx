import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from '@tanstack/react-router';
import { useSettings } from '@/app/settings-store';
import { toast } from '@/app/ui-store';
import { createCardFromText } from '@/app/actions';
import { createTab } from '@/data/repo/tabs';
import { useBoxes, useTabs } from '@/hooks/data';
import { modKey } from '@/hooks/format';
import { Button, Dialog, Field, Kbd } from '@/components/ui/primitives';
import { pickCaptureBox, pickCaptureTab } from './capture';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The Box and Tab on screen, used as the default target. */
  currentBoxId?: string;
  currentTabId?: string;
}

/** A small dialog reachable from anywhere (Mod+Shift+N) that files a new Card without leaving the current screen. */
export function QuickCapture({ open, onOpenChange, currentBoxId, currentTabId }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const settings = useSettings((s) => s.settings);
  const boxes = useBoxes();
  const [text, setText] = useState('');
  // User choices; while unset, the defaults below follow the screen and the data as they load.
  const [chosenBoxId, setChosenBoxId] = useState<string | undefined>(undefined);
  const [chosenTabId, setChosenTabId] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  // Each opening starts again from the Box and Tab on screen.
  useEffect(() => {
    if (!open) return;
    setChosenBoxId(undefined);
    setChosenTabId(undefined);
    requestAnimationFrame(() => textRef.current?.focus());
  }, [open]);

  const boxId = chosenBoxId ?? pickCaptureBox(boxes ?? [], currentBoxId, settings.lastBoxId);
  const tabs = useTabs(boxId);
  const regularTabs = useMemo(() => (tabs ?? []).filter((x) => x.kind !== 'smart'), [tabs]);
  const effectiveTabId = useMemo(
    () =>
      pickCaptureTab(
        tabs ?? [],
        chosenTabId ?? (boxId === currentBoxId ? currentTabId : undefined),
        boxId ? settings.lastTabByBox[boxId] : undefined,
      ),
    [tabs, chosenTabId, boxId, currentBoxId, currentTabId, settings.lastTabByBox],
  );
  const box = boxes?.find((b) => b.id === boxId);
  const canSave = Boolean(text.trim()) && Boolean(box) && tabs !== undefined && !busy;

  const save = async () => {
    if (!canSave || !boxId || !box) return;
    setBusy(true);
    try {
      let target = effectiveTabId;
      let tabName = regularTabs.find((x) => x.id === target)?.name ?? '';
      if (!target) {
        tabName = t('capture.inboxTab');
        target = await createTab(boxId, { name: tabName });
      }
      const cardId = await createCardFromText(boxId, target, text);
      const to = { boxId, tabId: target, cardId };
      toast(t('capture.saved', { box: box.name, tab: tabName }), {
        kind: 'success',
        action: {
          label: t('capture.open'),
          onClick: () => void navigate({ to: '/b/$boxId/t/$tabId/c/$cardId', params: to }),
        },
      });
      setText('');
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('capture.title')}
      description={t('capture.hint')}
      width="md"
      footer={
        <>
          <span className="mr-auto text-[0.85em] text-dim">
            <Kbd>{modKey}</Kbd> + <Kbd>Enter</Kbd> {t('capture.saves')}
          </span>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" icon="check" disabled={!canSave} aria-busy={busy} onClick={() => void save()}>
            {t('capture.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <textarea
          ref={textRef}
          className="textarea min-h-[140px]"
          value={text}
          placeholder={t('capture.placeholder')}
          aria-label={t('capture.text')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void save();
            }
          }}
        />
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('capture.box')}>
            <select
              className="select w-full"
              value={boxId ?? ''}
              onChange={(e) => {
                setChosenBoxId(e.target.value);
                setChosenTabId(undefined);
              }}
            >
              {(boxes ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t('capture.tab')}
            hint={
              regularTabs.length === 0 && tabs !== undefined
                ? t('capture.noTabs', { name: t('capture.inboxTab') })
                : undefined
            }
          >
            <select
              className="select w-full"
              value={effectiveTabId ?? ''}
              onChange={(e) => setChosenTabId(e.target.value)}
              disabled={regularTabs.length === 0}
            >
              {regularTabs.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </div>
    </Dialog>
  );
}
