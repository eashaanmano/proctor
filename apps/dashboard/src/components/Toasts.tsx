import { useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import type { Mark } from '../lib/format';
import { Pictogram } from './Pictogram';

interface Toast {
  id: number;
  mark: Mark;
  text: string;
}

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function toast(mark: Mark, text: string, ms = 4200): void {
  const id = nextId++;
  toasts = [...toasts.slice(-3), { id, mark, text }];
  emit();
  setTimeout(() => dismiss(id), ms);
}

function dismiss(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

/** Confirmations for decisions and failures, announced to screen readers as they appear. */
export function Toasts() {
  const list = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => toasts,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast toast--${t.mark}`}>
          <span className={`toast__pict mark--${t.mark}`}>
            <Pictogram mark={t.mark} size={14} />
          </span>
          <span className="toast__text">{t.text}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
