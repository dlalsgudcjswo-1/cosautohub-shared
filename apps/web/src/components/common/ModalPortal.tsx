import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';

export function ModalPortal({ children }: { children: React.ReactNode }) {
  const el = useMemo(() => document.createElement('div'), []);

  useEffect(() => {
    const root = document.getElementById('modal-root') ?? document.body;
    root.appendChild(el);
    return () => {
      try {
        root.removeChild(el);
      } catch {
        // ignore
      }
    };
  }, [el]);

  return createPortal(children, el);
}
