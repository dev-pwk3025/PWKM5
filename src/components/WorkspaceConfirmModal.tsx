import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react';

export interface ConfirmOptions {
  title: string;
  description: string;
  details?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmDialogContext = createContext<ConfirmFn | null>(null);

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmDialogContext);
  if (!ctx) {
    throw new Error('useConfirm must be used inside ConfirmDialogProvider');
  }
  return ctx;
}

export const ConfirmDialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const confirm = useCallback<ConfirmFn>((opts) => {
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setOptions(opts);
    });
  }, []);

  const handleClose = useCallback((accepted: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setOptions(null);
    resolve?.(accepted);
  }, []);

  const isDanger = options?.tone === 'danger';

  return (
    <ConfirmDialogContext.Provider value={confirm}>
      {children}

      {options && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="workspace-confirm-title"
        >
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-indigo-200 bg-white shadow-2xl">
            <div
              className={`h-1.5 ${
                isDanger
                  ? 'bg-gradient-to-r from-red-500 to-rose-600'
                  : 'bg-gradient-to-r from-blue-600 via-indigo-600 to-cyan-500'
              }`}
            />
            <div className="p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                      isDanger
                        ? 'border-red-200 bg-red-50 text-red-700'
                        : 'border-blue-200 bg-blue-50 text-blue-700'
                    }`}
                  >
                    {isDanger ? (
                      <AlertTriangle className="h-5 w-5" />
                    ) : (
                      <CheckCircle2 className="h-5 w-5" />
                    )}
                  </div>
                  <div>
                    <h3
                      id="workspace-confirm-title"
                      className="text-base font-bold text-slate-900"
                    >
                      {options.title}
                    </h3>
                    <p className="mt-1 text-sm leading-relaxed text-slate-600">
                      {options.description}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleClose(false)}
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                  aria-label="ปิด"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {options.details && options.details.length > 0 && (
                <ul className="mt-4 space-y-1 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
                  {options.details.map((line, i) => (
                    <li key={i} className="leading-relaxed">
                      • {line}
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => handleClose(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
                >
                  {options.cancelLabel || 'ยกเลิก'}
                </button>
                <button
                  type="button"
                  onClick={() => handleClose(true)}
                  className={`rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors ${
                    isDanger
                      ? 'bg-red-700 hover:bg-red-800'
                      : 'bg-gradient-to-r from-blue-700 to-indigo-700 hover:opacity-95'
                  }`}
                >
                  {options.confirmLabel || 'ยืนยันดำเนินการ'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </ConfirmDialogContext.Provider>
  );
};
