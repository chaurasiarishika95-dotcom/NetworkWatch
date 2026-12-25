'use client';
import { useEffect, useState } from 'react';

// "Check how it works" button + step-by-step slider. Self-contained styles so it works in any app.
export default function HowItWorks({ steps, accent = '#2563eb', dark = false, label = 'Check how it works' }) {
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const n = steps.length;
  const go = (k) => setI(Math.max(0, Math.min(n - 1, k)));
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
      if (e.key === 'ArrowRight') setI((x) => Math.min(n - 1, x + 1));
      if (e.key === 'ArrowLeft') setI((x) => Math.max(0, x - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, n]);
  const s = steps[i];
  const panelBg = dark ? '#0f172a' : '#ffffff', ink = dark ? '#e2e8f0' : '#1e293b', muted = dark ? '#94a3b8' : '#64748b', line = dark ? '#334155' : '#e2e8f0';
  const btn = { border: `1px solid ${line}`, background: 'transparent', color: ink, borderRadius: 10, padding: '10px 18px', fontSize: 15, fontWeight: 600, cursor: 'pointer' };
  return (
    <>
      <button
        type="button"
        onClick={() => { setI(0); setOpen(true); }}
        style={{ display: 'inline-flex', alignItems: 'center', gap: 10, marginTop: 12, padding: '12px 22px', fontSize: 16, fontWeight: 700, color: '#fff', background: accent, border: 'none', borderRadius: 12, cursor: 'pointer', boxShadow: `0 6px 18px ${accent}55` }}
      >
        <span aria-hidden style={{ display: 'inline-grid', placeItems: 'center', width: 24, height: 24, borderRadius: '50%', background: 'rgba(255,255,255,.25)', fontSize: 14 }}>▶</span>
        {label}
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="How this app works" onClick={() => setOpen(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(2,6,23,.65)', display: 'grid', placeItems: 'center', padding: 16 }}>
          <div onClick={(e) => e.stopPropagation()}
            style={{ width: 'min(680px, 100%)', background: panelBg, color: ink, borderRadius: 18, padding: '26px 26px 20px', boxShadow: '0 30px 80px rgba(0,0,0,.45)', border: `1px solid ${line}`, fontFamily: 'inherit' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
              <span style={{ fontSize: 13, fontWeight: 700, letterSpacing: '.08em', color: accent }}>HOW IT WORKS · STEP {i + 1} OF {n}</span>
              <button type="button" aria-label="Close" onClick={() => setOpen(false)} style={{ ...btn, padding: '4px 12px', fontSize: 18 }}>×</button>
            </div>
            <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start', minHeight: 170 }}>
              <div style={{ flex: 'none', width: 56, height: 56, borderRadius: 14, background: accent, color: '#fff', display: 'grid', placeItems: 'center', fontSize: 26, fontWeight: 800 }}>{i + 1}</div>
              <div>
                <h2 style={{ margin: '0 0 8px', fontSize: 22, lineHeight: 1.2, color: ink }}>{s.title}</h2>
                <p style={{ margin: '0 0 10px', fontSize: 16, lineHeight: 1.55, color: ink }}>{s.text}</p>
                {s.where && <p style={{ margin: 0, fontSize: 14, color: muted }}><b style={{ color: ink }}>Where on the page:</b> {s.where}</p>}
              </div>
            </div>
            <input type="range" min={0} max={n - 1} step={1} value={i} onChange={(e) => go(+e.target.value)} aria-label="Step"
              style={{ width: '100%', accentColor: accent, margin: '14px 0 8px' }} />
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginBottom: 14 }}>
              {steps.map((_, k) => (
                <button key={k} type="button" aria-label={`Step ${k + 1}`} onClick={() => go(k)}
                  style={{ width: k === i ? 26 : 10, height: 10, borderRadius: 999, border: 'none', cursor: 'pointer', background: k === i ? accent : line, transition: 'width .2s' }} />
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
              <button type="button" onClick={() => go(i - 1)} disabled={i === 0} style={{ ...btn, opacity: i === 0 ? 0.4 : 1 }}>← Back</button>
              {i < n - 1
                ? <button type="button" onClick={() => go(i + 1)} style={{ ...btn, background: accent, color: '#fff', border: 'none' }}>Next →</button>
                : <button type="button" onClick={() => setOpen(false)} style={{ ...btn, background: accent, color: '#fff', border: 'none' }}>Start using it</button>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
