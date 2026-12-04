import { Capacitor, registerPlugin } from '@capacitor/core';

interface NativeLocalBackupPlugin {
  saveFile(options: { fileName: string; contents: string }): Promise<{ saved?: boolean; cancelled?: boolean }>;
  openFile(): Promise<{ contents?: string; cancelled?: boolean }>;
}

const NativeLocalBackup = registerPlugin<NativeLocalBackupPlugin>('LocalBackup');

export type BackupPickerResult = 'saved' | 'cancelled';

export async function saveBackupFile(fileName: string, contents: string): Promise<BackupPickerResult> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    const result = await NativeLocalBackup.saveFile({ fileName, contents });
    if (result.cancelled) return 'cancelled';
    if (result.saved) return 'saved';
    throw new Error('File backup tidak tersimpan. Pilih lokasi yang tersedia lalu coba lagi.');
  }

  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'saved';
}

export async function openBackupFile(): Promise<string | null> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    const result = await NativeLocalBackup.openFile();
    if (result.cancelled) return null;
    if (typeof result.contents !== 'string') throw new Error('File backup tidak dapat dibuka.');
    return result.contents;
  }

  const file = await new Promise<File | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.onchange = () => resolve(input.files?.[0] || null);
    input.oncancel = () => resolve(null);
    input.click();
  });
  if (!file) return null;
  if (file.size > 32 * 1024 * 1024) throw new Error('File backup melebihi batas ukuran 32 MB.');
  return file.text();
}
