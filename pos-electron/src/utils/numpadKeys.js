import { useEffect } from 'react';

export function useNumpadKeys(enabled, handlers) {
    const { onDigit, onDot, onBackspace, onClear } = handlers;
    useEffect(() => {
        if (!enabled) return undefined;
        const onKey = (event) => {
            const tag = event.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) return;
            if (event.metaKey || event.ctrlKey || event.altKey) return;
            if (event.key >= '0' && event.key <= '9') {
                event.preventDefault();
                onDigit(event.key);
            } else if ((event.key === '.' || event.key === ',') && onDot) {
                event.preventDefault();
                onDot();
            } else if (event.key === 'Backspace') {
                event.preventDefault();
                onBackspace();
            } else if (event.key === 'Delete' || event.key === 'c' || event.key === 'C') {
                event.preventDefault();
                onClear();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [enabled, onDigit, onDot, onBackspace, onClear]);
}
