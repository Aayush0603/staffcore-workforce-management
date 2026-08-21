import { Request, Response } from "express";
import pool from "../config/db";

export const getShifts = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const result = await pool.query(
      "SELECT * FROM shifts ORDER BY id"
    );

    res.status(200).json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch shifts",
    });
  }
};

export const createShift = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const {
  shift_name,
  start_time,
  end_time,
  grace_minutes,
  overtime_allowed,
  required_hours
} = req.body;
    const result = await pool.query(
      `
      INSERT INTO shifts
(
  shift_name,
  start_time,
  end_time,
  grace_minutes,
  overtime_allowed,
  required_hours
)
VALUES ($1,$2,$3,$4,$5,$6)
      RETURNING *
      `,
      [
  shift_name,
  start_time,
  end_time,
  grace_minutes,
  overtime_allowed,
  required_hours
]
    );

    res.status(201).json({
      success: true,
      data: result.rows[0],
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to create shift",
    });
  }
};

export const assignShift = async (
  req: Request,
  res: Response
): Promise<void> => {
  const client = await pool.connect();

  try {
    const {
      employee_id,
      shift_id,
      effective_from,
    } = req.body;

    if (
      !employee_id ||
      !shift_id ||
      !effective_from
    ) {
      res.status(400).json({
        success: false,
        message:
          "employee_id, shift_id and effective_from are required",
      });
      return;
    }

    await client.query("BEGIN");

    /*
     * Make sure employee exists.
     */
    const employeeResult =
      await client.query(
        `
        SELECT id
        FROM employees
        WHERE id = $1
        `,
        [employee_id]
      );

    if (
      employeeResult.rows.length === 0
    ) {
      await client.query("ROLLBACK");

      res.status(404).json({
        success: false,
        message: "Employee not found",
      });

      return;
    }

    /*
     * Make sure shift exists.
     */
    const shiftResult =
      await client.query(
        `
        SELECT id
        FROM shifts
        WHERE id = $1
        `,
        [shift_id]
      );

    if (
      shiftResult.rows.length === 0
    ) {
      await client.query("ROLLBACK");

      res.status(404).json({
        success: false,
        message: "Shift not found",
      });

      return;
    }

    /*
     * Check whether another assignment
     * already starts on the same date.
     */
    const duplicate =
      await client.query(
        `
        SELECT id
        FROM employee_shift_assignments
        WHERE employee_id = $1
        AND effective_from = $2
        LIMIT 1
        `,
        [
          employee_id,
          effective_from,
        ]
      );

    if (duplicate.rows.length > 0) {
      await client.query("ROLLBACK");

      res.status(409).json({
        success: false,
        message:
          "An employee shift assignment already exists for this effective date.",
      });

      return;
    }

    /*
     * Close the currently active assignment.
     *
     * IMPORTANT:
     * The old assignment ends one day before
     * the NEW assignment starts.
     */
    await client.query(
      `
      UPDATE employee_shift_assignments
      SET effective_to =
        ($2::date - INTERVAL '1 day')::date
      WHERE employee_id = $1
      AND effective_to IS NULL
      AND effective_from < $2::date
      `,
      [
        employee_id,
        effective_from,
      ]
    );

    /*
     * Insert the new assignment.
     */
    const result =
      await client.query(
        `
        INSERT INTO employee_shift_assignments
        (
          employee_id,
          shift_id,
          effective_from
        )
        VALUES ($1, $2, $3)
        RETURNING *
        `,
        [
          employee_id,
          shift_id,
          effective_from,
        ]
      );

    /*
     * Keep employees.shift_id synchronized
     * with the current assignment.
     */
    await client.query(
      `
      UPDATE employees
      SET shift_id = $1
      WHERE id = $2
      `,
      [
        shift_id,
        employee_id,
      ]
    );

    await client.query("COMMIT");

    res.status(201).json({
      success: true,
      data: result.rows[0],
    });

  } catch (error) {
    await client.query("ROLLBACK");

    console.error(error);

    res.status(500).json({
      success: false,
      message:
        "Failed to assign shift",
    });

  } finally {
    client.release();
  }
};

export const getCurrentShift = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { employeeId } = req.params;

    const result = await pool.query(
      `
      SELECT
  esa.*,
  s.shift_name,
  s.start_time,
  s.end_time,
  s.required_hours
      FROM employee_shift_assignments esa
      JOIN shifts s
        ON esa.shift_id = s.id
      WHERE esa.employee_id = $1
      AND esa.effective_to IS NULL
      `,
      [employeeId]
    );

    res.status(200).json({
      success: true,
      data: result.rows[0]
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch current shift"
    });
  }
};

export const getShiftHistory = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const { employeeId } = req.params;

    const result = await pool.query(
      `
     SELECT
  esa.*,
  s.shift_name,
  s.required_hours
      FROM employee_shift_assignments esa
      JOIN shifts s
        ON esa.shift_id = s.id
      WHERE esa.employee_id = $1
      ORDER BY effective_from DESC
      `,
      [employeeId]
    );

    res.status(200).json({
      success: true,
      data: result.rows
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch shift history"
    });
  }
};