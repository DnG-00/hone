import { Dialog as D } from 'radix-ui';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from './button';
import { ConfirmContext, type Ask, type ConfirmOptions } from './confirm';

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolve = useRef<(v: boolean) => void>(() => {});
  const ask = useCallback<Ask>(
    (o) =>
      new Promise((res) => {
        resolve.current = res;
        setOpts(o);
      }),
    [],
  );
  const close = (v: boolean) => {
    resolve.current(v);
    setOpts(null);
  };
  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      <D.Root open={!!opts} onOpenChange={(o) => !o && close(false)}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-50 bg-black/40" />
          <D.Content className="fixed left-1/2 top-1/2 z-50 w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line bg-surface p-5 shadow-xl">
            <D.Title className="text-base font-semibold text-ink">{opts?.title}</D.Title>
            <D.Description asChild>
              <div className="mt-2 text-sm text-ink-2">{opts?.body}</div>
            </D.Description>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="secondary" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button variant={opts?.danger ? 'danger' : 'primary'} onClick={() => close(true)} autoFocus>
                {opts?.confirm ?? 'OK'}
              </Button>
            </div>
          </D.Content>
        </D.Portal>
      </D.Root>
    </ConfirmContext.Provider>
  );
}

/** A modal panel: title, optional description, any content. Closes on Esc, the overlay or the × button. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className = 'w-[min(44rem,calc(100vw-2rem))]',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <D.Content
          className={`fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-line bg-surface p-5 shadow-xl ${className}`}
          {...(description ? {} : { 'aria-describedby': undefined })}
        >
          <div className="flex items-start justify-between gap-3">
            <D.Title className="text-base font-semibold text-ink">{title}</D.Title>
            <D.Close className="-m-1 rounded-md p-1 text-ink-3 hover:bg-surface-2 hover:text-ink" aria-label="Close">
              <X className="size-4" />
            </D.Close>
          </div>
          {description ? (
            <D.Description asChild>
              <div className="mt-1 text-sm text-ink-2">{description}</div>
            </D.Description>
          ) : null}
          <div className="mt-4">{children}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
