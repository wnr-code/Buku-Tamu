-- Kept in its own migration so PostgreSQL commits the enum value before it is used.
alter type public.event_type add value if not exists 'Acara formal';
