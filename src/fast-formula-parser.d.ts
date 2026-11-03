// Minimal typings for the parts of fast-formula-parser (MIT) that Hone uses.
declare module 'fast-formula-parser' {
  export interface CellRef {
    sheet: string;
    row: number;
    col: number;
  }
  export interface RangeRef {
    sheet: string;
    from: { row: number; col: number };
    to: { row: number; col: number };
  }
  export interface FunctionParam {
    value: unknown;
    isArray: boolean;
    isRangeRef: boolean;
    isCellRef: boolean;
  }
  export interface ParserConfig {
    onCell?: (ref: CellRef) => unknown;
    onRange?: (ref: RangeRef) => unknown[][];
    functions?: Record<string, (...params: FunctionParam[]) => unknown>;
  }
  export class FormulaError extends Error {
    constructor(error: string, msg?: string);
  }
  export default class FormulaParser {
    static FormulaError: typeof FormulaError;
    constructor(config?: ParserConfig);
    parse(formula: string, position: CellRef, allowReturnArray?: boolean): unknown;
  }
}

declare module 'fast-formula-parser/formulas/operators' {
  type InfixOp = (value1: unknown, infix: string, value2: unknown, isArray1: boolean, isArray2: boolean) => unknown;
  const operators: { Infix: { compareOp: InfixOp; concatOp: InfixOp; mathOp: InfixOp } };
  export default operators;
}
