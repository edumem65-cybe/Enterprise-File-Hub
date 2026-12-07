import type { Ctx } from './context.ts';

export type Handler = (ctx: Ctx) => Promise<void>;

export interface RouteOptions {
  auth: boolean; // requires a logged-in user (cookie session)
  csrf?: boolean; // default: true for every method except GET, HEAD and OPTIONS
  allowPasswordChange?: boolean; // reachable while the account must still change its password
}

interface Route {
  method: string;
  segments: string[];
  options: RouteOptions;
  handler: Handler;
}

export class Router {
  private readonly routes: Route[] = [];

  add(method: string, pattern: string, options: RouteOptions, handler: Handler): void {
    this.routes.push({ method, segments: pattern.split('/').filter(Boolean), options, handler });
  }

  match(method: string, pathname: string): { route: Route; params: Record<string, string> } | 'method_not_allowed' | null {
    const parts = pathname.split('/').filter(Boolean);
    let pathMatched = false;
    for (const route of this.routes) {
      if (route.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      route.segments.forEach((seg, i) => {
        const part = parts[i] as string;
        if (seg.startsWith(':')) params[seg.slice(1)] = decodeURIComponent(part);
        else if (seg !== part) ok = false;
      });
      if (!ok) continue;
      pathMatched = true;
      if (route.method === method) return { route, params };
    }
    return pathMatched ? 'method_not_allowed' : null;
  }
}
