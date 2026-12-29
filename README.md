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
  - **Web Bluetooth (M3)**：支持 BLE NUS / HM-10 / Microchip / 自定义 GATT 无线串口与保守分片串行流控。
  - **WebSocket Bridge (M3)**：配合 [Node.js 串口桥](tools/bridge/README.md)，支持 Safari / iPadOS 与异地远程实验室联调。
  - **内置智能硬件仿真与故障注入回放**：无需连接物理开发板即可体验 `100 Hz` 智能称重传感器闭环调参及 `50 kHz` 极限波形压测。
- **OpenThing v2 双向模板化物模型**：
  - 声明式定义设备属性与动作，内置 **标准 AT / 冒号 KV / 空格 CLI / NDJSON RPC / 二进制 HEX+CRC** 方言一键切换。
  - 发送前底部实时展示冻结后的 **精确文本、字节长度与 HEX 预览**，支持 `secret` 敏感字段（如 Wi-Fi 密码）自动遮罩脱敏。
  - 协议实验室（Protocol Playground）、终端划词一键绑定属性、下位机 C99 / ESP-IDF / Arduino 解析桩导出。
- **分轨多轴实时示波器与虚拟化终端**：
  - 独立分轨（Stacked Lanes）与归一化叠加双视图，彻底告别多量纲共用单 Y 轴压扁失真。
  - Raw-Bytes-First 有界解复用，支持业务日志与遥测帧分离检视、HEX+ASCII 双栏帧解剖、OPFS 磁盘分段录制与 ESP32 Improv 配网 / `esptool-js` 免拔插固件烧录（M4）。

---

## M4 波形分析、录制与设备工具

