import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveApiBaseUrl } from "../src/config/apiConfig.ts";

describe("resolveApiBaseUrl", () => {
  it("preserves http://localhost:5000 fallback in development when VITE_API_URL is unset or empty", () => {
    assert.equal(resolveApiBaseUrl(undefined, false), "http://localhost:5000");
    assert.equal(resolveApiBaseUrl("", false), "http://localhost:5000");
    assert.equal(resolveApiBaseUrl("   ", false), "http://localhost:5000");
    assert.equal(resolveApiBaseUrl("http://localhost:5000/", false), "http://localhost:5000");
  });

  it("accepts a valid HTTPS backend origin in production", () => {
    assert.equal(
      resolveApiBaseUrl("https://staffcore-hospital-backend.onrender.com", true),
      "https://staffcore-hospital-backend.onrender.com"
    );
  });

  it("rejects missing, empty, or whitespace-only VITE_API_URL in production", () => {
    for (const val of [undefined, "", "   "]) {
      assert.throws(
        () => resolveApiBaseUrl(val, true),
        /VITE_API_URL is required for production builds/i
      );
    }
  });

  it("rejects HTTP URLs in production", () => {
    assert.throws(
      () => resolveApiBaseUrl("http://staffcore-hospital-backend.onrender.com", true),
      /HTTPS protocol is required/i
    );
  });

  it("rejects localhost and loopback addresses in production", () => {
    for (const url of [
      "https://localhost:5000",
      "https://127.0.0.1:5000",
      "https://[::1]:5000",
    ]) {
      assert.throws(
        () => resolveApiBaseUrl(url, true),
        /localhost and loopback/i
      );
    }
  });

  it("rejects malformed URLs and unexpected paths, query strings, or fragments in production", () => {
    assert.throws(
      () => resolveApiBaseUrl("not-a-url", true),
      /well-formed HTTPS origin/i
    );

    for (const url of [
      "https://staffcore-hospital-backend.onrender.com/api",
      "https://staffcore-hospital-backend.onrender.com?foo=bar",
      "https://staffcore-hospital-backend.onrender.com#hash",
    ]) {
      assert.throws(
        () => resolveApiBaseUrl(url, true),
        /without path, query, fragment, or credentials/i
      );
    }
  });
});
