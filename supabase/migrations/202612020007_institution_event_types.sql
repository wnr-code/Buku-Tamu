-- Universal guestbook categories. Kept separate so PostgreSQL commits enum values before use.
alter type public.event_type add value if not exists 'Kantor desa';
alter type public.event_type add value if not exists 'Sekolah';
alter type public.event_type add value if not exists 'Pesantren';
alter type public.event_type add value if not exists 'Perusahaan';
alter type public.event_type add value if not exists 'Hotel';
