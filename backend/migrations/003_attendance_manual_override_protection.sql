-- Up Migration
-- ============================================================================
-- MIGRATION: 003_attendance_manual_override_protection.sql
-- Description: Adds database schema foundation to protect HR manual attendance
--              corrections from being overwritten by biometric machine synchronization.
-- Policy:
--   1. Manual corrections take precedence over machine calculations.
--   2. Active manual overrides require identified administrator (override_user_id),
--      correction timestamp (override_at), and non-empty justification (override_reason).
--   3. Foreign key references public.users(id) with ON DELETE RESTRICT to
--      prevent deletion of user records that hold audit accountability.
--      (Deactivation via users.is_active = FALSE preserves historical integrity).
--   4. Latest machine-derived punch calculations are preserved in shadow columns.
--   5. Discrepancies between manual edits and machine data are flagged for HR review.
--   6. Partial or incompatible schema states fail closed rather than silently proceeding.
--   7. Rollback fails closed if any meaningful override metadata, shadow calculations,
--      conflict records, or modification timestamps (updated_at) exist.
-- ============================================================================

DO $$
DECLARE
    v_data_type text;
    v_udt_name text;
    v_char_len integer;
    v_num_prec integer;
    v_num_scale integer;
    v_is_nullable text;
    v_col_def text;
    v_norm_def text;
    v_count integer;

    -- FK check record
    v_fk_record record;

    -- Index check record
    v_idx_record record;

    -- Check constraint record
    v_chk_record record;
