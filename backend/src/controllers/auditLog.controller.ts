import { Response } from "express";

import pool from "../config/db";
import { AuthRequest } from "../middleware/auth.middleware";
import { isValidIsoDate, parsePositiveInteger } from "../utils/validation";

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

export const getAuditLogs = async (
  req: AuthRequest,
  res: Response
): Promise<void> => {
  try {
    const rawPage = req.query?.page;
    const rawLimit = req.query?.limit;
    const rawModule = req.query?.module;
    const rawAction = req.query?.action;
    const rawUserId = req.query?.user_id;
    const rawStartDate = req.query?.start_date;
    const rawEndDate = req.query?.end_date;

    let page = DEFAULT_PAGE;
    if (rawPage !== undefined) {
      const parsedPage = parsePositiveInteger(rawPage);
      if (!parsedPage) {
        res.status(400).json({
          success: false,
          message: "page must be a positive integer",
        });
        return;
      }
      page = parsedPage;
    }

    let limit = DEFAULT_LIMIT;
    if (rawLimit !== undefined) {
      const parsedLimit = parsePositiveInteger(rawLimit);
      if (!parsedLimit || parsedLimit > MAX_LIMIT) {
        res.status(400).json({
          success: false,
          message: `limit must be a positive integer between 1 and ${MAX_LIMIT}`,
        });
        return;
      }
      limit = parsedLimit;
    }

    const conditions: string[] = [];
    const filterValues: unknown[] = [];

    if (rawModule !== undefined) {
      if (typeof rawModule !== "string" || rawModule.trim().length === 0) {
        res.status(400).json({
          success: false,
          message: "module filter must be a non-empty string",
        });
        return;
      }
      filterValues.push(rawModule.trim());
      conditions.push(`al.module = $${filterValues.length}`);
    }

    if (rawAction !== undefined) {
      if (typeof rawAction !== "string" || rawAction.trim().length === 0) {
        res.status(400).json({
          success: false,
          message: "action filter must be a non-empty string",
        });
        return;
      }
      filterValues.push(rawAction.trim());
      conditions.push(`al.action = $${filterValues.length}`);
    }

    if (rawUserId !== undefined) {
      const parsedUserId = parsePositiveInteger(rawUserId);
      if (!parsedUserId) {
        res.status(400).json({
          success: false,
          message: "user_id filter must be a positive integer",
        });
        return;
      }
      filterValues.push(parsedUserId);
      conditions.push(`al.user_id = $${filterValues.length}`);
    }

    let normalizedStartDate: string | undefined;
    if (rawStartDate !== undefined) {
      if (!isValidIsoDate(rawStartDate)) {
        res.status(400).json({
          success: false,
          message: "start_date must be a valid YYYY-MM-DD date",
        });
        return;
      }
      normalizedStartDate = rawStartDate.trim();
    }

    let normalizedEndDate: string | undefined;
    if (rawEndDate !== undefined) {
      if (!isValidIsoDate(rawEndDate)) {
        res.status(400).json({
          success: false,
          message: "end_date must be a valid YYYY-MM-DD date",
        });
        return;
      }
      normalizedEndDate = rawEndDate.trim();
    }

    if (normalizedStartDate && normalizedEndDate && normalizedStartDate > normalizedEndDate) {
      res.status(400).json({
        success: false,
        message: "start_date cannot be later than end_date",
      });
      return;
    }

    if (normalizedStartDate) {
      filterValues.push(normalizedStartDate);
      conditions.push(`al.created_at >= $${filterValues.length}::date`);
    }

    if (normalizedEndDate) {
      filterValues.push(normalizedEndDate);
      conditions.push(`al.created_at < ($${filterValues.length}::date + INTERVAL '1 day')`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const countResult = await pool.query(
      `
      SELECT COUNT(*)::int AS total
      FROM audit_logs al
      ${whereClause}
      `,
      filterValues
    );

    const total = Number(countResult.rows[0]?.total ?? 0);
    const offset = (page - 1) * limit;
    const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

    const dataValues = [...filterValues, limit, offset];
    const limitParamIndex = filterValues.length + 1;
    const offsetParamIndex = filterValues.length + 2;

    const result = await pool.query(
      `
      SELECT
        al.id,
        al.created_at AT TIME ZONE 'UTC' AS created_at,
        u.username AS performed_by,
        al.action,
        al.module,
        al.record_id,
        al.details
      FROM audit_logs al
      LEFT JOIN users u
        ON u.id = al.user_id
      ${whereClause}
      ORDER BY al.created_at DESC, al.id DESC
      LIMIT $${limitParamIndex} OFFSET $${offsetParamIndex}
      `,
      dataValues
    );

    res.status(200).json({
      success: true,
      count: result.rows.length,
      data: result.rows,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    });
  } catch (error) {
    console.error(
      "Failed to fetch audit logs:",
      error
    );

    res.status(500).json({
      success: false,
      message: "Failed to fetch audit logs",
    });
  }
};