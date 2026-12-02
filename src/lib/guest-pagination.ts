export const GUEST_PAGE_SIZE = 1000;

export type GuestPageLoader<T> = (afterId: string | null, pageSize: number) => Promise<T[]>;

/**
 * Read an entire guest collection with a stable UUID keyset.
 *
 * Offset pagination can skip rows when inserts/deletes shift earlier pages. The
 * caller must order by id ascending and apply `id > afterId`. A short page is
 * the only successful completion signal; errors never return a partial snapshot.
 */
export async function fetchAllGuestRows<T extends { id: string }>(
  loadPage: GuestPageLoader<T>,
  pageSize = GUEST_PAGE_SIZE,
): Promise<T[]> {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > GUEST_PAGE_SIZE) {
    throw new Error('Ukuran halaman tamu tidak valid.');
  }

  const rows: T[] = [];
  const seen = new Set<string>();
  let afterId: string | null = null;

  while (true) {
    const page = await loadPage(afterId, pageSize);
    if (!Array.isArray(page) || page.length > pageSize) {
      throw new Error('Respons halaman tamu tidak valid.');
    }

    let previousId = afterId;
    for (const row of page) {
      if (!row || typeof row.id !== 'string' || !row.id) {
        throw new Error('Baris tamu tidak memiliki ID yang valid.');
      }
      if (seen.has(row.id) || (previousId !== null && row.id <= previousId)) {
        throw new Error('Urutan pagination tamu tidak stabil. Muat ulang sebelum rekonsiliasi.');
      }
      seen.add(row.id);
      rows.push(row);
      previousId = row.id;
    }

    if (page.length < pageSize) return rows;
    afterId = page[page.length - 1].id;
  }
}
