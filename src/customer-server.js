import "dotenv/config";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const directory = path.dirname(fileURLToPath(import.meta.url));
const pagePath = path.join(directory, "..", "customer", "index.html");
const port = Number(process.env.CUSTOMER_PORT || 3001);

const server = http.createServer(async (_request, response) => {
  try {
    const page = await readFile(pagePath);
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(page);
  } catch (error) {
    response.writeHead(500, { "Content-Type": "text/plain" });
    response.end(error.message);
  }
});

server.listen(port, () => {
  console.log(`Customer test page listening on http://localhost:${port}`);
});
