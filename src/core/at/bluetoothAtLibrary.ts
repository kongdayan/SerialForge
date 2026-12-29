import type { Eol } from '../protocol/eol';

export const familyLabels = {
  ble: 'BLE 低功耗蓝牙',
  dual: '双模蓝牙 (SPP+BLE)',
  classic: '经典蓝牙 SPP',
  'wifi-ble': 'Wi-Fi + BLE 组合',
} as const;
export const categoryLabels = {
  basic: '基础与状态',
  'adv-name': '名称与广播',
  'uart-power': '串口与功耗',
  'uuid-passthrough': 'UUID与透传',
  'master-conn': '主从扫描与连接',
} as const;
export type AtModuleFamily = keyof typeof familyLabels;
export type AtCommandCategory = keyof typeof categoryLabels;

export interface AtCommandEntry {
  readonly id: string;
  readonly title: string;
  readonly command: string;
  readonly category: AtCommandCategory;
  readonly description: string;
  readonly response?: string;
  readonly editableHint?: string;
  readonly eol?: Eol;
  readonly common?: boolean;
}

export interface AtModuleProfile {
  readonly id: string;
  readonly name: string;
  readonly vendor: string;
  readonly chip: string;
  readonly family: AtModuleFamily;
  readonly defaultBaud: number;
  readonly defaultEol: Eol;
  readonly atEntryNote: string;
  readonly gattUuidNote?: string;
  readonly firmwareNote?: string;
  readonly commands: readonly AtCommandEntry[];
}

function category(category: AtCommandCategory) {
  return (
    command: string,
    title: string,
    description: string,
    response = 'OK',
    options?: Pick<AtCommandEntry, 'editableHint' | 'eol' | 'common'>,
  ): Omit<AtCommandEntry, 'id'> => ({ command, title, category, description, response, ...options });
}
const basic = category('basic');
const adv = category('adv-name');
const uart = category('uart-power');
const uuid = category('uuid-passthrough');
const link = category('master-conn');
const common = { common: true };
const noEol = { eol: 'NONE' } as const;
const test = basic('AT', '测试连通', '检查串口参数和 AT 模式。', 'OK', common);
const reset = basic('AT+RESET', '模块软复位', '重启模块并中断当前连接。');
const restore = basic('AT+DEFAULT', '恢复出厂设置', '覆盖已保存的配置，复位后请核对波特率。');
const baud4 = uart('AT+BAUD4', '设置波特率为 9600', '代号 4，生效后同步修改主机串口。');
const baud8 = uart('AT+BAUD8', '设置波特率为 115200', '代号 8，生效后同步修改主机串口。');

function profile(data: Omit<AtModuleProfile, 'commands'> & {
  commands: readonly Omit<AtCommandEntry, 'id'>[];
}): AtModuleProfile {
  const commands = data.commands.map((cmd) => Object.freeze({ ...cmd, id: data.id + '/' + cmd.command }));
  return Object.freeze({ ...data, commands: Object.freeze(commands) });
}

