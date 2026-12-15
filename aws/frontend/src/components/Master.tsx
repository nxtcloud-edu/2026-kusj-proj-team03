import type { ReactNode } from 'react';

export function Master({ name = 'TAROT MASTER', accent = '#d8b46a', children }: { name?: string; accent?: string; children: ReactNode }) {
  return (
    <div className="my-4 rounded-xl border-l-4 bg-white/5 px-4 py-3 text-left leading-relaxed" style={{ borderColor: accent }}>
      <b className="mb-1 block text-xs tracking-widest" style={{ color: accent }}>
        {name}
      </b>
      {children}
    </div>
  );
}
