import { writeFileSync } from "node:fs";

globalThis.fetch = async (_url, init) => {
  if (process.env.FAKE_SQL_FILE) writeFileSync(process.env.FAKE_SQL_FILE, JSON.parse(init.body).sql);
  const count = Number(process.env.FAKE_BLOCKING_COUNT ?? "0");
  return new Response(JSON.stringify({ success: true, result: [{ results: [{ pending: count }] }] }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
};
