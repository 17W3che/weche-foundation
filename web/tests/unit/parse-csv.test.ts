import { describe, expect, it } from 'vitest';
import { parseCsv } from '@/modules/people/importCsv';

describe('parseCsv', () => {
  it('strips a BOM and reads CRLF', () => {
    const { records } = parseCsv('﻿a,b\r\n1,2\r\n');
    expect(records).toEqual([
      { line: 1, fields: ['a', 'b'] },
      { line: 2, fields: ['1', '2'] },
    ]);
  });

  it('keeps a multi-line quoted field together and counts lines', () => {
    const { records } = parseCsv('a,b\n"x\ny",2\nlast,z');
    expect(records).toEqual([
      { line: 1, fields: ['a', 'b'] },
      { line: 2, fields: ['x\ny', '2'] },
      { line: 4, fields: ['last', 'z'] },
    ]);
  });

  it('reports an unterminated quote with its starting line', () => {
    expect(parseCsv('a,b\n1,"oops\n2,3').unterminatedQuoteLine).toBe(2);
    expect(parseCsv('a,b\n1,2').unterminatedQuoteLine).toBeNull();
  });
});
