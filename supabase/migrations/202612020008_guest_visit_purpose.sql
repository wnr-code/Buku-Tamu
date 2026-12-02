-- Structured purpose for adaptive public and staff forms. Existing entries remain valid.
alter table public.guests
  add column if not exists visit_purpose text;

alter table public.guests
  add constraint guests_visit_purpose_length
  check (visit_purpose is null or char_length(visit_purpose) <= 120);