BEGIN
    -- -------------------------------------------------------------------------
    -- 1. Manual override metadata columns
    -- -------------------------------------------------------------------------

    -- 1.1 is_manual_override: BOOLEAN NOT NULL DEFAULT FALSE
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'is_manual_override'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN is_manual_override BOOLEAN NOT NULL DEFAULT FALSE;
    ELSE
        SELECT data_type, udt_name, is_nullable, column_default
        INTO v_data_type, v_udt_name, v_is_nullable, v_col_def
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'is_manual_override';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.is_manual_override.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'boolean' OR v_udt_name IS DISTINCT FROM 'bool' THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.is_manual_override: found % (udt: %), expected boolean (bool).', v_data_type, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'NO' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.is_manual_override: found %, expected NO (NOT NULL). Automated modification rejected.', v_is_nullable;
        END IF;

        -- Exact normalized default check: false, 'false', or false::boolean
        IF trim(replace(lower(COALESCE(v_col_def, '')), '::boolean', '')) NOT IN ('false', '''false''') THEN
            RAISE EXCEPTION 'Incompatible default expression for public.attendance.is_manual_override: found %, expected false.', v_col_def;
        END IF;
    END IF;

    -- 1.2 override_user_id: INTEGER NULL
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'override_user_id'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN override_user_id INTEGER NULL;
    ELSE
        SELECT data_type, udt_name, is_nullable
        INTO v_data_type, v_udt_name, v_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'override_user_id';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.override_user_id.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'integer' OR v_udt_name IS DISTINCT FROM 'int4' THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.override_user_id: found % (udt: %), expected integer (int4).', v_data_type, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'YES' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.override_user_id: found %, expected YES (NULL).', v_is_nullable;
        END IF;
    END IF;

    -- 1.3 Validate & enforce foreign key: attendance_override_user_id_fkey
    -- Local: public.attendance(override_user_id) -> Foreign: public.users(id), ON DELETE RESTRICT
    SELECT COUNT(*) INTO v_count
    FROM pg_constraint con
    WHERE con.conrelid = 'public.attendance'::regclass
      AND con.conname = 'attendance_override_user_id_fkey';

    IF v_count > 1 THEN
        RAISE EXCEPTION 'Duplicate constraints named attendance_override_user_id_fkey found on public.attendance. Manual inspection required.';
    ELSIF v_count = 1 THEN
        SELECT
            con.contype,
            con.confdeltype,
            cardinality(con.conkey) AS local_count,
            cardinality(con.confkey) AS ref_count,
            t_ref.relname AS foreign_table,
            nsp_ref.nspname AS foreign_schema,
            a_local.attname AS local_column,
            a_ref.attname AS foreign_column
        INTO v_fk_record
        FROM pg_constraint con
        LEFT JOIN pg_class t_ref ON t_ref.oid = con.confrelid
        LEFT JOIN pg_namespace nsp_ref ON nsp_ref.oid = t_ref.relnamespace
        LEFT JOIN pg_attribute a_local ON a_local.attrelid = con.conrelid AND a_local.attnum = con.conkey[1]
        LEFT JOIN pg_attribute a_ref ON a_ref.attrelid = con.confrelid AND a_ref.attnum = con.confkey[1]
        WHERE con.conrelid = 'public.attendance'::regclass
          AND con.conname = 'attendance_override_user_id_fkey';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Constraint attendance_override_user_id_fkey on public.attendance could not be loaded from pg_constraint catalogs. Manual inspection required.';
        END IF;

        IF v_fk_record.contype IS DISTINCT FROM 'f'
           OR v_fk_record.local_count IS DISTINCT FROM 1
           OR v_fk_record.ref_count IS DISTINCT FROM 1
           OR v_fk_record.foreign_schema IS DISTINCT FROM 'public'
           OR v_fk_record.foreign_table IS DISTINCT FROM 'users'
           OR v_fk_record.local_column IS DISTINCT FROM 'override_user_id'
           OR v_fk_record.foreign_column IS DISTINCT FROM 'id'
           OR v_fk_record.confdeltype IS DISTINCT FROM 'r' THEN
            RAISE EXCEPTION 'Pre-existing constraint attendance_override_user_id_fkey has incompatible definition (type: %, target: %.%(%) -> %.%(%), del: %). Expected foreign key to public.users(id) ON DELETE RESTRICT.',
                COALESCE(v_fk_record.contype, 'NULL'),
                'public',
                'attendance',
                COALESCE(v_fk_record.local_column, 'NULL'),
                COALESCE(v_fk_record.foreign_schema, 'NULL'),
                COALESCE(v_fk_record.foreign_table, 'NULL'),
                COALESCE(v_fk_record.foreign_column, 'NULL'),
                COALESCE(v_fk_record.confdeltype, 'NULL');
        END IF;
    ELSE
        ALTER TABLE public.attendance
            ADD CONSTRAINT attendance_override_user_id_fkey
            FOREIGN KEY (override_user_id)
            REFERENCES public.users(id)
            ON DELETE RESTRICT;
    END IF;

    -- 1.4 override_at: TIMESTAMP WITHOUT TIME ZONE NULL
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'override_at'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN override_at TIMESTAMP WITHOUT TIME ZONE NULL;
    ELSE
        SELECT data_type, udt_name, is_nullable
        INTO v_data_type, v_udt_name, v_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'override_at';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.override_at.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'timestamp without time zone' OR v_udt_name IS DISTINCT FROM 'timestamp' THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.override_at: found % (udt: %), expected timestamp without time zone (timestamp).', v_data_type, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'YES' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.override_at: found %, expected YES (NULL).', v_is_nullable;
        END IF;
    END IF;

    -- 1.5 override_reason: TEXT NULL
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'override_reason'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN override_reason TEXT NULL;
    ELSE
        SELECT data_type, udt_name, is_nullable
        INTO v_data_type, v_udt_name, v_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'override_reason';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.override_reason.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'text' OR v_udt_name IS DISTINCT FROM 'text' THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.override_reason: found % (udt: %), expected text.', v_data_type, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'YES' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.override_reason: found %, expected YES (NULL).', v_is_nullable;
        END IF;
    END IF;

    -- -------------------------------------------------------------------------
    -- 2. Latest machine-derived values (shadow columns)
    -- -------------------------------------------------------------------------

    -- 2.1 machine_status: VARCHAR(20) NULL
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_status'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN machine_status VARCHAR(20) NULL;
    ELSE
        SELECT data_type, udt_name, character_maximum_length, is_nullable
        INTO v_data_type, v_udt_name, v_char_len, v_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_status';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.machine_status.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'character varying' OR v_udt_name IS DISTINCT FROM 'varchar' OR v_char_len IS DISTINCT FROM 20 THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.machine_status: found %(%) (udt: %), expected character varying(20).', v_data_type, v_char_len, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'YES' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.machine_status: found %, expected YES (NULL).', v_is_nullable;
        END IF;
    END IF;

    -- 2.2 machine_total_hours: NUMERIC(5,2) NULL
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_total_hours'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN machine_total_hours NUMERIC(5,2) NULL;
    ELSE
        SELECT data_type, udt_name, numeric_precision, numeric_scale, is_nullable
        INTO v_data_type, v_udt_name, v_num_prec, v_num_scale, v_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_total_hours';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.machine_total_hours.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'numeric' OR v_udt_name IS DISTINCT FROM 'numeric' OR v_num_prec IS DISTINCT FROM 5 OR v_num_scale IS DISTINCT FROM 2 THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.machine_total_hours: found %(%,%) (udt: %), expected numeric(5,2).', v_data_type, v_num_prec, v_num_scale, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'YES' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.machine_total_hours: found %, expected YES (NULL).', v_is_nullable;
        END IF;
    END IF;

    -- 2.3 machine_overtime_hours: NUMERIC(5,2) NULL
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_overtime_hours'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN machine_overtime_hours NUMERIC(5,2) NULL;
    ELSE
        SELECT data_type, udt_name, numeric_precision, numeric_scale, is_nullable
        INTO v_data_type, v_udt_name, v_num_prec, v_num_scale, v_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_overtime_hours';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.machine_overtime_hours.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'numeric' OR v_udt_name IS DISTINCT FROM 'numeric' OR v_num_prec IS DISTINCT FROM 5 OR v_num_scale IS DISTINCT FROM 2 THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.machine_overtime_hours: found %(%,%) (udt: %), expected numeric(5,2).', v_data_type, v_num_prec, v_num_scale, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'YES' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.machine_overtime_hours: found %, expected YES (NULL).', v_is_nullable;
        END IF;
    END IF;

    -- 2.4 machine_check_in: TIMESTAMP WITHOUT TIME ZONE NULL
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_check_in'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN machine_check_in TIMESTAMP WITHOUT TIME ZONE NULL;
    ELSE
        SELECT data_type, udt_name, is_nullable
        INTO v_data_type, v_udt_name, v_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_check_in';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.machine_check_in.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'timestamp without time zone' OR v_udt_name IS DISTINCT FROM 'timestamp' THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.machine_check_in: found % (udt: %), expected timestamp without time zone (timestamp).', v_data_type, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'YES' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.machine_check_in: found %, expected YES (NULL).', v_is_nullable;
        END IF;
    END IF;

    -- 2.5 machine_check_out: TIMESTAMP WITHOUT TIME ZONE NULL
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_check_out'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN machine_check_out TIMESTAMP WITHOUT TIME ZONE NULL;
    ELSE
        SELECT data_type, udt_name, is_nullable
        INTO v_data_type, v_udt_name, v_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_check_out';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.machine_check_out.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'timestamp without time zone' OR v_udt_name IS DISTINCT FROM 'timestamp' THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.machine_check_out: found % (udt: %), expected timestamp without time zone (timestamp).', v_data_type, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'YES' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.machine_check_out: found %, expected YES (NULL).', v_is_nullable;
        END IF;
    END IF;

    -- -------------------------------------------------------------------------
    -- 3. Conflict tracking columns and modification tracking
    -- -------------------------------------------------------------------------

    -- 3.1 has_machine_conflict: BOOLEAN NOT NULL DEFAULT FALSE
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'has_machine_conflict'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN has_machine_conflict BOOLEAN NOT NULL DEFAULT FALSE;
    ELSE
        SELECT data_type, udt_name, is_nullable, column_default
        INTO v_data_type, v_udt_name, v_is_nullable, v_col_def
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'has_machine_conflict';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.has_machine_conflict.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'boolean' OR v_udt_name IS DISTINCT FROM 'bool' THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.has_machine_conflict: found % (udt: %), expected boolean (bool).', v_data_type, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'NO' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.has_machine_conflict: found %, expected NO (NOT NULL). Automated modification rejected.', v_is_nullable;
        END IF;

        IF trim(replace(lower(COALESCE(v_col_def, '')), '::boolean', '')) NOT IN ('false', '''false''') THEN
            RAISE EXCEPTION 'Incompatible default expression for public.attendance.has_machine_conflict: found %, expected false.', v_col_def;
        END IF;
    END IF;

    -- 3.2 conflict_details: TEXT NULL
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'conflict_details'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN conflict_details TEXT NULL;
    ELSE
        SELECT data_type, udt_name, is_nullable
        INTO v_data_type, v_udt_name, v_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'conflict_details';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.conflict_details.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'text' OR v_udt_name IS DISTINCT FROM 'text' THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.conflict_details: found % (udt: %), expected text.', v_data_type, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'YES' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.conflict_details: found %, expected YES (NULL).', v_is_nullable;
        END IF;
    END IF;

    -- 3.3 updated_at: TIMESTAMP WITHOUT TIME ZONE NULL
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'updated_at'
    ) THEN
        ALTER TABLE public.attendance
            ADD COLUMN updated_at TIMESTAMP WITHOUT TIME ZONE NULL;
    ELSE
        SELECT data_type, udt_name, is_nullable
        INTO v_data_type, v_udt_name, v_is_nullable
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'updated_at';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load column metadata for public.attendance.updated_at.';
        END IF;

        IF v_data_type IS DISTINCT FROM 'timestamp without time zone' OR v_udt_name IS DISTINCT FROM 'timestamp' THEN
            RAISE EXCEPTION 'Incompatible type for public.attendance.updated_at: found % (udt: %), expected timestamp without time zone (timestamp).', v_data_type, v_udt_name;
        END IF;

        IF v_is_nullable IS DISTINCT FROM 'YES' THEN
            RAISE EXCEPTION 'Incompatible nullability for public.attendance.updated_at: found %, expected YES (NULL).', v_is_nullable;
        END IF;
    END IF;

    -- -------------------------------------------------------------------------
    -- 4. Constraint checks for data integrity
    -- -------------------------------------------------------------------------

    -- 4.1 chk_attendance_override_metadata
    -- When is_manual_override = TRUE:
    --   - override_user_id IS NOT NULL (identified administrator)
    --   - override_at IS NOT NULL (correction timestamp)
    --   - override_reason IS NOT NULL AND length(trim(override_reason)) > 0 (meaningful reason)
    SELECT COUNT(*) INTO v_count
    FROM pg_constraint
    WHERE conrelid = 'public.attendance'::regclass
      AND conname = 'chk_attendance_override_metadata';

    IF v_count > 1 THEN
        RAISE EXCEPTION 'Duplicate check constraints named chk_attendance_override_metadata found on public.attendance. Manual inspection required.';
    ELSIF v_count = 1 THEN
        SELECT contype, pg_get_constraintdef(oid) AS def
        INTO v_chk_record
        FROM pg_constraint
        WHERE conrelid = 'public.attendance'::regclass
          AND conname = 'chk_attendance_override_metadata';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load definition for chk_attendance_override_metadata from pg_constraint.';
        END IF;

        IF v_chk_record.contype IS DISTINCT FROM 'c' THEN
            RAISE EXCEPTION 'Object chk_attendance_override_metadata on public.attendance is not a CHECK constraint (contype: %).', v_chk_record.contype;
        END IF;

        IF v_chk_record.def IS NULL THEN
            RAISE EXCEPTION 'Decompiled definition for chk_attendance_override_metadata on public.attendance is NULL.';
        END IF;

        v_norm_def := replace(replace(lower(regexp_replace(v_chk_record.def, '\s+', ' ', 'g')), 'btrim(', 'trim('), '::text', '');

        IF v_norm_def NOT LIKE '%is_manual_override = false%'
           OR v_norm_def NOT LIKE '%is_manual_override = true%'
           OR v_norm_def NOT LIKE '%override_user_id is not null%'
           OR v_norm_def NOT LIKE '%override_at is not null%'
           OR v_norm_def NOT LIKE '%override_reason is not null%'
           OR v_norm_def NOT LIKE '%length(trim(override_reason)) > 0%' THEN
            RAISE EXCEPTION 'Pre-existing check constraint chk_attendance_override_metadata has incompatible definition: "%". Manual inspection required.', v_chk_record.def;
        END IF;
    ELSE
        ALTER TABLE public.attendance
            ADD CONSTRAINT chk_attendance_override_metadata
            CHECK (
                (is_manual_override = FALSE) OR (
                    is_manual_override = TRUE
                    AND override_user_id IS NOT NULL
                    AND override_at IS NOT NULL
                    AND override_reason IS NOT NULL
                    AND length(trim(override_reason)) > 0
                )
            );
    END IF;

    -- 4.2 chk_attendance_machine_hours
    SELECT COUNT(*) INTO v_count
    FROM pg_constraint
    WHERE conrelid = 'public.attendance'::regclass
      AND conname = 'chk_attendance_machine_hours';

    IF v_count > 1 THEN
        RAISE EXCEPTION 'Duplicate check constraints named chk_attendance_machine_hours found on public.attendance. Manual inspection required.';
    ELSIF v_count = 1 THEN
        SELECT contype, pg_get_constraintdef(oid) AS def
        INTO v_chk_record
        FROM pg_constraint
        WHERE conrelid = 'public.attendance'::regclass
          AND conname = 'chk_attendance_machine_hours';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Could not load definition for chk_attendance_machine_hours from pg_constraint.';
        END IF;

        IF v_chk_record.contype IS DISTINCT FROM 'c' THEN
            RAISE EXCEPTION 'Object chk_attendance_machine_hours on public.attendance is not a CHECK constraint (contype: %).', v_chk_record.contype;
        END IF;

        IF v_chk_record.def IS NULL THEN
            RAISE EXCEPTION 'Decompiled definition for chk_attendance_machine_hours on public.attendance is NULL.';
        END IF;

        v_norm_def := replace(lower(regexp_replace(v_chk_record.def, '\s+', ' ', 'g')), '::numeric', '');

        IF v_norm_def NOT LIKE '%machine_total_hours is null%'
           OR v_norm_def NOT LIKE '%machine_total_hours >= 0%'
           OR v_norm_def NOT LIKE '%machine_overtime_hours is null%'
           OR v_norm_def NOT LIKE '%machine_overtime_hours >= 0%' THEN
            RAISE EXCEPTION 'Pre-existing check constraint chk_attendance_machine_hours has incompatible definition: "%". Manual inspection required.', v_chk_record.def;
        END IF;
    ELSE
        ALTER TABLE public.attendance
            ADD CONSTRAINT chk_attendance_machine_hours
            CHECK (
                (machine_total_hours IS NULL OR machine_total_hours >= 0)
                AND (machine_overtime_hours IS NULL OR machine_overtime_hours >= 0)
            );
    END IF;

    -- -------------------------------------------------------------------------
    -- 5. Partial index for fast HR conflict review
    -- -------------------------------------------------------------------------
    SELECT COUNT(*) INTO v_count
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = 'idx_attendance_machine_conflict' AND n.nspname = 'public';

    IF v_count > 1 THEN
        RAISE EXCEPTION 'Duplicate indexes named idx_attendance_machine_conflict found in schema public. Manual inspection required.';
    ELSIF v_count = 1 THEN
        SELECT
            t.relname AS table_name,
            am.amname AS access_method,
            i.indisvalid AS is_valid,
            i.indisready AS is_ready,
            i.indisunique AS is_unique,
            i.indnatts AS total_attributes,
            i.indnkeyatts AS key_attributes,
            pg_get_expr(i.indpred, i.indrelid) AS predicate,
            ARRAY(
                SELECT pg_get_indexdef(i.indexrelid, k + 1, true)
                FROM generate_subscripts(i.indkey, 1) as k
                ORDER BY k
            ) AS indexed_columns
        INTO v_idx_record
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_index i ON i.indexrelid = c.oid
        LEFT JOIN pg_class t ON t.oid = i.indrelid
        LEFT JOIN pg_am am ON am.oid = c.relam
        WHERE c.relname = 'idx_attendance_machine_conflict' AND n.nspname = 'public';

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Object idx_attendance_machine_conflict in schema public could not be loaded from pg_class catalogs. Manual inspection required.';
        END IF;

        IF v_idx_record.table_name IS DISTINCT FROM 'attendance'
           OR v_idx_record.access_method IS DISTINCT FROM 'btree'
           OR v_idx_record.is_valid IS DISTINCT FROM TRUE
           OR v_idx_record.is_ready IS DISTINCT FROM TRUE
           OR v_idx_record.is_unique IS DISTINCT FROM FALSE
           OR v_idx_record.total_attributes IS DISTINCT FROM 1
           OR v_idx_record.key_attributes IS DISTINCT FROM 1
           OR v_idx_record.indexed_columns IS DISTINCT FROM ARRAY['has_machine_conflict']::text[]
           OR replace(replace(lower(COALESCE(v_idx_record.predicate, '')), ' ', ''), '(', '') NOT LIKE '%has_machine_conflict=true%' THEN
            RAISE EXCEPTION 'Pre-existing index idx_attendance_machine_conflict has incompatible definition (table: %, am: %, valid: %, ready: %, unique: %, attrs: %, keys: %, cols: %, pred: %). Expected non-unique btree on public.attendance(has_machine_conflict) WHERE (has_machine_conflict = true).',
                COALESCE(v_idx_record.table_name, 'NULL'),
                COALESCE(v_idx_record.access_method, 'NULL'),
                COALESCE(v_idx_record.is_valid::text, 'NULL'),
                COALESCE(v_idx_record.is_ready::text, 'NULL'),
                COALESCE(v_idx_record.is_unique::text, 'NULL'),
                COALESCE(v_idx_record.total_attributes::text, 'NULL'),
                COALESCE(v_idx_record.key_attributes::text, 'NULL'),
                v_idx_record.indexed_columns,
                COALESCE(v_idx_record.predicate, 'NULL');
        END IF;
    ELSE
        CREATE INDEX idx_attendance_machine_conflict
            ON public.attendance (has_machine_conflict)
            WHERE (has_machine_conflict = TRUE);
    END IF;

    RAISE NOTICE 'Migration 003_attendance_manual_override_protection applied successfully.';
