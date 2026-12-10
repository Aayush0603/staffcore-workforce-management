import { describe, expect, it } from 'vitest';
import {
  normalizeConstraintDef,
  DOCUMENTED_ADDITIVE_CHECK_CONSTRAINTS,
  EXPECTED_BASELINE_CHECK_CONSTRAINTS,
} from '../../scripts/migrationSchemaManifest';
import { normalizePgColumnArray, normalizePgExpression } from '../../scripts/migrate';

describe('Constraint Normalization Engine (normalizeConstraintDef)', () => {
  describe('Original PostgreSQL Discrepancies Resolution', () => {
    it('resolves Discrepancy 1: chk_attendance_override_metadata TRIM(BOTH FROM ...) vs btrim(...)', () => {
      const manifestExpected =
        'CHECK (((is_manual_override = false) OR ((is_manual_override = true) AND (override_user_id IS NOT NULL) AND (override_at IS NOT NULL) AND (override_reason IS NOT NULL) AND (length(btrim(override_reason)) > 0))))';
      const pgActualDecompiled =
        'CHECK (((is_manual_override = false) OR ((is_manual_override = true) AND (override_user_id IS NOT NULL) AND (override_at IS NOT NULL) AND (override_reason IS NOT NULL) AND (length(TRIM(BOTH FROM override_reason)) > 0))))';

      expect(normalizeConstraintDef(pgActualDecompiled)).toBe(
        normalizeConstraintDef(manifestExpected)
      );
    });

    it('resolves Discrepancy 2: chk_attendance_machine_hours 4 outer parens vs 3 outer parens', () => {
      const manifestExpected =
        'CHECK (((machine_total_hours IS NULL) OR (machine_total_hours >= (0)::numeric)) AND ((machine_overtime_hours IS NULL) OR (machine_overtime_hours >= (0)::numeric)))';
      const pgActualDecompiled =
        'CHECK ((((machine_total_hours IS NULL) OR (machine_total_hours >= (0)::numeric)) AND ((machine_overtime_hours IS NULL) OR (machine_overtime_hours >= (0)::numeric))))';

      expect(normalizeConstraintDef(pgActualDecompiled)).toBe(
        normalizeConstraintDef(manifestExpected)
      );
    });
  });

  describe('Adversarial Test 1: SQL String Literals and Escaped Quotes', () => {
    it('handles escaped quotes and parentheses inside string literals without corrupting parenthesis depth', () => {
      const withEscapedQuoteAndParens =
        "CHECK (((doctor_name <> 'O''Reilly (Specialist)') AND (department <> 'ICU (Main)')))";
      const extraParens =
        "CHECK ((((doctor_name <> 'O''Reilly (Specialist)') AND (department <> 'ICU (Main)'))))";

      expect(normalizeConstraintDef(extraParens)).toBe(
        normalizeConstraintDef(withEscapedQuoteAndParens)
      );
    });

    it('does not unwrap independent clauses when string literals contain parentheses', () => {
      const separateClauses =
        "CHECK ((department = 'Cardio (West)') AND (status = 'Active (Shift A)'))";
      const normalized = normalizeConstraintDef(separateClauses);

      // Must preserve the conjunction structure and not collapse into an invalid single clause
      expect(normalized).toBe(
        "check ((department = 'cardio (west)') and (status = 'active (shift a)'))"
      );
    });

    it('correctly handles empty string literals and quadruple quotes', () => {
      const emptyStr = "CHECK (((override_reason <> '')))";
      const quadQuotes = "CHECK (((quote_char = '''')))";

      expect(normalizeConstraintDef(emptyStr)).toBe("check (override_reason <> '')");
      expect(normalizeConstraintDef(quadQuotes)).toBe("check (quote_char = '''')");
    });
  });

  describe('Adversarial Test 2: Numeric Literals & Safe Cast Replacement', () => {
    it('preserves parenthesized numbers in string literals and does NOT strip them globally', () => {
      const stringParenthesizedZero = "CHECK (code = '(0)')";
      const stringBareZero = "CHECK (code = '0')";
      const stringRoomNumber = "CHECK (room = 'Room (101)')";
      const stringRoomNoParens = "CHECK (room = 'Room 101')";

      // '(0)' must NEVER be normalized into '0'
      expect(normalizeConstraintDef(stringParenthesizedZero)).not.toBe(
        normalizeConstraintDef(stringBareZero)
      );
      expect(normalizeConstraintDef(stringParenthesizedZero)).toBe("check (code = '(0)')");

      // 'Room (101)' must NEVER be normalized into 'Room 101'
      expect(normalizeConstraintDef(stringRoomNumber)).not.toBe(
        normalizeConstraintDef(stringRoomNoParens)
      );
      expect(normalizeConstraintDef(stringRoomNumber)).toBe("check (room = 'room (101)')");
    });

    it('preserves SQL row constructors / tuple parentheses', () => {
      const tupleCheck = "CHECK ((col1, col2) IN ((1, 2), (3, 4)))";
      const normalized = normalizeConstraintDef(tupleCheck);

      expect(normalized).toBe("check ((col1, col2) in ((1, 2), (3, 4)))");
    });

    it('normalizes cast representations (0)::numeric, 0::numeric, and bare 0 safely', () => {
      const castWithParens = "CHECK ((machine_total_hours >= (0)::numeric))";
      const castWithoutParens = "CHECK ((machine_total_hours >= 0::numeric))";
      const bareZero = "CHECK ((machine_total_hours >= 0))";

      expect(normalizeConstraintDef(castWithParens)).toBe("check (machine_total_hours >= 0)");
      expect(normalizeConstraintDef(castWithoutParens)).toBe("check (machine_total_hours >= 0)");
      expect(normalizeConstraintDef(bareZero)).toBe("check (machine_total_hours >= 0)");
    });
  });

  describe('Adversarial Test 3: Detecting Meaningful Constraint Changes (Must Fail)', () => {
    const validActualPg =
      'CHECK (((is_manual_override = false) OR ((is_manual_override = true) AND (override_user_id IS NOT NULL) AND (override_at IS NOT NULL) AND (override_reason IS NOT NULL) AND (length(TRIM(BOTH FROM override_reason)) > 0))))';
    const validExpectedManifest =
      'CHECK (((is_manual_override = false) OR ((is_manual_override = true) AND (override_user_id IS NOT NULL) AND (override_at IS NOT NULL) AND (override_reason IS NOT NULL) AND (length(btrim(override_reason)) > 0))))';

    it('fails when comparison operator threshold changes (> 0 vs > 1)', () => {
      const altered = validActualPg.replace('> 0', '> 1');
      expect(normalizeConstraintDef(altered)).not.toBe(
        normalizeConstraintDef(validExpectedManifest)
      );
    });

    it('fails when a required condition is omitted (missing override_reason IS NOT NULL)', () => {
      const missingReason = validActualPg.replace(
        '(override_reason IS NOT NULL) AND ',
        ''
      );
      expect(normalizeConstraintDef(missingReason)).not.toBe(
        normalizeConstraintDef(validExpectedManifest)
      );
    });

    it('fails when boolean connective changes (OR replaced with AND)', () => {
      const alteredLogic = validActualPg.replace(') OR (', ') AND (');
      expect(normalizeConstraintDef(alteredLogic)).not.toBe(
        normalizeConstraintDef(validExpectedManifest)
      );
    });

    it('fails when column name is changed (override_user_id replaced with user_id)', () => {
      const alteredColumn = validActualPg.replace('override_user_id', 'user_id');
      expect(normalizeConstraintDef(alteredColumn)).not.toBe(
        normalizeConstraintDef(validExpectedManifest)
      );
    });

    it('fails when machine hours lower bound changes (>= 0 vs >= 1 or < 0)', () => {
      const validHours =
        'CHECK ((((machine_total_hours IS NULL) OR (machine_total_hours >= (0)::numeric)) AND ((machine_overtime_hours IS NULL) OR (machine_overtime_hours >= (0)::numeric))))';
      const alteredLowerBound = validHours.replace('>= (0)::numeric', '>= (1)::numeric');
      const alteredNegative = validHours.replace('>= (0)::numeric', '< (0)::numeric');

      expect(normalizeConstraintDef(alteredLowerBound)).not.toBe(
        normalizeConstraintDef(validHours)
      );
      expect(normalizeConstraintDef(alteredNegative)).not.toBe(
        normalizeConstraintDef(validHours)
      );
    });
  });

  describe('Documented Baseline & Additive Constraints Verification', () => {
    it('matches DOCUMENTED_ADDITIVE_CHECK_CONSTRAINTS definitions against simulated PostgreSQL decompilations', () => {
      const meta = DOCUMENTED_ADDITIVE_CHECK_CONSTRAINTS.find(
        (c) => c.name === 'chk_attendance_override_metadata'
      )!;
      const hrs = DOCUMENTED_ADDITIVE_CHECK_CONSTRAINTS.find(
        (c) => c.name === 'chk_attendance_machine_hours'
      )!;

      const liveMeta =
        'CHECK (((is_manual_override = false) OR ((is_manual_override = true) AND (override_user_id IS NOT NULL) AND (override_at IS NOT NULL) AND (override_reason IS NOT NULL) AND (length(TRIM(BOTH FROM override_reason)) > 0))))';
      const liveHrs =
        'CHECK ((((machine_total_hours IS NULL) OR (machine_total_hours >= (0)::numeric)) AND ((machine_overtime_hours IS NULL) OR (machine_overtime_hours >= (0)::numeric))))';

      expect(normalizeConstraintDef(liveMeta)).toBe(
        normalizeConstraintDef(meta.expectedDefinition)
      );
      expect(normalizeConstraintDef(liveHrs)).toBe(
        normalizeConstraintDef(hrs.expectedDefinition)
      );
    });

    it('preserves normalization consistency across all baseline constraints', () => {
      for (const chk of EXPECTED_BASELINE_CHECK_CONSTRAINTS) {
        const norm1 = normalizeConstraintDef(chk.expectedDefinition);
        const norm2 = normalizeConstraintDef(chk.expectedDefinition);
        expect(norm1).toBe(norm2);
        expect(norm1.length).toBeGreaterThan(0);
      }
    });

    it('normalizes users_role_check across pg_dump and pg_get_constraintdef formats', () => {
      const format1 =
        "CHECK (((role)::text = ANY (ARRAY[('ADMIN'::character varying)::text, ('EMPLOYEE'::character varying)::text])))";
      const format2 =
        "CHECK (((role)::text = ANY ((ARRAY['ADMIN'::character varying, 'EMPLOYEE'::character varying])::text[])))";

      expect(normalizeConstraintDef(format1)).toBe(normalizeConstraintDef(format2));
    });
  });

  describe('PostgreSQL Column Array Metadata Normalization (normalizePgColumnArray)', () => {
    describe('Valid Parsed JavaScript Arrays', () => {
      it('handles single-column array', () => {
        expect(normalizePgColumnArray(['employee_id'])).toEqual(['employee_id']);
      });

      it('handles multi-column array', () => {
        expect(normalizePgColumnArray(['employee_id', 'work_date'])).toEqual([
          'employee_id',
          'work_date',
        ]);
      });

      it('handles empty array', () => {
        expect(normalizePgColumnArray([])).toEqual([]);
      });
    });

    describe('Valid PostgreSQL Unparsed String Literals (e.g. OID 1003 name[])', () => {
      it('parses single unquoted column string literal', () => {
        expect(normalizePgColumnArray('{employee_id}')).toEqual(['employee_id']);
      });

      it('parses single quoted column string literal', () => {
        expect(normalizePgColumnArray('{"employee_id"}')).toEqual(['employee_id']);
      });

      it('parses multi-column unquoted string literal', () => {
        expect(normalizePgColumnArray('{employee_id,work_date}')).toEqual([
          'employee_id',
          'work_date',
        ]);
      });

      it('parses multi-column quoted string literal with internal whitespace', () => {
        expect(
          normalizePgColumnArray('{"device_serial", "employee_code", "work_date"}')
        ).toEqual(['device_serial', 'employee_code', 'work_date']);
      });

      it('parses empty PostgreSQL array string literal', () => {
        expect(normalizePgColumnArray('{}')).toEqual([]);
      });

      it('parses quoted identifiers with escaped characters', () => {
        expect(normalizePgColumnArray('{"col\\"name"}')).toEqual(['col"name']);
      });
    });

    describe('Fail-Closed Behavior on Malformed or Unexpected Metadata', () => {
      it('rejects null and undefined', () => {
        expect(() => normalizePgColumnArray(null)).toThrow(/Invalid PostgreSQL array metadata type/);
        expect(() => normalizePgColumnArray(undefined)).toThrow(/Invalid PostgreSQL array metadata type/);
      });

      it('rejects non-string primitive types and objects', () => {
        expect(() => normalizePgColumnArray(123)).toThrow(/Invalid PostgreSQL array metadata type/);
        expect(() => normalizePgColumnArray(true)).toThrow(/Invalid PostgreSQL array metadata type/);
        expect(() => normalizePgColumnArray({})).toThrow(/Invalid PostgreSQL array metadata type/);
      });

      it('rejects array containing non-string elements', () => {
        expect(() => normalizePgColumnArray(['employee_id', 42])).toThrow(
          /contains non-string elements/
        );
        expect(() => normalizePgColumnArray([null])).toThrow(
          /contains non-string elements/
        );
      });

      it('rejects raw string missing enclosing curly braces', () => {
        expect(() => normalizePgColumnArray('employee_id')).toThrow(
          /missing enclosing braces/
        );
        expect(() => normalizePgColumnArray('employee_id,work_date')).toThrow(
          /missing enclosing braces/
        );
      });

      it('rejects malformed string with unclosed curly brace', () => {
        expect(() => normalizePgColumnArray('{employee_id')).toThrow(
          /missing enclosing braces/
        );
        expect(() => normalizePgColumnArray('employee_id}')).toThrow(
          /missing enclosing braces/
        );
      });

      it('rejects malformed string with unclosed quotes or dangling escape', () => {
        expect(() => normalizePgColumnArray('{"employee_id}')).toThrow(
          /unclosed quotes or trailing escape/
        );
        expect(() => normalizePgColumnArray('{"employee_id\\"}')).toThrow(
          /unclosed quotes or trailing escape/
        );
      });
    });
  });

  describe('Migration 005 Expression Normalization (normalizePgExpression)', () => {
    it('matches chk_rosters_cancellation PG18 TRIM(BOTH FROM ...) against expected btrim(...)', () => {
      const expected =
        "CHECK (((status <> 'CANCELLED') AND (cancelled_by IS NULL) AND (cancelled_at IS NULL) AND (cancellation_reason IS NULL)) OR ((status = 'CANCELLED') AND (cancelled_by IS NOT NULL) AND (cancelled_at IS NOT NULL) AND (btrim(cancellation_reason) <> '')))";
      const actualPg18 =
        "CHECK ((((status)::text <> 'CANCELLED'::text) AND (cancelled_by IS NULL) AND (cancelled_at IS NULL) AND (cancellation_reason IS NULL)) OR (((status)::text = 'CANCELLED'::text) AND (cancelled_by IS NOT NULL) AND (cancelled_at IS NOT NULL) AND (TRIM(BOTH FROM cancellation_reason) <> ''::text)))";

      expect(normalizePgExpression(actualPg18)).toBe(
        normalizePgExpression(expected)
      );
    });

    it('keeps genuinely different expressions distinct', () => {
      const exprA = "CHECK (btrim(cancellation_reason) <> '')";
      const exprB = 'CHECK (cancellation_reason IS NOT NULL)';
      const exprC = "CHECK (status = 'CANCELLED')";
      const exprD = "CHECK (status = 'DRAFT')";

      expect(normalizePgExpression(exprA)).not.toBe(
        normalizePgExpression(exprB)
      );
      expect(normalizePgExpression(exprC)).not.toBe(
        normalizePgExpression(exprD)
      );
    });
  });
});
