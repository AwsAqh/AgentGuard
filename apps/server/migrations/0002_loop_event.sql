ALTER TABLE events DROP CONSTRAINT IF EXISTS events_type_check;
ALTER TABLE events
  ADD CONSTRAINT events_type_check
  CHECK (type IN ('warn', 'block', 'loop', 'settle', 'error'));
