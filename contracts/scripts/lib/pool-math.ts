/** Uniswap v3 pool maths for creating a pool at a chosen price */

const TICK_SPACING: Record<number, number> = { 500: 10, 3000: 60, 10000: 200 };
const MAX_TICK = 887272;

function sqrt(x: bigint): bigint {
  if (x < 2n) return x;
  let y = x;
  let z = (x + 1n) / 2n;
  while (z < y) {
    y = z;
    z = (x / z + z) / 2n;
  }
  return y;
}

/** sqrtPriceX96 for a pool where `amount0` of token0 is worth the same as `amount1` of token1 (raw units) */
export function sqrtPriceX96(amount0: bigint, amount1: bigint): bigint {
  return sqrt((amount1 << 192n) / amount0);
}

/** The widest tick range a pool with this fee allows */
export function fullRange(fee: number): [number, number] {
  const spacing = TICK_SPACING[fee];
  const upper = Math.floor(MAX_TICK / spacing) * spacing;
  return [-upper, upper];
}

/** A tick range of about ±`pct`% around the price set by sqrtPriceX96, snapped to the fee's tick spacing */
export function rangeAround(sqrtPrice: bigint, pct: number, fee: number): [number, number] {
  const spacing = TICK_SPACING[fee];
  const price = Number(sqrtPrice) ** 2 / 2 ** 192;
  const tick = Math.log(price) / Math.log(1.0001);
  const width = Math.log(1 + pct / 100) / Math.log(1.0001);
  return [Math.floor((tick - width) / spacing) * spacing, Math.ceil((tick + width) / spacing) * spacing];
}

/** Sorts two tokens (and their amounts) the way Uniswap orders a pool */
export function sortTokens(a: string, b: string, amountA: bigint, amountB: bigint): [string, string, bigint, bigint] {
  return BigInt(a) < BigInt(b) ? [a, b, amountA, amountB] : [b, a, amountB, amountA];
}
