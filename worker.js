import {
  routeApi,
  routeShare,
  routeHealth
} from "./lib/backend.js";

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;

    if (path === "/api" || path.startsWith("/api/")) {
      return routeApi(request, env);
    }

    if (path === "/share") {
      return routeShare(request, env);
    }

    if (path === "/health") {
      return routeHealth(request, env);
    }

    return env.ASSETS.fetch(request);
  }
};
