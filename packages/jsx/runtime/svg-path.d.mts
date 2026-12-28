export type PathSegment = { c: 'M' | 'L' | 'C' | 'Z'; p: number[] };
export function parsePathData(d: string, warn: (message: string) => void): PathSegment[];
export function readPath(d: string): PathSegment[] | null;
