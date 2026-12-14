import { useEffect, useState } from 'react';

/** Moves keyboard focus to the element with this id after the next render, for example when an editor closes. */
export function useFocusAfterRender(): (id: string) => void {
  const [target, setTarget] = useState<string | null>(null);
  useEffect(() => {
    if (target === null) return;
    window.document.getElementById(target)?.focus();
    setTarget(null);
  }, [target]);
  return setTarget;
}
