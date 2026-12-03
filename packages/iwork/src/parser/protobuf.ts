import protobuf from 'protobufjs/minimal.js';
import type { Reader } from 'protobufjs/minimal.js';
import { messageIndexes, messageLayouts } from '../generated/iwork-proto';
import { commonTypeMap, keynoteTypeMap, numbersTypeMap, pagesTypeMap } from '../generated/type-maps';
import type { IworkType } from '../types';

type TypeMap = Record<string, string>;

const { Reader: ProtobufReader } = protobuf;
const uuidIndex = messageIndexes['TSP.UUID'];
const pagesDocumentIndex = messageIndexes['TP.DocumentArchive'];
const typeMaps: Record<IworkType, TypeMap> = {
  key: {
    ...commonTypeMap,
    ...keynoteTypeMap
  },
  pages: {
    ...commonTypeMap,
    ...pagesTypeMap
  },
  numbers: {
    ...commonTypeMap,
    ...numbersTypeMap
  }
};

export function getTypeName(type: IworkType, typeId: number): string | null {
  return typeMaps[type][String(typeId)] ?? null;
}

export function decodeTypedMessage(typeName: string, payload: Uint8Array, reuseBytes = false): unknown {
  const index = messageIndexes[typeName];
  if (typeof index !== 'number') throw new Error(`no such type: ${typeName}`);
  return decodeMessage(index, ProtobufReader.create(payload), payload.length, reuseBytes, 0);
}

type ScalarType = 'double' | 'float' | 'int32' | 'uint32' | 'sint32' | 'fixed32' | 'sfixed32'
  | 'int64' | 'uint64' | 'sint64' | 'fixed64' | 'sfixed64' | 'bool' | 'string' | 'bytes';
export type IworkMessageLayout = readonly [
  fields: Readonly<Record<number, readonly [name: string, type: ScalarType | number, repeated?: true]>>,
  repeated: readonly string[],
  required: readonly string[]
];

function decodeMessage(index: number, reader: Reader, end: number, reuseBytes: boolean, depth: number): Record<string, unknown> {
  if (depth > ProtobufReader.recursionLimit) throw new Error('maximum nesting depth exceeded');
  const [fields, repeated, required] = messageLayouts[index];
  const uuid = index === uuidIndex;
  const result: Record<string, unknown> = {};
  for (const name of repeated) result[name] = [];
  while (reader.pos < end) {
    const tag = reader.uint32();
    const field = fields[tag >>> 3];
    if (!field) { reader.skipType(tag & 7); continue; }
    // Pages 5.5.3 writes field 45 as a varint, before its use as equationEnvironment.
    if (tag === (45 << 3) && index === pagesDocumentIndex) {
      reader.skipType(0);
      continue;
    }
    const [name, type, list] = field;
    if (list) {
      const values = result[name] as unknown[];
      if ((tag & 7) === 2 && typeof type === 'string' && type !== 'string' && type !== 'bytes') {
        const length = reader.uint32(), packedEnd = reader.pos + length;
        if (packedEnd > end) throw new RangeError('Truncated packed iWork field.');
        while (reader.pos < packedEnd) values.push(readScalar(reader, type));
        if (reader.pos !== packedEnd) throw new RangeError('Invalid packed iWork field.');
      } else {
        values.push(readFieldValue(reader, type, uuid, reuseBytes, depth));
      }
    } else {
      result[name] = readFieldValue(reader, type, uuid, reuseBytes, depth);
    }
  }
  // protobufjs permits a short final 64-bit varint at the root. Length-delimited
  // messages must end exactly at their declared boundary.
  if (depth > 0 && reader.pos !== end) throw new RangeError('index out of range');
  for (const name of required) {
    if (!Object.prototype.hasOwnProperty.call(result, name)) throw new Error('missing required ' + name);
  }
  return result;
}

function readFieldValue(reader: Reader, type: ScalarType | number, uuid: boolean, reuseBytes: boolean, depth: number): unknown {
  if (typeof type === 'string') return readScalar(reader, type, uuid, reuseBytes);
  const length = reader.uint32(), end = reader.pos + length;
  if (end > reader.len) throw new RangeError('Truncated iWork message.');
  return decodeMessage(type, reader, end, reuseBytes, depth + 1);
}

function readScalar(reader: Reader, type: ScalarType, uuidPart = false, reuseBytes = false): unknown {
  if (type === 'uint64' || type === 'int64' || type === 'sint64') {
    const value = readSmallVarint(reader);
    if (value !== undefined) return type === 'sint64' ? (value >>> 1) ^ -(value & 1) : value;
  }
  const value = reader[type]();
  if (type === 'bytes') return reuseBytes ? value : new Uint8Array(value as Uint8Array);
  if (!isLongLike(value)) return value;
  const number = value.toNumber();
  return uuidPart && !Number.isSafeInteger(number) ? value.toString() : number;
}

// Archive IDs and references usually fit in four bytes. Decode those directly
// as numbers, avoiding a LongBits and Long allocation for each reference. Leave
// larger, signed-negative and malformed encodings to the established reader.
function readSmallVarint(reader: Reader): number | undefined {
  const bytes = reader.buf;
  const start = reader.pos;
  let byte = bytes[start];
  if (byte < 128) { reader.pos = start + 1; return byte; }
  let value = byte & 127;
  byte = bytes[start + 1];
  value |= (byte & 127) << 7;
  if (byte < 128) { reader.pos = start + 2; return value; }
  byte = bytes[start + 2];
  value |= (byte & 127) << 14;
  if (byte < 128) { reader.pos = start + 3; return value; }
  byte = bytes[start + 3];
  value |= (byte & 127) << 21;
  if (byte < 128) { reader.pos = start + 4; return value; }
  return undefined;
}

function isLongLike(value: unknown): value is { toNumber(): number } {
  return typeof value === 'object' && value !== null && typeof (value as { toNumber?: unknown }).toNumber === 'function';
}
