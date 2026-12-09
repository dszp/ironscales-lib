/**
 * The one error type the library throws for API failures.
 *
 * `message` and `detail` are built so they can never carry the API key or a JWT: the transport
 * keeps only a short `detail`/`error_message` string from a JSON error body, with both
 * credentials replaced by `[redacted]`, and drops everything else (HTML pages, network error text).
 */
export class IronscalesApiError extends Error {
  readonly status: number;
  readonly path: string;
  readonly detail?: string;

  /**
   * @param status HTTP status, or 0 when the request never got a response.
   * @param path The API path without its query string, e.g. `/company/list/`.
   */
  constructor(status: number, path: string, message: string, detail?: string) {
    super(message);
    this.name = 'IronscalesApiError';
    this.status = status;
    this.path = path;
    if (detail !== undefined) this.detail = detail;
  }
}
