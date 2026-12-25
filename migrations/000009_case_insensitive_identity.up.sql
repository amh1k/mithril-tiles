-- Emails and handles are compared without case. Older databases may already hold
-- accounts that differ only in case. Migrations run at startup, so that must not
-- fail: in that case a plain index is created and the application alone refuses
-- new duplicates. To get the unique index later, resolve the duplicates, drop
-- the plain index and create the unique one by hand.
DO $$
BEGIN
    CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));
EXCEPTION WHEN unique_violation THEN
    CREATE INDEX users_email_lower_idx ON users (lower(email));
    RAISE NOTICE 'users has emails that differ only in case; created a non-unique index';
END;
$$;

DO $$
BEGIN
    CREATE UNIQUE INDEX users_handle_lower_key ON users (lower(handle));
EXCEPTION WHEN unique_violation THEN
    CREATE INDEX users_handle_lower_idx ON users (lower(handle));
    RAISE NOTICE 'users has handles that differ only in case; created a non-unique index';
END;
$$;
