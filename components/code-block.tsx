'use client';

import { useMemo, useState } from 'react';
import hljs from 'highlight.js/lib/core';
import python from 'highlight.js/lib/languages/python';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import java from 'highlight.js/lib/languages/java';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import sql from 'highlight.js/lib/languages/sql';
import 'highlight.js/styles/github-dark.css';

for (const [name, grammar] of Object.entries({ python, javascript, typescript, java, cpp, csharp, go, rust, sql })) {
  hljs.registerLanguage(name, grammar);
}

export default function CodeBlock({ code, tag, complete }: { code: string; tag: string; complete: boolean }) {
  const [copy, setCopy] = useState('Copy code');
  const language = tag === 'c++' ? 'cpp' : tag === 'c#' ? 'csharp' : tag;
  const highlighted = useMemo(() => {
    if (!complete || !hljs.getLanguage(language)) return null;
    return hljs.highlight(code, { language, ignoreIllegals: true }).value;
  }, [code, language, complete]);
  return (
    <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0d1117]">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 text-xs text-zinc-300">
        <span>{tag || 'Code'}</span>
        <button disabled={!complete} className="rounded-lg bg-white/10 px-3 py-2" onClick={async () => {
          try {
            await navigator.clipboard.writeText(code);
            setCopy('Copied');
          } catch {
            setCopy('Select code to copy');
          }
        }}>{complete ? copy : 'Writing…'}</button>
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-[0.8em] leading-relaxed">
        {highlighted ? <code dangerouslySetInnerHTML={{ __html: highlighted }} /> : <code>{code}</code>}
      </pre>
    </div>
  );
}
