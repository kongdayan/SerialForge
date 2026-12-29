# SerialForge WebSocket companion

Use Node.js 22.12+ and run `npm ci` at the repository root. The browser bundle needs no Node installation.

```sh
node tools/bridge/ws-serial-bridge.mjs --mock --allow-observers
# For physical hardware install the optional driver locally
npm install --no-save serialport
node tools/bridge/ws-serial-bridge.mjs --path /dev/cu.usbserial-001 --allow-origin https://example.github.io
```

The default listener is `ws://127.0.0.1:8787` and accepts only the exact Origin `http://localhost:5173`. Repeat `--allow-origin` for additional origins. Supplying origins replaces the default. A local file may send Origin `null`. Only allow that value in a trusted isolated environment since it also matches other opaque origins. Missing Origin is rejected. Paste the startup token into the workbench or supply a private `--token` (command line arguments may be visible to local users). Restart to rotate a generated token. Keep it out of URLs and logs.

Choose WebSocket, sforge-v1, the address and token, then connect a writer. The mock echoes binary bytes and mirrors DTR to DSR and RTS to CTS. With `--allow-observers`, additional read-only connections may follow the writer. They cannot change signals, write or keep the UART open after the writer leaves. Raw mode is for other binary endpoints and has no pairing handshake.

Keep the bridge on loopback. HTTPS pages should use loopback or a trusted `wss://` reverse proxy on the LAN with WebSocket upgrade and Origin preserved. For self-signed development certificates, trust the issuing CA on the client and match the hostname. Check browser Local Network Access permissions. Do not expose plaintext `ws://` or tokens to untrusted networks. Override `--host` and `--port` only as needed.

## sforge-v1

Use text JSON with a string `requestId` for control. Replies echo the ID. `ERROR` carries a message and closes the connection (ID null for asynchronous errors). UART frames are binary only.

1. Send `HELLO` with `protocolVersion: 1` and `token`. Receive `CAPABILITIES`.
2. Send `OPEN` with `serialOptions` (baudRate, dataBits, parity, stopBits, flowControl), boolean `readOnly` and RX window `bytes` (1–65536). `OPENED.bytes` grants TX credit, zero to observers.
3. Each binary frame consumes its byte length. The receiver replenishes it with one-way `FLOW_CREDIT` and positive `bytes` after consumption. Both windows are capped at 65536. Overruns disconnect the offending peer. TX submission does not guarantee delivery to hardware.
4. `SET_SIGNALS` carries `signals` with boolean dtr, rts or brk. `GET_SIGNALS` returns cts, dsr, dcd, ri in `signals`. Both reply with the same type. `CLOSE` returns `CLOSED`.

For embedding, await `createBridgeServer({port: 0, mock: true, token, allowOrigin: [origin]})`, use its `port` and await `close()` on teardown. A custom `backend(serialOptions, onData, onFault)` can return an object implementing asynchronous `write(bytes)`, `set(signals)`, `get()` and `close()`.
