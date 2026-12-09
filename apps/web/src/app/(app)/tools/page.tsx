'use client';

import { useEffect, useRef, useState } from 'react';
import { BdscriptEditor, type EditorHandle } from '@/components/bdscript-editor';
import { CheckErrors, CheckStatus, CodeTools, useAutoCheck } from '@/components/code-tools';
import { errorRange } from '@/lib/bdscript-highlight';
import { TOOLS_CODE_KEY } from '@/lib/format';

/** Any BDScript: checked for errors as you type, and run in the simulator. */
export default function ToolsPage() {
  const [code, setCode] = useState('');
  const editor = useRef<EditorHandle>(null);
  const check = useAutoCheck(code, true, 400);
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
              Paste BDScript and errors are underlined as you type. Simulate shows what your bot would reply; Discord
              actions (bans, roles, messages elsewhere) are listed, not performed.
            </p>
          </div>
        </div>
        <div className="split">
          <div className="stack">
            <div className="row between">
              <span className="muted small">BDScript</span>
              <CheckStatus check={check} />
            </div>
            <BdscriptEditor
              ref={editor}
              label="BDScript code"
              value={code}
              onChange={setCode}
              diagnostics={check.diagnostics}
              placeholder={'$nomention\n$title[Hello $username!]\n$description[You said: $message]'}
              maxLength={20000}
              minHeight={320}
            />
            <CheckErrors check={check} onJump={(d) => editor.current?.select(...errorRange(code, d))} />
          </div>
          <div className="card">
            <h2>Simulate</h2>
            <p className="muted small">See what your bot would reply to a message.</p>
            <CodeTools code={code} />
          </div>
        </div>
      </div>
    </div>
  );
}