export const bluetoothAtLibrary: readonly AtModuleProfile[] = Object.freeze([
  profile({
    id: 'hm10',
    name: 'HM-10 / HM-11 (华茂原装 BLE 4.0)',
    vendor: '济南华茂 JNHuaMao',
    chip: 'TI CC2540 / CC2541',
    family: 'ble',
    defaultBaud: 9600,
    defaultEol: 'NONE',
    gattUuidNote: 'Service: 0xFFE0 · Notify/Write: 0xFFE1',
    atEntryNote: '未建立蓝牙连接时直接响应 AT 指令（注意：原装固件严禁附加 \\r\\n 回车换行！连接后自动进入透传）',
    commands: [
      test,
      basic('AT+VERS?', '查询固件版本', '确认 HMSoft 版本及支持的指令集。', 'HMSoft V545', common),
      basic('AT+ADDR?', '查询模块 MAC 地址', '返回 12 位十六进制蓝牙地址。', 'OK+ADDR:112233445566', common),
      adv('AT+NAME?', '查询广播名称', '读取扫描列表中的本机名称。', 'OK+NAME:HMSoft', common),
      adv('AT+NAMEHMSoft', '修改广播名称', '名称紧跟 NAME，无等号。', 'OK+Set:HMSoft', { editableHint: '替换 HMSoft' }),
      uart('AT+BAUD?', '查询波特率代号', '原装固件中 0 为 9600，4 为 115200。', 'OK+Get:0', common),
      uart('AT+BAUD0', '设置波特率为 9600', '代号 0，注意与兼容固件的区别。', 'OK+Set:0'),
      uart('AT+BAUD4', '设置波特率为 115200', '代号 4，生效后同步修改主机串口。', 'OK+Set:4'),
      link('AT+ROLE?', '查询主从角色', '0 为从机，1 为主机。', 'OK+Get:0', common),
      link('AT+ROLE0', '设为从机', 'Peripheral 角色，接受主机连接。', 'OK+Set:0'),
      link('AT+ROLE1', '设为主机', 'Central 角色，可扫描和连接从机。', 'OK+Set:1'),
      link('AT+IMME?', '查询上电工作方式', '0 自动工作，1 等待指令。', 'OK+Get:0'),
      link('AT+IMME1', '上电等待 AT 指令', '暂停上电自动连接，便于配置主机。', 'OK+Set:1'),
      link('AT+IMME0', '上电自动工作', '从机自动广播，主机按配置连接。', 'OK+Set:0'),
      uuid('AT+UUID?', '查询服务 UUID', '读取透传服务的 16 位标识。', 'OK+Get:0xFFE0', common),
      uuid('AT+UUID0xFFE0', '设置服务 UUID', '修改后客户端需要重新发现服务。', 'OK+Set:0xFFE0', { editableHint: '替换 0xFFE0' }),
      uuid('AT+CHAR?', '查询特征 UUID', '读取通知和写入共用的特征标识。', 'OK+Get:0xFFE1', common),
      uuid('AT+CHAR0xFFE1', '设置特征 UUID', '透传读写端需要使用相同的特征。', 'OK+Set:0xFFE1', { editableHint: '替换 0xFFE1' }),
      link('AT+PASS?', '查询配对码', '读取 6 位数字配对码，注意日志保密。', 'OK+Get:000000'),
      uart('AT+POWE?', '查询发射功率', '查看射频发射档位，范围 0～3。', 'OK+Get:2'),
      link('AT+DISC?', '扫描周边 BLE 设备', '在主机模式下获取候选从机序号。', 'OK+DISCS'),
      link('AT+CONN0', '连接扫描结果 0', '使用最近一次扫描的设备序号。', 'OK+CONNA', { editableHint: '按列表选择序号' }),
      uart('AT+SLEEP', '进入低功耗睡眠', '休眠后需先唤醒再发送指令。', 'OK+SLEEP'),
      basic('AT+RENEW', '恢复出厂设置', '清除已保存的串口、广播和角色配置。', 'OK+RENEW'),
      basic('AT+RESET', '模块软复位', '重新启动以加载已保存的配置。', 'OK+RESET'),
    ],
  }),
  profile({
    id: 'at09',
    name: 'AT-09 / MLT-BT05 (兼容型 CC2541 BLE 4.0)',
    vendor: '博陆科 / 安信可兼容固件',
    chip: 'TI CC2541',
    family: 'ble',
    defaultBaud: 9600,
    defaultEol: 'CRLF',
    gattUuidNote: 'Service: 0xFFE0 · Notify/Write: 0xFFE1',
    atEntryNote: '未连接状态下响应 AT 指令；与原装 HM-10 不同，AT-09/BT05 必须附加 \\r\\n (CRLF) 结尾！',
    commands: [
      test,
      basic('AT+VERSION', '查询固件版本', '用于区分 BT05 和 HMSoft 固件。', '+VERSION:MLT-BT05-V4.0', common),
      basic('AT+LADDR', '查询模块 MAC 地址', '读取本机 BLE 地址。', '+LADDR:112233445566', common),
      adv('AT+NAME', '查询广播名称', '读取本机广播的设备名。', '+NAME:BT05', common),
      adv('AT+NAMEBT05', '修改广播名称', '名称紧跟 NAME，无等号。', '+NAME:BT05', { editableHint: '替换 BT05' }),
      link('AT+PIN', '查询配对码', '读取 6 位 BLE 配对码。', '+PIN:123456'),
      link('AT+PIN123456', '设置配对码', '启用密码配对后使用。', '+PIN:123456', { editableHint: '输入 6 位数字' }),
      link('AT+TYPE0', '免密码连接', '关闭连接密码验证。', '+TYPE:0'),
      link('AT+TYPE2', '启用密码配对', '连接时要求输入已配置的 PIN。', '+TYPE:2'),
      uart('AT+BAUD', '查询波特率代号', '4 为 9600，8 为 115200。', '+BAUD:4', common),
      baud4,
      baud8,
      link('AT+ROLE0', '设为从机', '作为 Peripheral 等待连接。', '+ROLE:0'),
      link('AT+ROLE1', '设为主机', '作为 Central 扫描并连接从机。', '+ROLE:1'),
      uuid('AT+UUID', '查询服务 UUID', '读取透传服务标识。', '+UUID:0xFFE0', common),
      uuid('AT+UUID0xFFE0', '设置服务 UUID', '使用 16 位十六进制服务标识。', '+UUID:0xFFE0', { editableHint: '替换 0xFFE0' }),
      uuid('AT+CHAR', '查询特征 UUID', '读取透传特征标识。', '+CHAR:0xFFE1', common),
      uuid('AT+CHAR0xFFE1', '设置特征 UUID', '使用 16 位十六进制特征标识。', '+CHAR:0xFFE1', { editableHint: '替换 0xFFE1' }),
      uart('AT+POWE3', '调至最大发射功率', '选择功率档位 3，注意供电余量。', '+POWE:3'),
      link('AT+INQ', '搜索 BLE 从机', '在主机模式下列出附近设备。', '+INQ:1,112233445566'),
      link('AT+CONN1', '连接扫描结果 1', '先用 INQ 搜索可连接设备。', 'OK', { editableHint: '按搜索结果修改序号' }),
      uart('AT+SLEEP', '进入低功耗睡眠', '唤醒前可能无法响应串口。'),
      restore,
      reset,
    ],
  }),
  profile({
    id: 'ch9141',
    name: '沁恒 CH9141 / CH9143 (工业 BLE 转串口芯片)',
    vendor: '南京沁恒微电子 WCH',
    chip: 'WCH CH9141 / CH9143 (BLE 4.2/5.3)',
    family: 'ble',
    defaultBaud: 115200,
    defaultEol: 'CRLF',
    gattUuidNote: '透传服务: 0xFFF0 · 读写通知: 0xFFF1/0xFFF2 · 配置通道: 0xFFF3',
    atEntryNote: '将芯片硬件 AT 引脚拉低进入配置模式，命令以 \\r\\n 结尾；修改参数后发 AT+RESET 生效，拉高 AT 脚或发 AT+EXIT 返回透传',
    commands: [
      basic('AT...', '串口进入 AT 模式', '先静默 500 ms。CH9141DS1 版需在填入后改为 CRLF。', 'OK', noEol),
      basic('AT', '测试连通', '部分版本仅响应 AT... 进入配置。'),
      basic('AT+VER?', '查询固件版本', '若不识别问号，按 CH9141DS1 使用 AT+VER。', 'VER:V1.00', common),
      basic('AT+MAC?', '查询模块 MAC 地址', '读取芯片本地蓝牙地址。', '24:0A:C4:88:10:01', common),
      basic('AT+BLESTA?', '查询蓝牙连接状态', '状态码含义取决于当前工作模式。', '02', common),
      link('AT+BLEMODE?', '查询工作模式', '0 广播，1 主机，2 从机。', '2', common),
      link('AT+BLEMODE=2', '设为从机', '重启后接受主机连接。'),
      link('AT+BLEMODE=1', '设为主机', '重启后可搜索并连接从机。'),
      adv('AT+BLEMODE=0', '设为广播模式', '仅发送广播数据，重启生效。'),
      adv('AT+NAME?', '查询广播名称', '读取设备模式的名称。', 'WCH-BLE', common),
      adv('AT+NAME=WCH-BLE', '设置广播名称', '重启后在广播包中使用新名称。', 'OK', { editableHint: '名称不超过 18 字节' }),
      uart('AT+UART?', '查询串口参数', '读取波特率、数据位、停止位、校验及超时。', '115200,8,1,0,50', common),
      uart('AT+UART=115200,8,1,0,50', '设置串口参数', '115200 8N1，透传打包超时 50 ms。', 'OK', { editableHint: '依次填写波特率、数据位、停止位、校验、超时' }),
      uart('AT+TPL?', '查询发射功率档位', '读取 BLE 射频功率代号。', '0'),
      uart('AT+TPL=0', '设置发射功率为 0 dBm', '选择档位 0，重启后生效。'),
      link('AT+PASS?', '查询配对密码', '查看已配置的连接密码。', '000000'),
      link('AT+CCADD?', '查询当前连接地址', '查看当前对端 MAC，断开时为空地址。', '00:00:00:00:00:00'),
      uart('AT+SLEEP=2', '进入低功耗睡眠', '睡眠等级 2，操作前确认唤醒方式。'),
      basic('AT+DEF', '恢复出厂设置', '清除配置，CH9141DS1 版使用 AT+RELOAD。'),
      reset,
      uuid('AT+EXIT', '退出配置模式', '返回串口透传，注意 AT 引脚电平。'),
    ],
  }),
  profile({
    id: 'esp-at-ble',
    name: '乐鑫 ESP-AT (ESP32 / C3 / S3 官方 BLE + Wi-Fi 固件)',
    vendor: '乐鑫科技 Espressif',
    chip: 'ESP32 / ESP32-C3 / ESP32-S3',
    family: 'wifi-ble',
    defaultBaud: 115200,
    defaultEol: 'CRLF',
    gattUuidNote: '支持标准 GATT Server/Client 与自定义 BLE SPP (Nordic UART / 0xABF0)',
    atEntryNote: '官方 ESP-AT 固件默认 UART1/UART0 115200 CRLF；进入 AT+BLESPP 透传后需静默 1 秒发送无换行 +++ 退出透传',
    commands: [
      test,
      basic('AT+GMR', '查询 AT 与 SDK 版本', '核对 ESP-AT 版本及编译信息。', 'AT version:3.0.0.0', common),
      uart('AT+UART_CUR?', '查询当前串口配置', '依次为波特率、数据位、停止位、校验和流控。', '+UART_CUR:115200,8,1,0,0', common),
      link('AT+BLEINIT?', '查询 BLE 初始化角色', '0 未初始化，1 客户端，2 服务端。', '+BLEINIT:0', common),
      link('AT+BLEINIT=2', '初始化 BLE 服务端', '以 GATT Server 身份初始化，切换角色前先注销。', 'OK', common),
      link('AT+BLEINIT=1', '初始化 BLE 客户端', '以 GATT Client 身份初始化，用于连接外设。'),
      link('AT+BLEINIT=0', '注销 BLE 协议栈', '断开 BLE 连接并释放协议栈资源。'),
      basic('AT+BLEADDR?', '查询 BLE MAC 地址', '初始化 BLE 后读取本机地址。', '+BLEADDR:"24:0a:c4:88:10:01"', common),
      adv('AT+BLENAME?', '查询 BLE 设备名', '读取本机 GAP 设备名称。', '+BLENAME:"ESP32_BLE"', common),
      adv('AT+BLENAME="ESP32_BLE"', '设置 BLE 设备名', '设置 GAP 名称，广播数据可能需单独更新。', 'OK', { editableHint: '修改双引号内名称' }),
      uuid('AT+BLEGATTSSRVCRE', '创建默认 GATT 服务表', '服务端初始化后按固件内的服务表创建服务。'),
      uuid('AT+BLEGATTSSRVSTART', '启动所有 GATT 服务', '先创建服务，再启动并向客户端开放。'),
      uuid('AT+BLEGATTSCHAR?', '列出 GATT 特征', '核对服务索引、特征索引、UUID 和属性。', '+BLEGATTSCHAR:"char",1,1,0xC300,0x02'),
      adv('AT+BLEADVPARAM=50,50,0,0,7,0', '配置广播间隔与通道', '间隔单位 0.625 ms，通道掩码 7 表示全部广播通道。', 'OK', { editableHint: '核对最小、最大间隔与广播类型' }),
      adv('AT+BLEADVSTART', '开启 BLE 广播', '在服务端启动可发现广播。', 'OK', common),
      adv('AT+BLEADVSTOP', '停止 BLE 广播', '停止当前广播，便于更新参数。'),
      link('AT+BLESCAN=1,5', '扫描周边 BLE 设备', '客户端扫描 5 秒，返回地址、RSSI 和广播数据。', '+BLESCAN:"24:0a:c4:03:f4:d6",-58,"020106",""', common),
      link('AT+BLESCAN=0', '停止 BLE 扫描', '提前结束当前扫描。'),
      link('AT+BLECONN=0,"24:0a:c4:03:f4:d6"', '按 MAC 地址连接', '客户端使用连接索引 0。', '+BLECONN:0,"24:0a:c4:03:f4:d6"', { editableHint: '替换为扫描所得地址' }),
      link('AT+BLEDISCONN=0', '断开 BLE 连接', '释放索引 0 对应的连接。', 'OK', { editableHint: '核对连接索引' }),
      uuid('AT+BLEGATTSNTFY=0,1,6,5', '发送 5 字节通知', '连接 0、服务 1、特征 6。收到提示符后另发 5 字节原始数据。', '>', { editableHint: '按实际 GATT 表修改索引和长度' }),
      uuid('AT+BLESPPCFG=1,1,7,1,5', '配置 BLE SPP 透传映射', '启用透传，发送用服务 1 特征 7，接收用服务 1 特征 5。', 'OK', { editableHint: '核对收发特征索引' }),
      uuid('AT+BLESPP', '进入 BLE SPP 透传', '先配置特征映射并建立 BLE 连接。', '>'),
      uuid('+++', '退出 BLE SPP 透传', '前后各静默至少 1 秒，一次发送三个加号。', 'OK', noEol),
      basic('AT+CWMODE?', '查询 Wi-Fi 模式', '读取当前 Station / SoftAP 工作模式。', '+CWMODE:1'),
      link('AT+CWLAP', '扫描 Wi-Fi 热点', '需启用 Station 模式，返回 SSID 和信号强度。', '+CWLAP:(3,"Lab-IoT",-38,"24:0a:c4:88:10:02",6)'),
      basic('AT+RESTORE', '恢复出厂设置', '清除保存的用户配置并重启。'),
      basic('AT+RST', '重启模组', '软复位，将断开当前无线连接。', 'ready'),
    ],
  }),
  profile({
    id: 'jdy23',
    name: '汇承 / 金笛 JDY-23 (BLE 5.0 低功耗透传 / iBeacon)',
    vendor: '金笛 / 汇承 JDY',
    chip: 'BLE 5.0 SoC',
    family: 'ble',
    defaultBaud: 9600,
    defaultEol: 'CRLF',
    gattUuidNote: 'Service: 0xFFE0 · Notify: 0xFFE1 · Write: 0xFFE2',
    atEntryNote: '未连接时直接发 AT 指令（必须带 \\r\\n）；已连接或睡眠时将 PWRC 引脚拉低可唤醒并发送 AT 指令',
    commands: [
      basic('AT+VER', '查询固件版本', '核对 JDY-23 固件版本。', '+VER:JDY-23-V1.0', common),
      basic('AT+MAC', '查询模块 MAC 地址', '读取本机 BLE 地址。', '+MAC:112233445566', common),
      basic('AT+STAT', '查询连接状态', '检查模块是否正在透传。', '+STAT:0', common),
      adv('AT+NAME', '查询广播名称', '读取 BLE 外设名称。', '+NAME:JDY-23', common),
      adv('AT+NAMEJDY-23', '修改广播名称', '名称紧跟 NAME。', 'OK', { editableHint: '替换 JDY-23' }),
      uart('AT+BAUD', '查询波特率代号', '4 为 9600，8 为 115200。', '+BAUD:4', common),
      baud4,
      baud8,
      uuid('AT+HOSTEN0', '设为 BLE 从机透传', '通过 GATT 特征收发串口数据。'),
      adv('AT+HOSTEN1', '设为 iBeacon 模式', '切换到信标广播模式。'),
      adv('AT+IBUUID', '查询 iBeacon UUID', '读取信标标识，与透传服务 UUID 不同。', '+IBUUID:00112233445566778899AABBCCDDEEFF', common),
      adv('AT+ADVIN', '查询广播间隔', '读取广播周期档位。', '+ADVIN:1', common),
      adv('AT+ADVIN1', '设置广播间隔为 200 ms', '选择广播间隔档位 1。'),
      uart('AT+POWR', '查询发射功率', '查看当前射频发射档位。', '+POWR:3'),
      link('AT+DISC', '断开蓝牙连接', '连接时先拉低 PWRC 切回指令模式。'),
      uart('AT+SLEEP1', '进入轻度睡眠', '保留 BLE 广播，降低待机功耗。'),
      uart('AT+SLEEP2', '进入深度睡眠', '停止广播，使用 PWRC 唤醒。'),
      restore,
      basic('AT+RST', '模块软复位', '重启并重新加载已保存的参数。'),
    ],
  }),
  profile({
    id: 'jdy33',
    name: '汇承 / 金笛 JDY-33 (SPP 3.0 + BLE 4.2 双模蓝牙)',
    vendor: '金笛 / 汇承 JDY',
    chip: 'Dual-Mode SPP + BLE 4.2',
    family: 'dual',
    defaultBaud: 9600,
    defaultEol: 'CRLF',
    gattUuidNote: '经典 SPP + BLE Service: 0xFFE0 · Notify: 0xFFE1 · Write: 0xFFE2',
    atEntryNote: '同时支持安卓/PC 经典蓝牙 SPP 与 iOS/小程序 BLE 连接；未连接状态下串口发送 AT 指令（必须带 \\r\\n）',
    commands: [
      test,
      basic('AT+VERSION', '查询固件版本', '核对双模固件版本。', '+VERSION:JDY-33-V1.0', common),
      basic('AT+LADDR', '查询模块 MAC 地址', '读取本机蓝牙地址。', '+LADDR:112233445566', common),
      basic('AT+STAT', '查询双模连接状态', '查看 SPP 和 BLE 链路状态。', '+STAT:0', common),
      adv('AT+NAME', '查询经典蓝牙名称', '读取经典 SPP 设备名称。', '+NAME:JDY-33-SPP', common),
      adv('AT+NAMEJDY-33-SPP', '修改经典蓝牙名称', '仅修改 SPP 端名称。', 'OK', { editableHint: '替换 JDY-33-SPP' }),
      adv('AT+NAMB', '查询 BLE 广播名称', '读取低功耗端名称。', '+NAMB:JDY-33-BLE', common),
      adv('AT+NAMBJDY-33-BLE', '修改 BLE 广播名称', '仅修改 BLE 端名称。', 'OK', { editableHint: '替换 JDY-33-BLE' }),
      link('AT+PIN', '查询 SPP 配对码', '读取经典蓝牙配对密码。', '+PIN:1234'),
      link('AT+PIN1234', '设置 SPP 配对码', '供经典蓝牙主机配对使用。', 'OK', { editableHint: '替换 4 位数字' }),
      uart('AT+BAUD', '查询波特率代号', '4 为 9600，8 为 115200。', '+BAUD:4', common),
      baud4,
      baud8,
      uuid('AT+UUIDLEN0', '启用 16 位 UUID', '切换到短标识格式后再配置服务和特征。'),
      uuid('AT+SVRUUID', '查询 BLE 服务 UUID', '读取透传服务标识。', '+SVRUUID:FFE0', common),
      uuid('AT+SVRUUIDFFE0', '设置 BLE 服务 UUID', '16 位模式下使用四位十六进制数。', 'OK', { editableHint: '替换 FFE0，无 0x 前缀' }),
      uuid('AT+CHRUUID', '查询 BLE 特征 UUID', '读取透传特征标识。', '+CHRUUID:FFE1', common),
      uuid('AT+CHRUUIDFFE1', '设置 BLE 特征 UUID', '修改后客户端需重新发现特征。', 'OK', { editableHint: '替换 FFE1，无 0x 前缀' }),
      uuid('AT+ENLOG1', '开启串口状态提示', '连接和断开时向串口输出提示。'),
      uuid('AT+ENLOG0', '关闭串口状态提示', '用于只接收透传数据的场景。'),
      link('AT+DISC', '断开蓝牙连接', '主动终止当前无线链路。'),
      uart('AT+SLEEP', '进入深度睡眠', '休眠前确认硬件唤醒方式。'),
      restore,
      reset,
    ],
  }),
  profile({
    id: 'dx-bt24',
    name: '大夏龙雀 DX-BT24 / BT36 (Dialog DA14531 BLE 5.1)',
    vendor: '大夏龙雀 DX-Smart',
    chip: 'Renesas/Dialog DA14531 (BLE 5.1)',
    family: 'ble',
    defaultBaud: 9600,
    defaultEol: 'CRLF',
    gattUuidNote: 'Service: 0xFFE0 · Notify: 0xFFE1 · Write: 0xFFE2',
    atEntryNote: '未建立 BLE 连接时处于 AT 命令模式，所有指令需大写并以 \\r\\n 结尾；连接后自动切入透传',
    commands: [
      test,
      basic('AT+VER', '查询固件版本', '核对 DX 系列软件版本。', '+VER:DX-BT24-V1.0', common),
      basic('AT+LADDR', '查询模块 MAC 地址', '读取 BLE 本机地址。', '+LADDR:112233445566', common),
      adv('AT+NAME', '查询广播名称', '读取 BLE 扫描时显示的名称。', '+NAME:DX-BT24', common),
      adv('AT+NAMEDX-BT24', '修改广播名称', '名称紧跟 NAME，无等号。', 'OK', { editableHint: '替换 DX-BT24' }),
      uart('AT+BAUD', '查询波特率代号', '4 为 9600，8 为 115200。', '+BAUD:4', common),
      baud4,
      baud8,
      uuid('AT+UUID', '查询服务 UUID', '读取透传服务标识。', '+UUID:0xFFE0', common),
      uuid('AT+UUID0xFFE0', '设置服务 UUID', '使用 16 位十六进制服务标识。', 'OK', { editableHint: '替换 0xFFE0' }),
      uuid('AT+CHAR', '查询通知特征 UUID', '客户端订阅该 Notify 特征接收数据。', '+CHAR:0xFFE1', common),
      uuid('AT+WRITE', '查询写入特征 UUID', '客户端通过该 Write 特征发送数据。', '+WRITE:0xFFE2', common),
      adv('AT+ADVI', '查询广播间隔档位', '读取当前广播周期配置。', '+ADVI:1'),
      uart('AT+POWE', '查询发射功率', '读取当前射频功率档位。', '+POWE:3'),
      link('AT+NOTI1', '开启连接状态通知', '连接与断开时向串口输出提示。'),
      link('AT+NOTI0', '关闭连接状态通知', '避免提示信息干扰透传数据。'),
      uart('AT+SLEEP', '进入低功耗休眠', '休眠前确认模块唤醒条件。'),
      restore,
      reset,
    ],
  }),
  profile({
    id: 'ebyte-e104',
    firmwareNote: 'E104-BT5032A 规格书第 6 章采用无行尾指令，部分参数也不同。使用该版时请先填入，核对参数并将行尾改为 NONE。',
    name: '亿佰特 E104-BT5032A / E104-BT52 (nRF52832 工业 BLE 5.0/5.2)',
    vendor: '成都亿佰特 Ebyte',
    chip: 'Nordic nRF52832 / DA14531',
    family: 'ble',
    defaultBaud: 115200,
    defaultEol: 'CRLF',
    gattUuidNote: 'Service: 0xFFF0 · Read/Notify: 0xFFF1 · Write: 0xFFF2 (支持 128-bit 自定义)',
    atEntryNote: '将硬件 MOD 引脚拉低（或透传下发送无换行 +++）进入 AT 配置模式，应答以 +OK 开头',
    commands: [
      basic('+++', '串口进入配置模式', '透传状态下一次发出三个加号，避免附带行尾。', '+OK', noEol),
      basic('AT', '测试配置模式', '检查 AT 指令通道。', '+OK', common),
      basic('AT+VER?', '查询固件版本', '核对 E104 型号及版本。', '+OK=1.0.0', common),
      basic('AT+MAC?', '查询模块 MAC 地址', '读取本机蓝牙地址。', '+OK=112233445566', common),
      link('AT+ROLE?', '查询主从角色', '0 从机，1 主机。E104-BT5032A 的 2 为观察者，3 为主从一体。', '+OK=0', common),
      link('AT+ROLE=0', '设为从机', '接受主机发起的连接。', '+OK'),
      link('AT+ROLE=1', '设为主机', '搜索和连接外围设备。', '+OK'),
      link('AT+ROLE=2', '设置角色代号 2', 'E104-BT5032A 为观察者，如需主从一体请填入并改为 AT+ROLE=3。', '+OK'),
      adv('AT+NAME?', '查询广播名称', '读取本机 BLE 名称。', '+OK=E104-BLE', common),
      adv('AT+NAME=E104-BLE', '设置广播名称', '等号后填写设备名。', '+OK', { editableHint: '替换 E104-BLE' }),
      uart('AT+BAUD?', '查询串口波特率', 'E104-BT5032A 返回速率代号，10 表示 115200。', '+OK=10', common),
      uart('AT+BAUD=115200', '设置波特率为 115200', '仅适用于接受实际速率的固件。E104-BT5032A 用 AT+BAUD=10。', '+OK'),
      adv('AT+ADV?', '查询广播状态', '查看 BLE 广播是否启用。', '+OK=1', common),
      adv('AT+ADV=1', '开启 BLE 广播', '从机模式下启用广播。', '+OK'),
      adv('AT+ADVINT?', '查询广播间隔', '查看当前广播周期配置。', '+OK=100'),
      uart('AT+PWR?', '查询射频功率', '读取当前 BLE 发射功率。', '+OK=0'),
      uuid('AT+UUID?', '查询透传 UUID 配置', 'E104-BT5032A 请用 AT+UUIDSVR? 查询服务。', '+OK=FFF0,FFF1,FFF2', common),
      link('AT+DISCON', '主动断开连接', '终止当前蓝牙链路。', '+OK'),
      basic('AT+RESTORE', '恢复出厂设置', '清除已保存的串口和蓝牙配置。', '+OK'),
      basic('AT+RST', '重启模组', 'E104-BT5032A 使用 AT+RESET 重启。', '+OK'),
    ],
  }),
  profile({
    id: 'feasycom',
    name: '飞易通 FSC-BT630 / BT826 / BT986 (工业 BLE & 高速双模)',
    vendor: '飞易通 Feasycom',
    chip: 'Nordic nRF52832 / 双模 SoC',
    family: 'dual',
    defaultBaud: 115200,
    defaultEol: 'CRLF',
    gattUuidNote: 'BLE Service: 0xFFF0 · Write: 0xFFF2 · Notify: 0xFFF1 + Classic SPP',
    atEntryNote: '标准 Feasycom 统一指令集，所有指令以 \\r\\n 结尾；TPMODE=0 时即使蓝牙已连接也可继续发 AT 指令',
    commands: [
      test,
      basic('AT+VER', '查询固件版本', '按版本和型号确认支持的蓝牙协议。', '+VER=FSC-BT986', common),
      basic('AT+ADDR', '查询经典蓝牙 MAC 地址', '仅适用于支持经典蓝牙的型号。', '+ADDR=112233445566', common),
      basic('AT+BLEADDR', '查询 BLE MAC 地址', '读取低功耗蓝牙本机地址。', '+BLEADDR=112233445566', common),
      adv('AT+NAME', '查询蓝牙名称', '读取本机蓝牙名称。', '+NAME=FSC-BT', common),
      adv('AT+NAME=FSC-BT,1', '修改名称并附加 MAC 后缀', '逗号后的 1 表示附加地址后缀。', 'OK', { editableHint: '替换 FSC-BT' }),
      adv('AT+LENAME', '查询独立 BLE 名称', '读取低功耗蓝牙广播名。', '+LENAME=FSC-BT', common),
      uart('AT+BAUD', '查询串口波特率', '读取实际波特率，单位 bps。', '+BAUD=115200', common),
      uart('AT+BAUD=115200', '设置波特率为 115200', '生效后同步设置主机串口。'),
      link('AT+PIN', '查询配对码', '读取当前配对 PIN。', '+PIN=0000'),
      link('AT+PIN=0000', '设置配对码', '数字前导零需保留。', 'OK', { editableHint: '替换 4 位数字' }),
      uuid('AT+TPMODE', '查询透传模式', '0 指令传输，1 自动透传。', '+TPMODE=0', common),
      uuid('AT+TPMODE=1', '启用自动透传', '连接后将串口数据直接转发至蓝牙。'),
      uuid('AT+TPMODE=0', '启用指令传输模式', '保持连接时的 AT 指令解析能力。'),
      basic('AT+GATTSTAT', '查询 BLE 连接状态', '检查 GATT 链路。', '+GATTSTAT=0', common),
      basic('AT+SPPSTAT', '查询 SPP 连接状态', '检查经典蓝牙串口链路。', '+SPPSTAT=0', common),
      link('AT+SCAN=1', '扫描周边蓝牙设备', '适用于支持主动扫描的固件。'),
      basic('AT+RESTORE', '恢复出厂设置', '覆盖当前蓝牙和串口参数。'),
      basic('AT+REBOOT', '模块软重启', '中断当前连接并加载保存的配置。'),
    ],
  }),
  profile({
    id: 'hc05',
    name: 'HC-05 经典蓝牙主从一体模块 (SPP 2.0+EDR)',
    vendor: '汇承 / 通用经典蓝牙',
    chip: 'CSR BC417 / 兼容 SPP SoC',
    family: 'classic',
    defaultBaud: 38400,
    defaultEol: 'CRLF',
    atEntryNote: '关键：按住模块微动按键（或拉高 KEY/EN 34脚）再上电，LED 变为 2 秒慢闪一次即进入完整 AT 模式，此时固定波特率为 38400 8N1 且必须带 \\r\\n！平时通信默认波特率为 9600',
    commands: [
      test,
      basic('AT+VERSION?', '查询固件版本', '检查当前完整 AT 模式固件版本。', '+VERSION:2.0-20100601', common),
      basic('AT+ADDR?', '查询本机蓝牙地址', '以 NAP、UAP、LAP 三段返回地址。', '+ADDR:2021:1:113965', common),
      basic('AT+STATE?', '查询当前工作状态', '读取初始化、配对或连接状态。', '+STATE:INITIALIZED', common),
      adv('AT+NAME?', '查询设备名称', '读取经典蓝牙设备名。', '+NAME:HC-05', common),
      adv('AT+NAME=HC-05', '设置广播名称', '等号后填写主机发现时显示的名称。', 'OK', { editableHint: '替换 HC-05' }),
      link('AT+PSWD?', '查询配对密码', '读取当前 SPP 配对码。', '+PSWD:1234'),
      link('AT+PSWD="1234"', '设置配对密码', '部分旧固件要求不带引号。', 'OK', { editableHint: '替换 4 位数字' }),
      uart('AT+UART?', '查询通信串口参数', '返回通信速率、停止位代号、校验代号。', '+UART:9600,0,0', common),
      uart('AT+UART=9600,0,0', '设置通信波特率为 9600', '1 停止位、无校验。完整 AT 模式仍为 38400。'),
      uart('AT+UART=115200,0,0', '设置通信波特率为 115200', '1 停止位、无校验。完整 AT 模式仍为 38400。'),
      link('AT+ROLE?', '查询主从角色', '0 为从机，1 为主机。', '+ROLE:0', common),
      link('AT+ROLE=0', '设为从机', '作为 Slave 等待主机发起配对。'),
      link('AT+ROLE=1', '设为主机', '作为 Master 主动连接从机。'),
      link('AT+CMODE?', '查询主机连接模式', '0 限定地址，1 任意地址。', '+CMODE:0', common),
      link('AT+CMODE=1', '允许连接任意地址', '主机可自动配对附近的从机。'),
      link('AT+CMODE=0', '仅连接绑定地址', '使用 BIND 设置目标从机。'),
      link('AT+BIND?', '查询绑定地址', '查看主机已保存的目标地址。', '+BIND:2021:1:113965', common),
      link('AT+BIND=2021,1,113965', '绑定从机地址', '按 NAP、UAP、LAP 顺序填写地址。', 'OK', { editableHint: '将实际地址中的冒号换成逗号' }),
      link('AT+RMAAD', '清空已配对设备', '删除全部配对记录，后续需重新配对。'),
      basic('AT+ORGL', '恢复出厂设置', '恢复默认串口参数、角色及连接模式。'),
      basic('AT+RESET', '复位退出 AT 模式', '释放 KEY 后重启，返回正常通信。'),
    ],
  }),
  profile({
    id: 'hc06',
    name: 'HC-06 经典蓝牙从机模块 (4 针免按键 SPP)',
    vendor: '通用经典从机',
    chip: 'CSR / 兼容 SPP Slave',
    family: 'classic',
    defaultBaud: 9600,
    defaultEol: 'NONE',
    atEntryNote: '未与手机/主机建立蓝牙连接时直接处于 AT 模式（无按键）；原版 HC-06 指令不带等号且不加 \\r\\n 换行，靠帧间隔判帧',
    commands: [
      test,
      basic('AT+VERSION', '查询固件版本', '原版 linvor 固件不带问号。', 'OKlinvorV1.8', common),
      adv('AT+NAMEHC-06', '修改蓝牙名称', '名称紧跟 NAME，无等号。', 'OKsetname', { editableHint: '替换 HC-06' }),
      link('AT+PIN1234', '修改配对码', '仅填入 4 位数字，无等号。', 'OKsetPIN', { editableHint: '替换 1234' }),
      uart('AT+BAUD4', '设置波特率为 9600', '代号 4，生效后同步修改主机串口。', 'OK9600'),
      uart('AT+BAUD6', '设置波特率为 38400', '代号 6，生效后同步修改主机串口。', 'OK38400'),
      uart('AT+BAUD8', '设置波特率为 115200', '代号 8，生效后同步修改主机串口。', 'OK115200'),
      uart('AT+PN', '关闭串口校验', 'Parity None，主机端也需关闭校验。', 'OK NONE'),
      uart('AT+PE', '启用偶校验', 'Parity Even，主机端也需启用偶校验。', 'OK EVEN'),
      uart('AT+PO', '启用奇校验', 'Parity Odd，主机端也需启用奇校验。', 'OK ODD'),
      basic('AT+LED1', '开启状态灯', '仅适用于支持 LED 控制的固件。'),
      basic('AT+LED0', '关闭状态灯', '支持该指令的版本可关闭板载指示灯节电。'),
    ],
  }),
  profile({
    id: 'kt6368a',
    firmwareNote: '请核对固件版本。KT6368A 指令手册 V1.0 中，AT+TM 查询 BLE 名称，AT+TN 查询 MAC，115200 对应 AT+CT05。',
    name: 'KT6368A 双模蓝牙透传芯片 (BLE + SPP 极简双模)',
    vendor: '伦茨 / 杰理生态方案',
    chip: 'KT6368A Dual-Mode',
    family: 'dual',
    defaultBaud: 115200,
    defaultEol: 'CRLF',
    gattUuidNote: 'BLE Service: 0xFFF0 · Notify: 0xFFF1 · Write: 0xFFF2 + SPP',
    atEntryNote: '芯片上电后需等待约 2.5 秒内部校准完成，未连接状态下发送大写 AT 指令并以 \\r\\n 结尾',
    commands: [
      basic('AT+QV', '查询软件版本', '上电完成校准后读取固件标识。', '+QV:KT6368A', common),
      basic('AT+TM', '查询 BLE 设备信息', 'V1.0 返回蓝牙名称，查询 MAC 地址请改为 AT+TN。', 'TM+KT6368A-BLE', common),
      adv('AT+BMKT6368A-BLE', '设置 BLE 广播名称', '名称紧跟 BM，仅修改低功耗端名称。', 'OK', { editableHint: '替换 KT6368A-BLE' }),
      adv('AT+BDKT6368A-SPP', '设置经典蓝牙名称', '名称紧跟 BD，仅修改 SPP 端名称。', 'OK', { editableHint: '替换 KT6368A-SPP' }),
      uart('AT+CT01', '设置波特率为 9600', '速率代号 01，保留前导零。'),
      uart('AT+CT04', '设置波特率代号 04', 'V1.0 代号 04 为 57600。若需 115200，请填入并改为 AT+CT05。'),
      adv('AT+B101', '开启 BLE 广播', '允许 BLE 主机扫描到本设备。'),
      adv('AT+B100', '关闭 BLE 广播', '停止低功耗端广播。'),
      link('AT+B201', '开启 SPP 蓝牙', '启用经典蓝牙串口功能。'),
      link('AT+B200', '关闭 SPP 蓝牙', '停用经典蓝牙串口功能。'),
      link('AT+CA00', '断开当前蓝牙连接', '主动结束无线透传。'),
      basic('AT+CW', '恢复出厂设置', '覆盖当前双模配置和串口参数。'),
      basic('AT+CZ', '芯片软复位', '重启后等待约 2.5 秒再发送下一条指令。'),
    ],
  }),
]);

interface AtFilters {
  family?: AtModuleFamily | 'all';
  moduleId?: string;
  category?: AtCommandCategory | 'all';
  query?: string;
}

export function searchAtCatalog(
  modules: readonly AtModuleProfile[],
  { family, moduleId, category, query = '' }: AtFilters = {},
) {
  const key = query.trim().toLowerCase();
  return modules.flatMap((module) => {
    if (family && family !== 'all' && module.family !== family) return [];
    if (moduleId && moduleId !== 'all' && module.id !== moduleId) return [];
    const wholeModule = [module.name, module.vendor, module.chip, module.id]
      .some((field) => field.toLowerCase().includes(key));
    return module.commands
      .filter((cmd) => !category || category === 'all' || cmd.category === category)
      .filter((cmd) => wholeModule || [cmd.command, cmd.title, cmd.description]
        .some((field) => field.toLowerCase().includes(key)))
      .map((command) => ({ module, command }));
  });
}
