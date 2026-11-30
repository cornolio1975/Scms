import {
  colIndexToLetter,
  EXCEL_LIMITS,
  WorkbookSecurityError,
  type ParsedCell,
  type ParsedRow,
  type ParsedWorkbook,
} from './xlsx-engine';

export function parseAthleteCsv(buffer: Buffer, maxColumns: number): ParsedWorkbook {
  if (buffer.length > EXCEL_LIMITS.MAX_FILE_SIZE_BYTES) {
    throw new WorkbookSecurityError('FILE_TOO_LARGE', 'CSV file exceeds the 5 MB size limit.');
  }

  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new WorkbookSecurityError('INVALID_CSV_ENCODING', 'Save the CSV as UTF-8 and try again.');
  }

  const rows: ParsedRow[] = [];
  const fieldPattern = /"([^"]*(?:""[^"]*)*)"|([^",\r\n]*)/y;
  let position = 0;
  let line = 1;

  while (position < source.length) {
    const rowNumber = line;
    const cells = new Map<number, ParsedCell>();

    do {
      const colIndex = cells.size;
      if (colIndex >= maxColumns) {
        throw new WorkbookSecurityError('INVALID_CSV', 'Too many columns on CSV row ' + rowNumber + '.');
      }

      fieldPattern.lastIndex = position;
      const match = fieldPattern.exec(source);
      const separator = source[fieldPattern.lastIndex];
      if (!match || (separator !== undefined && separator !== ',' && separator !== '\r' && separator !== '\n')) {
        throw new WorkbookSecurityError('INVALID_CSV', 'Invalid quoting on CSV row ' + rowNumber + '.');
      }

      const value = match[1] === undefined ? match[2] : match[1].replace(/""/g, '"');
      if (value.includes('\0')) {
        throw new WorkbookSecurityError('INVALID_CSV', 'Unexpected null character on CSV row ' + rowNumber + '.');
      }
      const colLetter = colIndexToLetter(colIndex);
      cells.set(colIndex, {
        ref: colLetter + rowNumber,
        colIndex,
        colLetter,
        rowNumber,
        rawType: 'str',
        styleIndex: 0,
        rawValue: value,
        value,
        hasFormula: false,
      });

      position = fieldPattern.lastIndex;
      line += (value.match(/\r\n|\r|\n/g) || []).length;
      if (separator !== ',') break;
      position++;
    } while (true);

    if (source[position] === '\r') position++;
    if (source[position] === '\n') position++;
    line++;

    if ([...cells.values()].every((cell) => cell.rawValue.trim() === '')) continue;
    if (rows.length && cells.size !== rows[0].cells.size) {
      throw new WorkbookSecurityError('INVALID_CSV', 'CSV row ' + rowNumber + ' has a different column count from the header.');
    }
    if (rows.length >= EXCEL_LIMITS.MAX_DATA_ROWS + 1) {
      throw new WorkbookSecurityError('TOO_MANY_ROWS', 'CSV exceeds the 2,000 athlete row limit.');
    }
    rows.push({ rowNumber, cells });
  }

  return { sheetNames: ['Athletes'], sheets: new Map([['Athletes', { name: 'Athletes', rows }]]) };
}
