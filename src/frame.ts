
import { Transform, TransformCallback, TransformOptions } from "stream";
import assert from "node:assert/strict";
import {
    DATA_LENGTH,
    FRAME_LENGTH,
    HOST_ADDRESS_OFFSET,
    START_FLAG
} from "./constants";


export class Frame {
    address: number
    cmd: number
    data: Buffer

    constructor(address: number, cmd: number, data: Buffer = Buffer.alloc(DATA_LENGTH)) {
        assert.equal(data.byteLength, DATA_LENGTH, "invalid data length");

        this.address = address;
        this.cmd = cmd;
        this.data = data;
    }

    static request(board: number, cmd: number): Frame {
        return new Frame(HOST_ADDRESS_OFFSET + board, cmd);
    }

    static fromBuffer(buf: Buffer): Frame {
        assert.equal(buf.byteLength, FRAME_LENGTH, "invalid frame length");
        assert.equal(buf[0], START_FLAG, "invalid start flag");
        assert.equal(buf[3], DATA_LENGTH, "invalid data length");
        assert.equal(calcChecksum(buf), buf[FRAME_LENGTH - 1], "invalid checksum");

        return new Frame(buf[1], buf[2], Buffer.from(buf.subarray(4, 4 + DATA_LENGTH)));
    }

    toBuffer(): Buffer {
        const buf = Buffer.alloc(FRAME_LENGTH);
        buf[0] = START_FLAG;
        buf[1] = this.address;
        buf[2] = this.cmd;
        buf[3] = DATA_LENGTH;
        this.data.copy(buf, 4);
        buf[FRAME_LENGTH - 1] = calcChecksum(buf);

        return buf;
    }

    toString(): string {
        return this.toBuffer().toString("hex").toUpperCase().replace(/(..)(?!$)/g, "$1 ");
    }
}


/**
 * sum of all bytes except the last one (= checksum byte), truncated to 8 bit
 */
export function calcChecksum(frame: Buffer): number {
    let sum = 0;
    for (let i = 0; i < FRAME_LENGTH - 1; i++) {
        sum += frame[i];
    }
    return sum & 0xFF;
}


/**
 * Splits the raw serial byte stream into valid frames.
 *
 * Bytes which are not part of a valid frame (wrong start flag, length or checksum)
 * get skipped, so the parser automatically resyncs on garbage / incomplete frames.
 * Emits `Frame` objects (object mode).
 */
export class FrameParser extends Transform {
    private buffer: Buffer = Buffer.alloc(0);

    constructor(options: TransformOptions = {}) {
        super({ ...options, readableObjectMode: true });
    }

    _transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
        let buf = Buffer.concat([this.buffer, chunk]);

        while (buf.byteLength >= FRAME_LENGTH) {
            if (buf[0] !== START_FLAG) {
                const next = buf.indexOf(START_FLAG, 1);
                buf = next < 0 ? Buffer.alloc(0) : buf.subarray(next);
                continue;
            }

            const candidate = buf.subarray(0, FRAME_LENGTH);
            if (candidate[3] === DATA_LENGTH
                && calcChecksum(candidate) === candidate[FRAME_LENGTH - 1]) {

                this.push(Frame.fromBuffer(candidate));
                buf = buf.subarray(FRAME_LENGTH);
            }
            else {
                // not a valid frame, the 0xA5 was probably part of the payload
                buf = buf.subarray(1);
            }
        }

        this.buffer = Buffer.from(buf);
        callback();
    }

    _flush(callback: TransformCallback) {
        this.buffer = Buffer.alloc(0);
        callback();
    }
}
