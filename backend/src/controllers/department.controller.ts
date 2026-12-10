import { Request, Response } from "express";
import { PoolClient } from "pg";
import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { insertAuditLogInTransaction } from "../services/audit.service";

export const getDepartments = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const result = await pool.query(
      "SELECT * FROM departments ORDER BY id"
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
      message: "Failed to fetch departments",
    });
  }
};

export const createDepartment = async (
  req: Request,
  res: Response
): Promise<void> => {
  let client: PoolClient | undefined;
  let transactionStarted = false;

  try {
    const adminUserId = (req as AuthRequest).user?.id;
    if (!adminUserId) {
      res.status(401).json({
        success: false,
        message: "Authentication required",
      });
      return;
    }

    const { name, description } = req.body;

    if (!name) {
      res.status(400).json({
        success: false,
        message: "Department name is required",
      });
      return;
    }

    client = await pool.connect();
    await client.query("BEGIN");
    transactionStarted = true;

    const result = await client.query(
      `
      INSERT INTO departments(name, description)
      VALUES($1, $2)
      RETURNING *
      `,
      [name, description]
    );

    const createdDepartment = result.rows[0];

    await insertAuditLogInTransaction(client, {
      userId: adminUserId,
      action: "CREATE",
      module: "DEPARTMENTS",
      recordId: Number(createdDepartment.id),
      details: {
        department_name: createdDepartment.name,
      },
    });

    await client.query("COMMIT");
    transactionStarted = false;

    res.status(201).json({
      success: true,
      data: createdDepartment,
    });
  } catch (error) {
    if (transactionStarted && client) {
      await client.query("ROLLBACK").catch((rollbackErr: unknown) => {
        console.error("Department creation rollback failed:", rollbackErr);
      });
    }
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Failed to create department",
    });
  } finally {
    if (client) {
      client.release();
    }
  }
};