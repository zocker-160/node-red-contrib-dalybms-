
// Daly BMS UART / RS485 protocol (as used by "DalyBmsMonitor" / PCMaster.exe)
//
// every frame has a fixed size of 13 bytes:
//
//   0      1        2     3     4 .. 11   12
//   0xA5   address  cmd   0x08  data[8]   checksum
//
// request (host -> BMS):  address = 0x3F + board number  (board 1 => 0x40)
// answer  (BMS -> host):  address = board number          (board 1 => 0x01)
// checksum = sum of bytes 0..11, truncated to 8 bit

export const START_FLAG = 0xA5;
export const DATA_LENGTH = 0x08;
export const FRAME_LENGTH = 13;

export const HOST_ADDRESS_OFFSET = 0x3F;

export const DEFAULT_BAUDRATE = 9600;
export const DEFAULT_BOARD = 1;
export const DEFAULT_TIMEOUT = 500;
export const DEFAULT_RETRIES = 3;


export const enum CMD {
    // total voltage, gather voltage, current, SOC
    SocVoltageCurrent = 0x90,
    // highest / lowest cell voltage + cell number
    CellVoltageRange = 0x91,
    // highest / lowest temperature + sensor number
    TemperatureRange = 0x92,
    // charge / discharge state, MOS states, BMS life, remaining capacity
    MosStatus = 0x93,
    // cell count, NTC count, charger / load status, DI / DO, cycles
    StatusInfo = 0x94,
    // cell voltages, multiple frames with 3 cells each
    CellVoltages = 0x95,
    // temperatures, multiple frames with 7 sensors each
    Temperatures = 0x96,
    // balancing state per cell (bitfield)
    BalanceStatus = 0x97,
    // alarms / failures (bitfield)
    Alarms = 0x98,
    // active balancer state (not supported by every BMS)
    ActiveBalancer = 0x99,
    // wake up sources (not supported by every BMS)
    WakeupStatus = 0xD8,
}

export const CELLS_PER_FRAME = 3;
export const TEMPS_PER_FRAME = 7;

// offset of all temperature values
export const TEMP_OFFSET = 40;
// offset of all current values (in 0.1 A)
export const CURRENT_OFFSET = 30000;
