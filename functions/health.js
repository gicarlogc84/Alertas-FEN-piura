import { routeHealth } from "../lib/backend.js";
export async function onRequest(context) {
  return routeHealth(context.request, context.env);
}
