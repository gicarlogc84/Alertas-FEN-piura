import { routeShare } from "../lib/backend.js";
export async function onRequest(context) {
  return routeShare(context.request, context.env);
}
