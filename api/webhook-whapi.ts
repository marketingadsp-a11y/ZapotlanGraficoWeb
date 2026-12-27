import { handleWhapiWebhookGet, handleWhapiWebhookPost } from "./_lib/whapi";

export default async function handler(req: any, res: any) {
  if (req.method === "GET") {
    return handleWhapiWebhookGet(req, res);
  }

  if (req.method === "POST") {
    return handleWhapiWebhookPost(req, res);
  }

  return res.status(405).json({ error: "Method not allowed" });
}