END $$;


-- Down Migration
-- ============================================================================
-- SAFE ROLLBACK GUARD
-- Fails closed if manual override metadata, machine shadow calculations,
-- conflict details, or modification timestamps (updated_at) exist in public.attendance.
-- Dropping these columns when any meaningful data exists would destroy active
-- HR corrections, retained machine punch data, audit history, or update tracking.
-- ============================================================================

DO $$
DECLARE
    v_clauses text[] := ARRAY[]::text[];
    v_sql text;
    v_meaningful_count integer := 0;
BEGIN
    -- Check which columns actually exist to build dynamic safety query
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'is_manual_override'
    ) THEN
        v_clauses := array_append(v_clauses, 'is_manual_override = TRUE');
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'override_user_id'
    ) THEN
        v_clauses := array_append(v_clauses, 'override_user_id IS NOT NULL');
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'override_at'
    ) THEN
        v_clauses := array_append(v_clauses, 'override_at IS NOT NULL');
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'override_reason'
    ) THEN
        v_clauses := array_append(v_clauses, 'override_reason IS NOT NULL');
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_status'
    ) THEN
        v_clauses := array_append(v_clauses, 'machine_status IS NOT NULL');
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_total_hours'
    ) THEN
        v_clauses := array_append(v_clauses, 'machine_total_hours IS NOT NULL');
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_overtime_hours'
    ) THEN
        v_clauses := array_append(v_clauses, 'machine_overtime_hours IS NOT NULL');
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_check_in'
    ) THEN
        v_clauses := array_append(v_clauses, 'machine_check_in IS NOT NULL');
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'machine_check_out'
    ) THEN
        v_clauses := array_append(v_clauses, 'machine_check_out IS NOT NULL');
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'has_machine_conflict'
    ) THEN
        v_clauses := array_append(v_clauses, 'has_machine_conflict = TRUE');
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'conflict_details'
    ) THEN
        v_clauses := array_append(v_clauses, 'conflict_details IS NOT NULL');
    END IF;

    -- Protect updated_at: refuse rollback if any attendance record has an updated_at timestamp
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'attendance' AND column_name = 'updated_at'
    ) THEN
        v_clauses := array_append(v_clauses, 'updated_at IS NOT NULL');
    END IF;

    -- If any columns exist, run dynamic safety check
    IF array_length(v_clauses, 1) > 0 THEN
        v_sql := 'SELECT COUNT(*) FROM public.attendance WHERE ' || array_to_string(v_clauses, ' OR ');
        EXECUTE v_sql INTO v_meaningful_count;

        IF v_meaningful_count IS NULL OR v_meaningful_count > 0 THEN
            RAISE EXCEPTION
                'SAFETY REFUSAL: Cannot roll back migration 003. Found % record(s) in public.attendance with active manual overrides, retained machine shadow calculations, conflict details, or modification timestamps (updated_at). Dropping these columns would destroy active HR corrections, machine punch data, audit history, and update tracking. Data must be archived before rollback.',
                COALESCE(v_meaningful_count, 0);
        END IF;
    END IF;

    -- Safe to drop only when zero records contain meaningful override, machine shadow, conflict, or updated_at data
    DROP INDEX IF EXISTS public.idx_attendance_machine_conflict;

    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.attendance'::regclass AND conname = 'chk_attendance_override_metadata'
    ) THEN
        ALTER TABLE public.attendance DROP CONSTRAINT chk_attendance_override_metadata;
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.attendance'::regclass AND conname = 'chk_attendance_machine_hours'
    ) THEN
        ALTER TABLE public.attendance DROP CONSTRAINT chk_attendance_machine_hours;
    END IF;

    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.attendance'::regclass AND conname = 'attendance_override_user_id_fkey'
    ) THEN
        ALTER TABLE public.attendance DROP CONSTRAINT attendance_override_user_id_fkey;
    END IF;

    ALTER TABLE public.attendance
        DROP COLUMN IF EXISTS is_manual_override,
        DROP COLUMN IF EXISTS override_user_id,
        DROP COLUMN IF EXISTS override_at,
        DROP COLUMN IF EXISTS override_reason,
        DROP COLUMN IF EXISTS machine_status,
        DROP COLUMN IF EXISTS machine_total_hours,
        DROP COLUMN IF EXISTS machine_overtime_hours,
        DROP COLUMN IF EXISTS machine_check_in,
        DROP COLUMN IF EXISTS machine_check_out,
        DROP COLUMN IF EXISTS has_machine_conflict,
        DROP COLUMN IF EXISTS conflict_details,
        DROP COLUMN IF EXISTS updated_at;

    RAISE NOTICE 'Migration 003_attendance_manual_override_protection rolled back successfully.';
END $$;
