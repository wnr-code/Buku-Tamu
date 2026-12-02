import { describe, expect, it, vi } from 'vitest';
import { fetchAllGuestRows, GUEST_PAGE_SIZE } from './guest-pagination';

const row = (id: string) => ({ id, guestName: `Tamu ${id}` });

describe('guest keyset pagination', () => {
  it('loads every page with the last id as the next cursor', async () => {
    const pages = [ [row('a'), row('b')], [row('c'), row('d')], [row('e')] ];
    const loadPage = vi.fn(async (afterId: string | null, pageSize: number) => {
      expect(pageSize).toBe(2);
      return pages[afterId === null ? 0 : afterId === 'b' ? 1 : 2];
    });

    await expect(fetchAllGuestRows(loadPage, 2)).resolves.toEqual([row('a'), row('b'), row('c'), row('d'), row('e')]);
    expect(loadPage.mock.calls.map(([afterId]) => afterId)).toEqual([null, 'b', 'd']);
  });

  it('requests an empty terminal page when the row count is an exact page multiple', async () => {
    const loadPage = vi.fn(async (afterId: string | null) => afterId === null ? [row('a'), row('b')] : []);

    await expect(fetchAllGuestRows(loadPage, 2)).resolves.toEqual([row('a'), row('b')]);
    expect(loadPage.mock.calls.map(([afterId]) => afterId)).toEqual([null, 'b']);
  });

  it('returns an empty complete snapshot without inventing rows', async () => {
    const loadPage = vi.fn(async () => []);
    await expect(fetchAllGuestRows(loadPage)).resolves.toEqual([]);
    expect(loadPage).toHaveBeenCalledWith(null, GUEST_PAGE_SIZE);
  });

  it('rejects a later page failure instead of returning a partial snapshot', async () => {
    const loadPage = vi.fn(async (afterId: string | null) => {
      if (afterId === 'b') throw new Error('Halaman kedua gagal');
      return [row('a'), row('b')];
    });

    await expect(fetchAllGuestRows(loadPage, 2)).rejects.toThrow('Halaman kedua gagal');
    expect(loadPage).toHaveBeenCalledTimes(2);
  });

  it('rejects duplicate or regressing ids before they can corrupt reconciliation', async () => {
    await expect(fetchAllGuestRows(async () => [row('b'), row('a')], 2)).rejects.toThrow('tidak stabil');

    const loadPage = vi.fn(async (afterId: string | null) => afterId === null ? [row('a'), row('b')] : [row('b')]);
    await expect(fetchAllGuestRows(loadPage, 2)).rejects.toThrow('tidak stabil');
  });

  it('rejects an invalid page contract', async () => {
    await expect(fetchAllGuestRows(async () => [row('a')], 0)).rejects.toThrow('Ukuran halaman');
    await expect(fetchAllGuestRows(async () => [row('a'), row('b')], 1)).rejects.toThrow('Respons halaman');
    await expect(fetchAllGuestRows(async () => [{ id: '' }], 1)).rejects.toThrow('ID yang valid');
  });
});
