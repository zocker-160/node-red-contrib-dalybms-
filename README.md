# node-red-contrib-dalybms

Node-RED nodes to read data from a Daly BMS over UART / RS485:

- **read data** (`dalybms-read`): all realtime data (voltages, current, SOC, cells, temperatures, alarms, ...)
- **read settings** (`dalybms-settings`): all settings / parameters (rated values, alarm thresholds,
  versions, serial number, ...). Read only, it never changes anything on the BMS.

The protocol was taken from the official Daly PC software (`DalyBmsMonitor` V2.4.16, `PCMaster.exe`).

## Build

```sh
npm install
npm run build
```

Install into Node-RED (needs [node-red-node-serialport](https://flows.nodered.org/node/node-red-node-serialport)
for the `serial-port` config node):

```sh
cd ~/.node-red
npm install /path/to/node-red-contrib-dalybms
```

Set the serial-port config node to **9600 baud, 8N1**. Its default is 57600.

## Test outside of Node-RED

```sh
# self test against a simulated BMS, no hardware needed
npm test

# read from a real BMS
npm start -- /dev/ttyUSB0
node dist/test.js /dev/ttyUSB0 --count 10 --interval 2000 --debug
node dist/test.js /dev/ttyUSB0 --board 2 --timeout 1000 --retries 5 --no-extended

# read settings instead of realtime data
node dist/test.js /dev/ttyUSB0 --settings
node dist/test.js --mock --settings     # example settings payload
```

`--debug` prints every frame that is sent (`->>`) and received (`<<-`).

## Project structure

| file              | content                                                        |
|-------------------|----------------------------------------------------------------|
| `constants.ts`    | protocol constants and commands                                |
| `frame.ts`        | frame encoding / decoding, stream parser (resyncs on garbage)  |
| `data.ts`         | decoders for realtime data, payload type `DalyData`            |
| `settings.ts`     | decoders for settings, payload type `DalySettings`             |
| `dalybms.ts`      | `DalyBms` class: request / retry handling, `readAll()`, `readSettings()` |
| `singleton.ts`    | per serial port queue, so multiple read nodes can share a port |
| `nodeCommon.ts`   | shared Node-RED node logic (config, queue, status, errors)     |
| `NodeDalyBms.*`   | "read data" node                                               |
| `NodeDalyBmsSettings.*` | "read settings" node                                     |
| `mockbms.ts`      | simulated BMS on top of `SerialPortMock`                       |
| `test.ts`         | CLI for real hardware + mock self test                         |

## Protocol

Every frame is 13 bytes:

| byte  | request (host → BMS)       | answer (BMS → host) |
|-------|----------------------------|---------------------|
| 0     | `0xA5`                     | `0xA5`              |
| 1     | `0x3F + board` (`0x40`)    | `board` (`0x01`)    |
| 2     | command                    | command             |
| 3     | `0x08` (data length)       | `0x08`              |
| 4..11 | data (all `0x00`)          | data                |
| 12    | checksum = sum(byte 0..11) & 0xFF | checksum     |

Example: `A5 40 90 08 00 00 00 00 00 00 00 00 7D`

The PC software requests `0x90` → `0x98`, `0x99`, `0xD8` one after another and resends a
request on timeout. `0x95` and `0x96` are answered with multiple frames (data byte 0 = frame number,
starting at 1).

Offsets below refer to the 8 data bytes. All values are big endian.

| cmd    | data                                                                                                   |
|--------|--------------------------------------------------------------------------------------------------------|
| `0x90` | 0-1 total voltage (0.1 V), 2-3 gather voltage (0.1 V), 4-5 current (0.1 A, offset 30000), 6-7 SOC (0.1 %) |
| `0x91` | 0-1 max cell voltage (mV), 2 cell no., 3-4 min cell voltage (mV), 5 cell no.                           |
| `0x92` | 0 max temperature (°C, offset 40), 1 sensor no., 2 min temperature, 3 sensor no.                       |
| `0x93` | 0 state (0 idle, 1 charging, 2 discharging)¹, 1 charge MOS, 2 discharge MOS, 3 BMS life, 4-7 remaining capacity (mAh) |
| `0x94` | 0 cell count, 1 NTC count, 2 charger status, 3 load status, 4 bit 0-3 DI1-4 / bit 4-7 DO1-4, 5-6 cycles, 7 MOS temperature (offset 40, `0xFF` = n/a) |
| `0x95` | 0 frame no., 1-6 three cell voltages (mV), ⌈cells / 3⌉ frames                                          |
| `0x96` | 0 frame no., 1-7 seven temperatures (offset 40), ⌈NTCs / 7⌉ frames                                     |
| `0x97` | 0-5 balancing bitfield, bit 0 of byte 0 = cell 1                                                       |
| `0x98` | 0-7 alarm bitfield, see `ALARM_NAMES` in `data.ts`                                                     |
| `0x99` | 0 balancer status, 1-2 balancer current (0.1 A, offset 30000), 3 balanced cell, 6-7 sub version         |
| `0xD8` | 0 key, 1 button, 2 RS485, 3 CAN, 4 current wake up, 7 relay switch status                              |

¹ The PC software does not evaluate this byte. Its meaning comes from the official Daly UART/485 protocol description.

`0x99` and `0xD8` are not supported by every BMS. They are requested only once, without retries,
and are `null` in the payload if there is no answer.

### Settings

Read with the same request frame. Text answers (0x56, 0x57, 0x62, 0x63, 0x6A) consist of multiple
frames: data byte 0 = frame number, bytes 1-7 = ASCII.

| cmd    | data                                                                                                   |
|--------|--------------------------------------------------------------------------------------------------------|
| `0x50` | 0-3 rated capacity (mAh), 4-7 rated voltage (mV)                                                       |
| `0x51` | 0 acquisition board count, 1-3 cells of board 1-3, 4-6 NTCs of board 1-3                               |
| `0x52` | 0-3 cumulative charge (Ah), 4-7 cumulative discharge (Ah)                                              |
| `0x53` | 0 battery type (0 LiFePO4, 1 Li-ion, 2 LTO, 3 Na-ion), 1 operation mode, 2-4 production date (year - 2000, month, day), 5-6 sleep time (s, `0xFFFF` = never), 7 current wave (0.1 A) |
| `0x54` | 0-7 firmware index number (ASCII)                                                                      |
| `0x56` | "IP", 7 frames, 48 chars                                                                               |
| `0x57` | battery code, 5 frames, 32 chars                                                                       |
| `0x59` | cell voltage high L1, high L2, low L1, low L2 (4 × u16, mV)                                            |
| `0x5A` | pack voltage high L1, high L2, low L1, low L2 (4 × u16, 0.1 V)                                         |
| `0x5B` | charge over current L1, L2 (30000 - raw, 0.1 A), discharge over current L1, L2 (raw - 30000, 0.1 A)    |
| `0x5C` | charge high L1, L2, charge low L1, L2, discharge high L1, L2, discharge low L1, L2 (°C, offset 40)     |
| `0x5D` | SOC high L1, high L2, low L1, low L2 (4 × u16, 0.1 %)                                                  |
| `0x5E` | 0-1 / 2-3 cell voltage difference L1 / L2 (mV), 4 / 5 temperature difference L1 / L2 (°C)              |
| `0x5F` | 0-1 balancing start voltage, 2-3 start difference voltage, 4-5 stop voltage (mV)                       |
| `0x60` | 0-1 short circuit current (A), 2-3 current sampling resistance (0.001 mΩ)                              |
| `0x61` | RTC: 0 year - 2000, 1 month, 2 day, 3 hour, 4 minute, 5 second                                         |
| `0x62` | software version, frame 1-2 (14 chars), second version in frame 3-4                                    |
| `0x63` | hardware version, frame 1-2 (14 chars), second version in frame 3-4                                    |
| `0x65` | 0 board number, 1 slave count                                                                          |
| `0x66` | 0 / 1 heating on / off, 2 / 3 fan on / off (°C, offset 40), 4 key logic (`0xA5` Dmos + sleep, `0x5A` Dmos, `0xAA` Dmos + Cmos, `0xA6` Dmos + Cmos + sleep, else disabled), 5 TC protocol (`0xA5` = on), 6-7 self consumption (mA) |
| `0x67` | 0 active balancer on / off                                                                             |
| `0x68` | 0 active balancer serial count, 1-2 active balancer current (0.1 A)                                    |
| `0x69` | 0 inverter protocol (index into `INVERTER_PROTOCOLS`), 1 communication (0 RS485, 1 CAN)                |

Older BMS do not support all of these commands. Only `0x50` is mandatory: the read fails if there
is no answer to it. Every other command is retried at most once, and its group is `null` if there
is no answer. A BMS that supports only a few commands therefore takes a few seconds to read.
