"use client";

import { ExternalLink, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";

const PHONE_WIDTH = 402;
const PHONE_HEIGHT = 874;
const FRAME_PADDING = 8;

export default function IPhone16ProPreview() {
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const updateScale = () => {
      const widthScale = (window.innerWidth - 32) / (PHONE_WIDTH + FRAME_PADDING * 2);
      const heightScale = (window.innerHeight - 88) / (PHONE_HEIGHT + FRAME_PADDING * 2);
      setScale(Math.min(1, widthScale, heightScale));
    };

    updateScale();
    window.addEventListener("resize", updateScale);
    return () => window.removeEventListener("resize", updateScale);
  }, []);

  const frameWidth = PHONE_WIDTH + FRAME_PADDING * 2;
  const frameHeight = PHONE_HEIGHT + FRAME_PADDING * 2;

  return (
    <main className="flex min-h-dvh flex-col items-center overflow-hidden bg-canvas px-4 py-3 text-slate-100">
      <header className="mb-3 flex w-full max-w-[418px] items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Smartphone size={18} className="shrink-0 text-aqua" />
          <p className="truncate text-sm font-semibold">iPhone 16 Pro</p>
          <span className="shrink-0 text-xs tabular-nums text-slate-500">402 × 874</span>
        </div>
        <a href="/" target="_blank" rel="noreferrer" aria-label="打开实际页面" title="打开实际页面" className="icon-button h-9 w-9">
          <ExternalLink size={16} />
        </a>
      </header>

      <div style={{ width: frameWidth * scale, height: frameHeight * scale }}>
        <div
          className="origin-top-left overflow-hidden rounded-[32px] border-[8px] border-[#050708] bg-[#050708] shadow-deep"
          style={{ width: frameWidth, height: frameHeight, transform: `scale(${scale})` }}
        >
          <iframe
            src="/"
            title="iPhone 16 Pro 手机端预览"
            className="block border-0 bg-canvas"
            style={{ width: PHONE_WIDTH, height: PHONE_HEIGHT }}
          />
        </div>
      </div>
    </main>
  );
}
