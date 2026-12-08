'use client';

import { useEffect, useState } from 'react';
import { CodeTools } from '@/components/code-tools';
import { TOOLS_CODE_KEY } from '@/lib/format';

/** Check BDScript for errors and run it in the simulator. */
export default function ToolsPage() {
  const [code, setCode] = useState('');
  useEffect(() => {
    setCode(sessionStorage.getItem(TOOLS_CODE_KEY) ?? '');
  }, []);
  useEffect(() => {
    sessionStorage.setItem(TOOLS_CODE_KEY, code);
  }, [code]);

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-head">
          <div>
            <h1>Check &amp; simulate</h1>
            <p className="muted" style={{ margin: '4px 0 0' }}>
              Paste BDScript to find errors, or simulate it to see what your bot would reply. Discord actions (bans,
              roles, messages elsewhere) are listed, not performed.
            </p>
          </div>
        </div>
        <div className="split">
          <textarea
            className="code editor"
            spellCheck={false}
            placeholder={'$nomention\n$title[Hello $username!]\n$description[You said: $message]'}
            value={code}
            maxLength={20000}
            onChange={(e) => setCode(e.target.value)}
          />
          <CodeTools code={code} />
        </div>
      </div>
    </div>
  );
}
