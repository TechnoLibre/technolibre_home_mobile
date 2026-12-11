import { registerPlugin } from "@capacitor/core";

export interface CertificatePinInfo {
  pin: string;
  subject: string;
  issuer: string;
  expires: string;
}

/**
 * Code of a post() rejection whose connection failed (refused, unknown
 * host, unreachable, TLS handshake, connect timeout): no byte of the
 * request reached the server.
 */
export const RAW_HTTP_UNSENT = "UNSENT";

export interface RawHttpPlugin {
  post(options: {
    url: string;
    headers: Record<string, string>;
    body: string;
    /** Optional SHA-256 SPKI pin — rejects connection if cert doesn't match. */
    certPin?: string;
  }): Promise<{
    status: number;
    /** The first value of each header only. */
    headers: Record<string, string>;
    /**
     * Every `Set-Cookie` directive, in the order received. Absent from an
     * APK built before the field existed.
     */
    setCookies?: string[];
    data: string;
  }>;
  /**
   * Sends a GET or a POST and returns every `Set-Cookie` directive in
   * `setCookies`, in the order received (`headers` keeps the first value of
   * each header only). `followRedirects` defaults to `true`; with `false` a
   * 3xx answer is returned as is. A body is sent for POST only.
   */
  request(options: {
    method: "GET" | "POST";
    url: string;
    headers: Record<string, string>;
    body?: string;
    followRedirects?: boolean;
    /** Optional SHA-256 SPKI pin — rejects connection if cert doesn't match. */
    certPin?: string;
  }): Promise<{
    status: number;
    headers: Record<string, string>;
    setCookies: string[];
    data: string;
  }>;
  /** Returns the SHA-256 fingerprint of a server's leaf certificate. */
  getCertificatePin(options: { url: string }): Promise<CertificatePinInfo>;
}

/**
 * RawHttp bypasses Capacitor's CookieHandler, ensuring manually-set Cookie
 * headers reach the server untouched on HTTP connections to IP addresses.
 */
export const RawHttp = registerPlugin<RawHttpPlugin>("RawHttp");
