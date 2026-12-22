'use client';

import { useEffect, useRef, useState } from 'react';

/** active 期间以 150ms 刷新已耗时（ms）；停止后归零 */
export function useElapsed(active: boolean): number {
  const [elapsed, setElapsed] = useState(0);
  const startRef = useRef(0);

  useEffect(() => {
    if (!active) {
      startRef.current = 0;
      setElapsed(0);
      return;
    }
    startRef.current = Date.now();
    const id = window.setInterval(() => setElapsed(Date.now() - startRef.current), 150);
    return () => window.clearInterval(id);
  }, [active]);

  return elapsed;
}
