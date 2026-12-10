-- Up Migration
-- ============================================================================
-- MIGRATION: 002_user_token_version.sql
-- Description: Adds or reconciles users.token_version for session tracking and JWT invalidation.
-- Policy:
--   - Fresh database: adds INTEGER NOT NULL DEFAULT 0.
--   - Existing INTEGER column: preserves existing non-null values; verifies no NULLs
--     exist (rejects with exception if NULLs found); ensures NOT NULL and DEFAULT 0.
--   - Existing SMALLINT/BIGINT: rejected with exception to prevent unvalidated type coercion.
--   - Incompatible types: rejected with exception.
-- ============================================================================

DO $$
DECLARE
    v_exists boolean;
    v_data_type text;
    v_is_nullable text;
    v_column_default text;
    v_null_count integer;
BEGIN
    -- Check if users.token_version column exists
    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'users'
          AND column_name = 'token_version'
    ) INTO v_exists;

    IF NOT v_exists THEN
        -- Case 1: Column absent (fresh database) — add with INTEGER NOT NULL DEFAULT 0
        ALTER TABLE public.users
            ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;
        RAISE NOTICE 'Added column public.users.token_version (INTEGER NOT NULL DEFAULT 0).';
    ELSE
        -- Case 2: Column present — inspect exact data type, nullability, and default
        SELECT data_type, is_nullable, column_default
        INTO v_data_type, v_is_nullable, v_column_default
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'users'
          AND column_name = 'token_version';

        -- Fail closed on non-integer types
        IF v_data_type IN ('smallint', 'bigint') THEN
            RAISE EXCEPTION 'Column public.users.token_version has type % (expected integer). Automated type coercion is rejected to prevent unvalidated table locks or truncation. Manual migration required.', v_data_type;
        ELSIF v_data_type <> 'integer' THEN
            RAISE EXCEPTION 'Incompatible type for public.users.token_version: found %, expected integer. Migration aborted.', v_data_type;
        END IF;

        -- Column is INTEGER: check for existing NULL values
        -- Do not silently backfill NULLs; fail safely if unapproved data repair is needed
        SELECT COUNT(*)
        INTO v_null_count
        FROM public.users
        WHERE token_version IS NULL;

        IF v_null_count > 0 THEN
            RAISE EXCEPTION 'Found % user record(s) with NULL token_version. Automated backfill is not permitted without an approved data repair policy. Manual inspection required.', v_null_count;
        END IF;

        -- Ensure NOT NULL constraint is enforced without modifying existing non-null values
        IF v_is_nullable = 'YES' THEN
            ALTER TABLE public.users
                ALTER COLUMN token_version SET NOT NULL;
            RAISE NOTICE 'Enforced NOT NULL constraint on public.users.token_version.';
        END IF;

        -- Ensure DEFAULT 0 is configured
        IF v_column_default IS NULL OR v_column_default NOT LIKE '%0%' THEN
            ALTER TABLE public.users
                ALTER COLUMN token_version SET DEFAULT 0;
            RAISE NOTICE 'Configured DEFAULT 0 on public.users.token_version.';
        END IF;

        RAISE NOTICE 'Reconciled existing public.users.token_version column (INTEGER NOT NULL DEFAULT 0, preserved existing non-null values).';
    END IF;
END $$;


-- Down Migration
-- ============================================================================
-- IRREVERSIBLE MIGRATION SAFEGUARD
-- Migration 002 is permanently irreversible. Rolling back this migration would
-- risk dropping a pre-existing users.token_version column and destroying active
-- session tokens across all users.
-- ============================================================================

DO $$
BEGIN
    RAISE EXCEPTION 'Rollback of 002_user_token_version is disabled: column users.token_version may have pre-existed or hold active session data, making rollback unsafe.';
END $$;
