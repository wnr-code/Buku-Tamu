export const formatNumber = (value: number) => new Intl.NumberFormat('id-ID').format(value);

export const formatDate = (value: string, options?: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('id-ID', options || {
  day: 'numeric', month: 'long', year: 'numeric',
}).format(new Date(value));

export const formatTime = (value: string) => new Intl.DateTimeFormat('id-ID', {
  hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(value)).replace('.', ':');

export const formatDateTime = (value: string) => `${formatDate(value, { day: 'numeric', month: 'short', year: 'numeric' })} · ${formatTime(value)}`;

export const relativeTime = (value: string) => {
  const diffMinutes = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 60000));
  if (diffMinutes < 1) return 'Baru saja';
  if (diffMinutes < 60) return `${diffMinutes} menit lalu`;
  const hours = Math.floor(diffMinutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  return `${days} hari lalu`;
};

export const greeting = () => {
  const hour = new Date().getHours();
  if (hour < 11) return 'Selamat pagi';
  if (hour < 15) return 'Selamat siang';
  if (hour < 19) return 'Selamat sore';
  return 'Selamat malam';
};

export const getInitials = (name: string) => name.split(' ').filter(Boolean).map((word) => word[0]).slice(0, 2).join('').toUpperCase();

export const eventStatusLabel = (status: string) => ({
  active: 'Aktif', completed: 'Selesai', archived: 'Diarsipkan', disabled: 'Dinonaktifkan',
}[status] || status);
