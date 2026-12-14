import http from "http";
import https from "https";
import { AgentSyncBatchPayload } from "./agentPayloadBuilder";

export interface SyncResponseData {
  deviceSerial: string;
  sourceTable: string;
  received: number;
  stored: number;
  acknowledged: boolean;
}

export interface SyncApiResponse {
  success: boolean;
  message?: string;
  data?: SyncResponseData;
}

export interface IngestionClientOptions {
  backendUrl: string;
  agentSecret: string;
  timeoutMs?: number;
  requestTimeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  nodeEnv?: string;
}

export interface BatchSendResult {
  batchIndex: number;
  punchesInBatch: number;
  acknowledged: boolean;
  stored: number;
  attempts: number;
  error?: string;
}

const LOCAL_HOSTNAMES = Object.freeze(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Determines whether an HTTP status code represents a retryable transient error.
 * Transient: 408 (Request Timeout), 429 (Rate Limit), 5xx (Server Error).
 * Permanent: 400 (Bad Request), 401 (Unauthorized), 403 (Forbidden), 404, etc.
 */
export function isRetryableHttpStatus(status: number): boolean {
  if (status === 408 || status === 429) return true;
  if (status >= 500 && status <= 599) return true;
  return false;
}

export class AgentIngestionClient {
  private readonly baseUrl: string;
  private readonly agentSecret: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryDelayMs: number;

  constructor(options: IngestionClientOptions) {
    const rawUrl = options.backendUrl.replace(/\/+$/, "");
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error(`Security error: Invalid backend URL '${options.backendUrl}'.`);
    }

    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error(
        `Security error: Unsupported protocol '${parsed.protocol}'. Only 'https:' (or 'http:' for local non-production) is permitted.`
      );
    }

    const normalizedHostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const isLocal =
      LOCAL_HOSTNAMES.includes(parsed.hostname.toLowerCase()) ||
      LOCAL_HOSTNAMES.includes(normalizedHostname);

    const isProduction =
      (options.nodeEnv ?? process.env.NODE_ENV)?.trim().toLowerCase() === "production";

    if (parsed.protocol === "http:") {
      if (isProduction) {
        throw new Error(
          `Security error: Refusing to use unencrypted HTTP in production, even for localhost ('${parsed.hostname}'). HTTPS is strictly required.`
        );
      }
      if (!isLocal) {
        throw new Error(
          `Security error: Refusing to send agent credentials over unencrypted HTTP to remote host '${parsed.hostname}'. HTTPS is required.`
        );
      }
    }

    this.baseUrl = rawUrl;
    this.agentSecret = options.agentSecret;
    this.timeoutMs = options.timeoutMs ?? options.requestTimeoutMs ?? 15000;
    this.maxRetries = options.maxRetries ?? 3;
    this.retryDelayMs = options.retryDelayMs ?? 1000;
  }

  /**
   * Dispatches a single batch to POST /api/attendance-machine/agent-sync.
   *
   * CRITICAL GUARANTEE:
   * A batch is ONLY acknowledged if:
   * 1. HTTP status code is 200 OK.
   * 2. Response JSON has `success === true`.
   * 3. Response JSON has `data.acknowledged === true`.
   *
   * Transient network errors and 5xx/408/429 status codes trigger retries up to maxRetries.
   * Permanent client errors (HTTP 400, 401, 403, etc.) fail closed immediately without retrying.
   */
  public async sendBatch(
    batch: AgentSyncBatchPayload,
    batchIndex = 0,
    options?: { isShuttingDown?: () => boolean }
  ): Promise<BatchSendResult> {
    const endpoint = `${this.baseUrl}/api/attendance-machine/agent-sync`;
    const payloadJson = JSON.stringify(batch);

    let lastError: Error | null = null;
    let attempts = 0;

    while (attempts < 1 + this.maxRetries) {
      attempts++;
      let responseStatus: number | null = null;

      try {
        const response = await this.executePostRequest(endpoint, payloadJson);
        responseStatus = response.status;

        if (response.status !== 200) {
          const errMsg = response.data?.message || "Unknown error";
          const err = new Error(`Server returned HTTP ${response.status}: ${errMsg}`);
          (err as any).statusCode = response.status;
          throw err;
        }

        const body = response.data;
        if (!body || body.success !== true || !body.data || body.data.acknowledged !== true) {
          throw new Error(
            `Server response missing durable acknowledgement: ${JSON.stringify(body)}`
          );
        }

        return {
          batchIndex,
          punchesInBatch: batch.punches.length,
          acknowledged: true,
          stored: body.data.stored,
          attempts,
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        const statusCode = (lastError as any).statusCode ?? responseStatus;

        // If an HTTP status is present and it is a permanent client error (e.g. 400, 401, 403), fail fast
        if (statusCode !== null && statusCode !== undefined && !isRetryableHttpStatus(statusCode)) {
          break;
        }

        if (options?.isShuttingDown?.()) {
          break;
        }

        if (attempts <= this.maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs));
        }
      }
    }

    return {
      batchIndex,
      punchesInBatch: batch.punches.length,
      acknowledged: false,
      stored: 0,
      attempts,
      error: lastError?.message || "Unknown batch delivery failure",
    };
  }

  /**
   * Internal HTTP/HTTPS POST execution without external third-party dependencies.
   */
  private executePostRequest(
    urlStr: string,
    payloadJson: string
  ): Promise<{ status: number; data: SyncApiResponse }> {
    return new Promise((resolve, reject) => {
      const url = new URL(urlStr);
      const isHttps = url.protocol === "https:";
      const transport = isHttps ? https : http;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(payloadJson).toString(),
        "X-Agent-Key": this.agentSecret,
        "User-Agent": "HospitalAttendanceAgent/1.0",
      };

      const reqOptions: http.RequestOptions | https.RequestOptions = {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method: "POST",
        headers,
        timeout: this.timeoutMs,
      };

      if (isHttps) {
        (reqOptions as https.RequestOptions).rejectUnauthorized = true;
      }

      const req = transport.request(reqOptions, (res) => {
          let responseData = "";
          res.on("data", (chunk) => {
            responseData += chunk;
          });

          res.on("end", () => {
            try {
              const parsed = JSON.parse(responseData);
              resolve({ status: res.statusCode || 500, data: parsed });
            } catch (parseError) {
              reject(
                new Error(
                  `Invalid JSON response from server (HTTP ${res.statusCode}): ${responseData.slice(
                    0,
                    200
                  )}`
                )
              );
            }
          });

          res.on("error", (resErr) => {
            reject(resErr);
          });
        }
      );

      req.on("error", (err) => {
        reject(err);
      });

      req.on("timeout", () => {
        req.destroy(new Error(`Request timed out after ${this.timeoutMs}ms`));
      });

      req.write(payloadJson);
      req.end();
    });
  }
}
