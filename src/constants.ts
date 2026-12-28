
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

    /* ---------- settings (read only) ---------- */

    // rated capacity, rated voltage
    RatedValues = 0x50,
    // number of acquisition boards, cells + NTCs per board
    AcquisitionBoards = 0x51,
    // cumulative charge / discharge capacity
    CumulativeCapacity = 0x52,
    // battery type, operation mode, production date, sleep time, current wave
    BatteryInfo = 0x53,
    // firmware index number (8 ASCII chars)
    FirmwareIndex = 0x54,
    // "IP" (48 ASCII chars, 7 frames)
    Ip = 0x56,
    // battery code (32 ASCII chars, 5 frames)
    BatteryCode = 0x57,
    // alarm thresholds
    CellVoltageLimits = 0x59,
    PackVoltageLimits = 0x5A,
    CurrentLimits = 0x5B,
    TemperatureLimits = 0x5C,
    SocLimits = 0x5D,
    DifferenceLimits = 0x5E,
    // balancing start / stop voltage
    BalanceSettings = 0x5F,
    // short circuit current, current sampling resistance
    ShortCircuit = 0x60,
    // real time clock
    Rtc = 0x61,
    // software version (2 + 2 frames)
    SoftwareVersion = 0x62,
    // hardware version (2 + 2 frames)
    HardwareVersion = 0x63,
    // board number, slave count
    BoardInfo = 0x65,
    // heating / fan temperatures, key logic, TC protocol, self consumption
    ControlSettings = 0x66,
    // active balancer on / off
    ActiveBalancerSwitch = 0x67,
    // active balancer serial count, current
    ActiveBalancerSettings = 0x68,
    // inverter protocol + communication type
    Inverter = 0x69,
    // serial number (30 ASCII chars, 5 frames)
    SerialNumber = 0x6A,
}

// ASCII characters per frame of multi frame text answers (data[0] = frame number)
export const CHARS_PER_FRAME = 7;

export const CELLS_PER_FRAME = 3;
export const TEMPS_PER_FRAME = 7;

// offset of all temperature values
export const TEMP_OFFSET = 40;
// offset of all current values (in 0.1 A)
export const CURRENT_OFFSET = 30000;
