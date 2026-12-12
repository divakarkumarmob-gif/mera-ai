import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  getBackendBaseUrl,
  getApiUrl,
  getWsUrl,
  resolveMediaUrl,
} from '../src/utils/api';

describe('Decoupled Frontend/Backend URL Resolution', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const store = new Map<string, string>();
    (globalThis as any).window = {
      location: {
        origin: 'https://mera-ai-ui.vercel.app',
        host: 'mera-ai-ui.vercel.app',
        protocol: 'https:',
      },
    };
    (globalThis as any).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    (globalThis as any).__VITE_BACKEND_URL__ = 'https://mera-ai-3496.onrender.com/';
  });

  afterEach(() => {
    (globalThis as any).window = originalWindow;
    delete (globalThis as any).__VITE_BACKEND_URL__;
  });

  it('resolves backend base URL from injected env on Vercel origin', () => {
    expect(getBackendBaseUrl()).toBe('https://mera-ai-3496.onrender.com');
  });

  it('resolves API and WebSocket URLs to the Render backend', () => {
    expect(getApiUrl('/api/history')).toBe('https://mera-ai-3496.onrender.com/api/history');
    expect(getWsUrl()).toBe('wss://mera-ai-3496.onrender.com/live');
  });

  it('resolves relative /api/ media URLs and appends token only for internal API paths', () => {
    expect(resolveMediaUrl('/api/youtube/stream-audio?v=abc123', 'tok_xyz')).toBe(
      'https://mera-ai-3496.onrender.com/api/youtube/stream-audio?v=abc123&token=tok_xyz'
    );
    expect(resolveMediaUrl('/api/audio/sample', 'tok_xyz')).toBe(
      'https://mera-ai-3496.onrender.com/api/audio/sample?token=tok_xyz'
    );
    // External CDN URLs must never receive internal app tokens
    expect(resolveMediaUrl('https://aac.saavncdn.com/song.mp4', 'tok_xyz')).toBe(
      'https://aac.saavncdn.com/song.mp4'
    );
  });
});
