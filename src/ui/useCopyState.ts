import { cleanup, signal } from 'nsh';

/**
 * 可清理的复制反馈状态：触发后在 ms 毫秒内返回 true，重复触发无缝续期
 */
export function createCopyState(durationMs = 1400) {
  const copiedKey = signal<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;

  cleanup(() => {
    if (timer) clearTimeout(timer);
  });

  const markCopied = (key = 'default') => {
    copiedKey.set(key);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      copiedKey.set(null);
      timer = null;
    }, durationMs);
  };

  const isCopied = (key = 'default') => copiedKey() === key;

  return { isCopied, markCopied };
}
