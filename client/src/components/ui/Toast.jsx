import { createContext, useCallback, useContext, useState } from 'react';
import clsx from 'clsx';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';

const ToastContext = createContext(() => {});
const ICONS = { success: CircleCheck, error: CircleAlert, info: Info };
const TONES = { success: 'text-ok', error: 'text-danger', info: 'text-accent' };

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const dismiss = (id) => setToasts((t) => t.filter((x) => x.id !== id));

  const toast = useCallback((message, type = 'info') => {
    const id = crypto.randomUUID();
    setToasts((t) => [...t.slice(-3), { id, message, type }]);
    setTimeout(() => dismiss(id), 5000);
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2" role="status" aria-live="polite">
        {toasts.map((t) => {
          const Icon = ICONS[t.type];
          return (
            <div key={t.id} className="pointer-events-auto flex items-start gap-3 rounded-xl border border-line-strong bg-ink-850 p-3 text-sm shadow-xl animate-fade-in">
              <Icon className={clsx('mt-0.5 size-4 shrink-0', TONES[t.type])} aria-hidden />
              <p className="flex-1 text-fg">{t.message}</p>
              <button onClick={() => dismiss(t.id)} className="text-fg-faint hover:text-fg" aria-label="Dismiss">
                <X className="size-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
