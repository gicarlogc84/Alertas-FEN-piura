import { routeApi } from "../../lib/backend.js";
export async function onRequest(context) {
  return routeApi(context.request, context.env);
}
