// A stand-in for Chrome, for the test of scripts/browser-check.mjs. It answers the DevTools
// protocol's list of pages and one WebSocket, and answers every call with an empty result, except
// the method named in FAKE_CHROME_FAIL, which gets an error answer as Chrome sends one. It writes
// its process id to FAKE_CHROME_PID_FILE, so the test can see it was stopped. Node only: the
// WebSocket is the few lines of RFC 6455 a short text message needs.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";

const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const port = Number(arg("remote-debugging-port"));
const fail = process.env.FAKE_CHROME_FAIL ?? "";
if (process.env.FAKE_CHROME_PID_FILE) writeFileSync(process.env.FAKE_CHROME_PID_FILE, String(process.pid));

const server = createServer((req, res) => {
  if (req.url === "/json") {
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify([{ type: "page", webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/1` }]),
    );
    return;
  }
  res.statusCode = 404;
  res.end();
});

/** One unmasked text frame from the server. */
function frame(text) {
  const body = Buffer.from(text, "utf8");
  const head =
    body.length < 126
      ? Buffer.from([0x81, body.length])
      : Buffer.from([0x81, 126, body.length >> 8, body.length & 0xff]);
  return Buffer.concat([head, body]);
}

server.on("upgrade", (req, socket) => {
  const accept = createHash("sha1")
    .update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest("base64");
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  let buffered = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buffered = Buffer.concat([buffered, chunk]);
    // Client frames are masked. Short and 16-bit lengths are all a DevTools call here needs.
    while (buffered.length >= 6) {
      const opcode = buffered[0] & 0x0f;
      let length = buffered[1] & 0x7f;
      let at = 2;
      if (length === 126) {
        length = buffered.readUInt16BE(2);
        at = 4;
      }
      if (buffered.length < at + 4 + length) return;
      const mask = buffered.subarray(at, at + 4);
      const payload = Buffer.from(buffered.subarray(at + 4, at + 4 + length));
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      buffered = buffered.subarray(at + 4 + length);
      if (opcode === 0x8) {
        socket.end();
        return;
      }
      if (opcode !== 0x1) continue;
      const { id, method } = JSON.parse(payload.toString("utf8"));
      const answer =
        method === fail
          ? { id, error: { code: -32000, message: `Unable to do ${method}` } }
          : { id, result: {} };
      socket.write(frame(JSON.stringify(answer)));
    }
  });
});

server.listen(port, "127.0.0.1");
