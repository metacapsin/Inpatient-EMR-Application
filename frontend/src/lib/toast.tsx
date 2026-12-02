/**
 * Global app toast — single surface (Sonner).
 * Import: `import { toast } from '@/lib/toast'`
 */
import { Toaster, toast as sonner } from 'sonner';
import type { ExternalToast, ToastT } from 'sonner';
import type { ReactNode } from 'react';

export type ToastOptions = ExternalToast;

const DEFAULT_DURATION = 4000;

function withDefaults(opts?: ToastOptions): ToastOptions {
    return { duration: DEFAULT_DURATION, ...opts };
}

/** Canonical toast API used across Notes, facesheet, ADT, billing, etc. */
export const toast = Object.assign(
    (message: string | ReactNode, opts?: ToastOptions) => sonner(message, withDefaults(opts)),
    {
        success: (message: string | ReactNode, opts?: ToastOptions) =>
            sonner.success(message, withDefaults(opts)),
        error: (message: string | ReactNode, opts?: ToastOptions) =>
            sonner.error(message, withDefaults({ duration: 5000, ...opts })),
        info: (message: string | ReactNode, opts?: ToastOptions) =>
            sonner.info(message, withDefaults(opts)),
        warning: (message: string | ReactNode, opts?: ToastOptions) =>
            sonner.warning(message, withDefaults(opts)),
        message: (message: string | ReactNode, opts?: ToastOptions) =>
            sonner.message(message, withDefaults(opts)),
        loading: (message: string | ReactNode, opts?: ToastOptions) =>
            sonner.loading(message, withDefaults({ duration: Infinity, ...opts })),
        promise: sonner.promise.bind(sonner),
        dismiss: sonner.dismiss.bind(sonner),
        custom: sonner.custom.bind(sonner),
    },
);

/** Mount once in the app root. */
export function GlobalToaster() {
    return (
        <Toaster
            position="top-right"
            richColors
            closeButton
            expand={false}
            visibleToasts={4}
            gap={10}
            offset={16}
            toastOptions={{
                duration: DEFAULT_DURATION,
                classNames: {
                    toast: 'emr-toast border shadow-lg !font-nunito',
                    title: 'text-sm font-semibold',
                    description: 'text-xs opacity-90',
                    actionButton: '!bg-primary !text-white',
                    cancelButton: '!bg-gray-100 !text-gray-700',
                    closeButton: '!border-emr-border',
                    success: '!border-emr-success/30',
                    error: '!border-emr-danger/30',
                    warning: '!border-emr-warning/30',
                    info: '!border-emr-info/30',
                },
            }}
        />
    );
}

export type { ToastT };
