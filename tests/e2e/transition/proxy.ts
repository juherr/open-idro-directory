// The single origin of the transition harness: every request goes to the
// server `upstreamFor` names under the current state, which a scenario flips
// between two navigations, as a route change or a deploy would in production.
// It logs what each request sent and got, so a scenario can tell a revalidated
// page from a reused one.
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import {
  upstreamFor,
  type TransitionPorts,
  type TransitionState,
  type Upstream,
} from "./routing.js";

export interface ProxyRecord {
  path: string;
  upstream: Upstream;
  state: TransitionState;
  ifNoneMatch: string | undefined;
  status: number;
  etag: string | undefined;
  cacheControl: string | undefined;
  contentType: string | undefined;
}

function header(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value.join(", ") : value;
}

export class TransitionProxy {
  state: TransitionState = { phase: "legacy", build: "a" };
  readonly log: ProxyRecord[] = [];
  #server: Server | undefined;

  constructor(private readonly ports: TransitionPorts) {}

  /** The records since `mark`, an earlier `log.length`, for `path` if given. */
  since(mark: number, path?: string): ProxyRecord[] {
    return this.log.slice(mark).filter((record) => path === undefined || record.path === path);
  }

  async start(): Promise<void> {
    this.#server = createServer((incoming, outgoing) => {
      const path = incoming.url ?? "/";
      const state = { ...this.state };
      const upstream = upstreamFor(path, state);
      const forwarded = request(
        {
          host: "127.0.0.1",
          port: this.ports[upstream],
          method: incoming.method,
          path,
          headers: incoming.headers,
        },
        (answer) => {
          this.log.push({
            path,
            upstream,
            state,
            ifNoneMatch: header(incoming.headers, "if-none-match"),
            status: answer.statusCode ?? 0,
            etag: header(answer.headers, "etag"),
            cacheControl: header(answer.headers, "cache-control"),
            contentType: header(answer.headers, "content-type"),
          });
          outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(outgoing);
        },
      );
      forwarded.on("error", (error) => {
        outgoing.writeHead(502, { "Content-Type": "text/plain" });
        outgoing.end(`transition proxy: ${upstream} failed: ${error.message}`);
      });
      incoming.pipe(forwarded);
    });
    await new Promise<void>((resolve, reject) => {
      this.#server?.once("error", reject);
      this.#server?.listen(this.ports.proxy, "127.0.0.1", resolve);
    });
  }

  async stop(): Promise<void> {
    const server = this.#server;
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