- **波形定位** 点击波形可切换终端到「全部」并定位对应帧。点击遥测行的时间戳会暂停示波器并标出采样位置。JustFloat 按批关联终端摘要。已移出内存的帧需从录制分段回放。
- **触发与测量** 选择通道、边沿和电平。Auto 无触发时恢复滚动，Normal 保持上一幅波形，Single 收齐触发后的样本即锁定。用 Re-arm 再次布防。开启双游标后拖动 A、B 查看区间统计，RMS 按去均值后的标准差计算。
- **FFT** 选择 256、512、1024 或 2048 点查看 Hann 窗单边幅度谱。优先使用遥测中的 `ts_us`。真实 JustFloat 设备需要填写采样率。时间戳抖动过大时请核对采样率或先重采样。
- **加速模式** 顶部「能力诊断」显示当前解码、绘制和录制方式。启用跨源隔离需断开所有会话，停止烧录和录制，再手动刷新。隔离生效后 JustFloat Worker 使用共享内存。离线文件保留 Transferable 路径，WebGL2 不可用时自动切换 Canvas2D。
- **分段录制** 开始前检查浏览器存储余量。支持 OPFS 同步写入时，每 16 MiB 轮换分段，按记录校验 CRC16。内存导出只包含有界的开头部分。切换至「录制回放」后点击「查找 OPFS 录制分段」，按录制编号选取分段，导出或恢复到最后一条有效记录。分段保留在当前浏览器和站点下，清除站点数据前请先导出。原始录制会保留敏感字节。
- **Improv Wi-Fi** 在「设备工具」中通过当前串口或独立 BLE 服务扫描、选择网络并配网。设备管理地址需确认后打开。协议参考 [Improv Serial](https://www.improv-wifi.com/serial/) 和 [Improv BLE](https://www.improv-wifi.com/ble/)。
- **固件烧录** 仿真器可直接用示例固件演练。Web Serial 使用 [esptool-js](https://github.com/espressif/esptool-js)。请根据固件说明逐项核对目标芯片、文件及偏移地址。烧录期间独占端口，结束后恢复监控和轮询，透明桥接需手动重启。中断时请核对固件完整性。
- **两点校准** 在「称重实验」空载去皮，放入已知重量，等待读数稳定，写入 W1、W2 并验证误差。仿真器可用 500 g 砝码。
- **出厂质检** 可直接运行六步预设，或修改声明式 JSON。支持 `send`、`expect`、`read`、`assert`、`delay`、`repeat`，首次失败后停止。点击 Markdown、JSON 或 CSV 导出质检报告。

## M3 连接与会话

- 通过顶部「能力诊断」检查当前浏览器暴露的接口、已授权串口数和实际运行路径。复制结果不包含配对令牌。设备连接仍需在浏览器中授权。
- 桌面优先选择 Web Serial。Android 可依次尝试 Web Serial、WebUSB OTG 和 BLE。WebUSB 从描述符选择首个匹配的接口对，FTDI 为实验性支持。重新连接同型号板卡时请在系统选择器中确认目标。
- BLE 默认每次写入 20 字节。大分片失败后，后续写入恢复为 20 字节。失败帧可能已部分送达，请先核对设备状态。
- 在「设备连接」点击加号创建会话，最多同时使用四个。切换会话保留后台采集和轮询。工作台按四个会话分配内存预算，单个会话可回看的时长随采样率和通道数变化。
- 「透明桥接」在两个可写会话间双向转发原始 RX 字节，可能包含敏感数据或设备指令。每个方向最多积压 32 个数据块、64 KiB。断线、背压、写入失败或连续重复回环会暂停桥接，未发送的数据块不会自动重放。
- 本机测试可运行 `node tools/bridge/ws-serial-bridge.mjs --mock --allow-observers`，在工作台中选择 WebSocket 和 sforge-v1，填入启动时的配对令牌。远程访问、串口驱动和只读旁听见[串口桥使用说明](tools/bridge/README.md)。

## M2 使用与验证

- **协议实验室** 在物模型面板打开，选择 GET、SET 或 EXEC，编辑收发模板和模拟回包。测试不会发送指令。导出页使用当前模板与合成示例值生成 `PROTOCOL.md` 和 `serialforge_protocol.h`。固件端将完整帧传给 `sf_parse`，再按表中的 `layout` 校验动态参数与业务范围。
- **终端绑定** 在 RX 文本行选中值，或点击「绑定属性」。例如从 `+WEIGHT_SCALE:1.0500` 选中 `1.0500` 会生成 `+WEIGHT_SCALE:{{number:value}}`。保存后即在当前配置生效。需要在刷新后复用时，导出配置或复制配置链接。
- **配置分享** 使用 `#profile=`、原始 DEFLATE 和 Base64URL，压缩前限 128 KiB，压缩后限 32 KiB。链接只携带通过 OpenThing v2 校验的配置，打开后保持断开。接收方应先核对模板。请勿在模板字面量中写入密码。
- **采样** 默认仿真器发送 100 Hz NDJSON。可切换为 FireWater 或四通道 50 kHz JustFloat。后者每帧 20 字节，以小端 `00 00 80 7F` 结束，按批送入 Worker。终端每批显示最后一帧，示波器保留完整采样，超过内存配额的历史会被覆盖。时间窗口最长 300 秒，实际可回看时长取决于采样率和通道数。
- **录制与回放** 默认脱敏，原始录制需确认并可能包含密码。内存录制达到上限后自动停止，请及时下载。选择「录制回放」后选择内置演示、最近录制或导入 `.sforge.json`，再载入回放。回放只向接收管线送入 RX，可调速、单步和注入可复现的拆包、粘包、丢帧或字节污染。TX 和事件保留在归档中。JSONL 中的 `bytes` 为 Base64，录制 CSV 中为十六进制，波形 CSV 中缺测值为空。

### 默认 HEX 仿真协议

每次写入一帧，不追加文本行尾。依次为 `AA 55`、操作码（`01` 查询、`02` 写入、`03` 动作）、大端 16 位 `reg`、仅写入时存在的 UTF-8 JSON 值，以及对前述字节计算的 CRC16/MODBUS（低字节在前）。内置属性的寄存器号为 1–15，动作为 16–20。查询重量的完整帧为 `AA 55 01 00 01 BD D4`。仿真器以 `id=JSON值` 和 `OK` 文本行应答，动作仅需确认，失败返回 `ERROR` 行。

例如，`AA 55 02 {{u16be reg}} {{f32le value}} {{crc16_modbus}}` 可为使用小端浮点参数的硬件生成自定义帧。更改布局后需使用对应的设备固件。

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
