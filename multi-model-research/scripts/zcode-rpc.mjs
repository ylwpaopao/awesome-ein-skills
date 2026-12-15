// ZCode's local /ws channel uses @zcode/rpc, not ACP. The official host owns
// account authorization and starts zcode.cjs app-server --stdio for the worker.
// See packages/rpc/src/{protocol,serialization,channelClient}.ts in zai-org/ZCode.
// Only one outstanding, non-streaming request is allowed on this connection.
function jsonBlock(value) {
  const data = Buffer.from(JSON.stringify(value));
  const prefix = [5]; // JSON object, prefixed with its byte length (VQL).
  let n = data.length;
  do {
    prefix.push((n & 127) | (n >= 128 ? 128 : 0));
    n >>>= 7;
  } while (n);
  return Buffer.concat([Buffer.from(prefix), data]);
}

export function requestFrame(id, channel, method, args) {
  const body = Buffer.concat([jsonBlock([100, id, channel, method]), jsonBlock(args)]);
  const header = Buffer.alloc(13);
  header[0] = 1;
  header.writeUInt32BE(body.length, 9);
  return Buffer.concat([header, body]);
}

export function readFrame(buffer) {
  if (buffer.length < 13 || buffer[0] !== 1 || buffer.readUInt32BE(9) !== buffer.length - 13)
    throw Error("invalid_frame");
  let pos = 13;
  function number() {
    let result = 0;
    for (let shift = 0; shift <= 28 && pos < buffer.length; shift += 7) {
      const b = buffer[pos++];
      result += (b & 127) * 2 ** shift;
      if (b < 128) return result;
    }
    throw Error("invalid_length");
  }
  function read(depth = 0) {
    if (depth > 12 || pos >= buffer.length) throw Error("invalid_value");
    const type = buffer[pos++];
    if (type === 0) return undefined;
    if (type === 6) return number();
    const size = number();
    if (size > buffer.length - pos) throw Error("invalid_size");
    if (type === 4) return Array.from({ length: size }, () => read(depth + 1));
    if (type !== 1 && type !== 5) throw Error("invalid_type");
    const raw = buffer.toString("utf8", pos, pos + size);
    pos += size;
    return type === 5 ? JSON.parse(raw) : raw;
  }
  const header = read();
  const value = pos < buffer.length ? read() : undefined;
  if (!Array.isArray(header) || pos !== buffer.length) throw Error("invalid_response");
  return [header, value];
}

export async function connect(port, token, signal) {
  const address = "127.0.0.1:" + port;
  const headers = { Authorization: "Bearer " + token };
  const response = await fetch("http://" + address + "/api/server-info", {
    headers, signal, redirect: "error", proxy: null,
  });
  const info = await response.json();
  if (!response.ok || !info.authRequired || !info.capabilities?.websocketRpc || !info.serverId)
    throw Error("not_authenticated");
  const ws = new WebSocket("ws://" + address + "/ws", { headers });
  ws.binaryType = "arraybuffer";
  let pending, sequence = 0;
  const close = () => {
    pending?.reject(Error("closed"));
    pending = null;
    ws.close();
  };
  function next(frame) {
    signal.throwIfAborted();
    if (pending || ws.readyState > 1) throw Error("unavailable");
    return new Promise((resolve, reject) => {
      pending = { resolve, reject };
      if (frame) ws.send(frame);
    });
  }
  ws.onerror = ws.onclose = close;
  signal.addEventListener("abort", close, { once: true });
  ws.onmessage = (event) => {
    try {
      const [[kind, id], data] = readFrame(Buffer.from(event.data));
      if (!pending || (sequence === 0 ? kind !== 200 : kind !== 201 || id !== sequence))
        return close();
      pending.resolve(data);
      pending = null;
    } catch { close(); }
  };
  try {
    await next();
    return {
      close,
      call: (channel, method, args = []) => next(requestFrame(++sequence, channel, method, args)),
    };
  } catch (error) {
    close();
    throw error;
  }
}
