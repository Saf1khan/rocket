'use client';

import { useEffect, useRef, useState } from 'react';
import { languages, type CodingRequest, type Language } from '@/lib/coding';

type Props = {
  initial: string;
  language: Language;
  previous?: string;
  onSolve: (task: CodingRequest) => void;
};

const control = 'rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs hover:bg-white/10 disabled:opacity-40';

export function CodingWorkspace({ initial, language, previous, onSolve }: Props) {
  const [question, setQuestion] = useState(initial.slice(0, 12000));
  const [selected, setSelected] = useState(language);
  const [image, setImage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const capture = useRef<MediaStream | null>(null);
  useEffect(() => () => capture.current?.getTracks().forEach(track => track.stop()), []);

  function preview(source: CanvasImageSource, width: number, height: number) {
    const node = canvas.current;
    if (!node) return;
    if (!width || !height) throw new Error('No image captured. Try uploading a screenshot.');
    const ratio = Math.min(1, 1920 / Math.max(width, height));
    node.width = Math.max(1, Math.round(width * ratio));
    node.height = Math.max(1, Math.round(height * ratio));
    const ctx = node.getContext('2d');
    if (!ctx) throw new Error('Image preview unavailable.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, node.width, node.height);
    ctx.drawImage(source, 0, 0, node.width, node.height);
    const data = node.toDataURL('image/jpeg', 0.9).split(',')[1];
    if (!data || data.length > 4000000) throw new Error('Image too large. Crop it to the problem and retry.');
    setImage(data);
  }

  async function attach(upload?: File) {
    if (busy) return;
    setBusy(true);
    setImage('');
    setError('');
    try {
      if (upload) {
        if (!upload.type.startsWith('image/') || upload.size > 15000000) {
          throw new Error('Choose an image smaller than 15 MB.');
        }
        const bitmap = await createImageBitmap(upload);
        try { preview(bitmap, bitmap.width, bitmap.height); }
        finally { bitmap.close(); }
      } else {
        if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Screen capture unavailable. Upload or paste an image.');
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        capture.current = stream;
        try {
          if (!canvas.current) return;
          const video = document.createElement('video');
          video.muted = true;
          video.playsInline = true;
          video.srcObject = stream;
          await Promise.race([video.play(), new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Capture timed out. Try uploading a screenshot.')), 6000))]);
          preview(video, video.videoWidth, video.videoHeight);
        } finally {
          stream.getTracks().forEach(track => track.stop());
          capture.current = null;
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read image.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-4 text-sm" onPaste={e => {
      const pasted = e.clipboardData.files[0];
      if (pasted?.type.startsWith('image/')) {
        e.preventDefault();
        void attach(pasted);
      }
    }} onSubmit={e => {
      e.preventDefault();
      if (busy || (!question.trim() && !image)) return;
      onSolve({ question: question.trim(), language: selected, imageBase64: image || undefined, previous });
    }}>
      <label className="block text-xs font-semibold text-zinc-300">Solution language
        <select value={selected} onChange={e => setSelected(e.target.value as Language)}
          className="mt-2 block w-full rounded-xl border border-white/15 bg-[#15121f] p-3 text-sm">
          {languages.map(item => <option key={item}>{item}</option>)}
        </select>
      </label>
      <label className="block text-xs font-semibold text-zinc-300">
        {previous ? 'What should change?' : 'Problem and constraints'}
        <textarea value={question} maxLength={12000} rows={previous ? 3 : 5}
          onChange={e => setQuestion(e.target.value)}
          placeholder={previous ? 'For example, solve it in constant extra space' : 'Type a problem or paste a screenshot…'}
          className="mt-2 block w-full rounded-xl border border-white/15 bg-[#15121f] p-3 text-base font-normal" />
      </label>
      {previous && <p className="text-xs text-violet-200">The selected solution will be included. Attach the original image again if needed.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={control} onClick={() => file.current?.click()}>Upload image</button>
        <button type="button" disabled={busy} className={control} onClick={() => attach()}>Capture screen</button>
        {image && <button type="button" className={control} onClick={() => setImage('')}>Remove image</button>}
        <input ref={file} hidden type="file" accept="image/*" onChange={e => {
          const upload = e.target.files?.[0];
          e.target.value = '';
          if (upload) void attach(upload);
        }} />
      </div>
      <canvas ref={canvas} hidden={!image} aria-label="Image preview" className="max-h-64 w-full rounded-lg bg-black/30 object-contain" />
      {error && <p role="alert" className="text-xs text-amber-200">{error}</p>}
      <p className="text-xs leading-relaxed text-zinc-400">Review any image for private details. Only the submitted problem, language, attached image and selected solution go to Gemini.</p>
      <button disabled={busy || (!question.trim() && !image)}
        className="w-full rounded-xl bg-[#cef574] p-3 text-sm font-semibold text-zinc-950 disabled:opacity-40">
        {busy ? 'Preparing image…' : previous ? 'Update solution' : 'Solve problem'}
      </button>
    </form>
  );
}
