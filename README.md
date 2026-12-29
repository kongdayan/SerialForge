# SerialForge

**浏览器原生硬件通信、双向模板协议与多轨数字示波器工作台**  
*Zero-Install Browser Hardware Debugging, Bidirectional Protocol Template & Multi-Lane Telemetry Workbench*

**在线工作台 (Live GitHub Pages)**: [https://kongdayan.github.io/SerialForge/](https://kongdayan.github.io/SerialForge/)  
**离线单文件版 (Offline Single-File HTML)**: 打开线上页面顶部一键下载 `serialforge-offline.html`，断网双击即用。

---

## 核心特性 (Core Capabilities)

- **跨传输层统一接入 (Multi-Transport HAL)**：
  - **Web Serial**：支持高达 `12 Mbps` 自定义波特率、`1 MB` 接收缓冲、BYOB 零拷贝读取池、9 步无死锁静默断开、`DTR/RTS` 硬件信号控制与 ESP32 经典 / USB-JTAG 复位序列。
  - **WebUSB (M3)**：内置用户态 CDC-ACM / CP210x / CH34x / FTDI 协议栈，支持 Android 手机通过 Type-C OTG 直连开发板。
  - **Web Bluetooth (M3)**：支持 BLE NUS / HM-10 / 自定义 GATT 无线串口与保守分片串行流控。
  - **WebSocket Bridge (M3)**：配合 `tools/bridge/` 安全串口桥，支持 Safari / iPadOS 与异地远程实验室联调。
  - **内置智能硬件仿真与故障注入回放**：无需连接物理开发板即可体验 `100 Hz` 智能称重传感器闭环调参及 `50 kHz` 极限波形压测。
- **OpenThing v2 双向模板化物模型**：
  - 声明式定义设备属性与动作，内置 **标准 AT / 冒号 KV / 空格 CLI / NDJSON RPC / 二进制 HEX+CRC** 方言一键切换。
  - 发送前底部实时展示冻结后的 **精确文本、字节长度与 HEX 预览**，支持 `secret` 敏感字段（如 Wi-Fi 密码）自动遮罩脱敏。
  - 协议实验室（Protocol Playground）、终端划词一键绑定属性、下位机 C/ESP-IDF 解析代码反向导出（M2）。
- **分轨多轴实时示波器与虚拟化终端**：
  - 独立分轨（Stacked Lanes）与归一化叠加双视图，彻底告别多量纲共用单 Y 轴压扁失真。
  - Raw-Bytes-First 有界解复用，支持业务日志与遥测帧分离检视、HEX+ASCII 双栏帧解剖、OPFS 磁盘分段录制与 ESP32 Improv 配网 / `esptool-js` 免拔插固件烧录（M4）。

---

## 本地开发与构建 (Local Development)

```bash
# 安装依赖 (Node.js >= 20)
npm install

# 启动开发服务器
npm run dev

# 运行类型检查与单元/集成测试
npm run typecheck
npm test

# 构建 GitHub Pages 产物 (dist/) 与单文件离线版 (dist/serialforge-offline.html)
npm run build
```

## License

MIT © [kongdayan](https://github.com/kongdayan)
