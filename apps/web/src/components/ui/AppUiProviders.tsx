'use client';

import { MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';
import { Toaster } from 'sonner';

/**
 * Root UI runtime providers:
 * - Enforces global `reducedMotion="user"` across all `motion/react` animations.
 * - Mounts a single RTL Sonner toast region with explicit close buttons and logical styling.
 */
export function AppUiProviders({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      {children}
      <Toaster
        dir="rtl"
        position="top-center"
        richColors
        closeButton
        duration={4500}
        toastOptions={{
          classNames: {
            toast:
              'font-sans border border-[#0B1F3A]/15 bg-white text-[#0B1F3A] shadow-floating rounded-card text-sm text-start',
            title: 'font-bold text-[#0B1F3A]',
            description: 'text-xs text-[#475569]',
            closeButton: 'border border-[#0B1F3A]/15 bg-white text-[#0B1F3A]',
          },
        }}
      />
    </MotionConfig>
  );
}
