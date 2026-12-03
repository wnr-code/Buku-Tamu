import { describe, expect, it, vi } from 'vitest';
import { readBoundedRequestText, sha256 } from './payments';

describe('server payment request utilities', () => {
  it('hashes tokens without exposing their original value', async () => {
    const digest = await sha256('purchase-token-for-test');
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(digest).toBe(await sha256('purchase-token-for-test'));
    expect(digest).not.toContain('purchase-token-for-test');
  });

  it('reads a request body within a byte limit', async () => {
    const request = new Request('https://api.example.test/verify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"token":"ok"}',
    });
    await expect(readBoundedRequestText(request, 64)).resolves.toBe('{"token":"ok"}');
  });

  it('counts UTF-8 bytes instead of JavaScript characters', async () => {
    const request = new Request('https://api.example.test/verify', { method: 'POST', body: '日本' });
    await expect(readBoundedRequestText(request, 5)).rejects.toThrow('PAYLOAD_TOO_LARGE');
  });

  it('rejects a declared oversized body before reading it', async () => {
    const request = new Request('https://api.example.test/verify', {
      method: 'POST', headers: { 'Content-Length': '100' }, body: 'small',
    });
    await expect(readBoundedRequestText(request, 8)).rejects.toThrow('PAYLOAD_TOO_LARGE');
  });

  it('bounds streamed bodies when Content-Length is absent', async () => {
    const cancelled = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('1234'));
        controller.enqueue(new TextEncoder().encode('5678'));
      },
      cancel: cancelled,
    });
    const request = new Request('https://api.example.test/verify', {
      method: 'POST', body: stream, duplex: 'half',
    } as RequestInit & { duplex: 'half' });
    await expect(readBoundedRequestText(request, 6)).rejects.toThrow('PAYLOAD_TOO_LARGE');
    expect(cancelled).toHaveBeenCalledOnce();
  });
});
