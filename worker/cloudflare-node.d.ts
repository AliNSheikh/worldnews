// Types for the Cloudflare Workers runtime module used by worker/index.ts.
declare module 'cloudflare:node' {
  /** Sends a Fetch API request to the node:http server listening on `port` in this Worker. */
  export function handleAsNodeRequest(port: number, request: Request): Promise<Response>;
}
