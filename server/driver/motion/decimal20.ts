/**
 * Minimal decimal arithmetic matching Python's `decimal` module with
 * `getcontext().prec = 20` and the default ROUND_HALF_EVEN context.
 *
 * nextdraw's firmware-exact step prediction (plotink/ebb_calc.py) is computed
 * in that context, so every intermediate result is rounded to 20 significant
 * digits. Reproducing those roundings, not exact rational math, is what makes
 * the port's command stream identical to the reference.
 *
 * Values are immutable: coefficient × 10^exponent. Trailing zeros in the
 * coefficient are left in place (as Python does): they never change a value,
 * and rounding to N significant digits depends only on the value. Every
 * result is rounded to PREC digits, so coefficients stay small.
 *
 * This is the planner's hot path (several calls per motion segment), so
 * digit counts and powers of ten come from a table, not from strings.
 */

const PREC = 20;

/** 10^0 .. 10^(POW10.length - 1). */
const POW10: bigint[] = [];
for (let i = 0, p = 1n; i <= 96; i++, p *= 10n) POW10.push(p);
const HALF_POW10 = POW10.map((p) => p / 2n);

function pow10(n: number): bigint {
  return n < POW10.length ? POW10[n] : 10n ** BigInt(n);
}

/** Decimal digits in |n| (1 for zero). */
function digits(n: bigint): number {
  if (n < 0n) n = -n;
  if (n >= POW10[POW10.length - 1]) return n.toString().length;
  // Smallest d with n < 10^d.
  let lo = 1;
  let hi = POW10.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (n >= POW10[mid]) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class Dec {
  readonly c: bigint;
  readonly e: number;

  private constructor(c: bigint, e: number) {
    this.c = c;
    this.e = e;
  }

  static of(value: number | bigint): Dec {
    if (typeof value === "number" && !Number.isInteger(value)) {
      throw new RangeError(`Dec.of expects an integer, got ${value}`);
    }
    return new Dec(BigInt(value), 0);
  }

  /** Round coefficient c × 10^e to PREC significant digits, half-even. */
  private static round(c: bigint, e: number, sticky = false): Dec {
    if (c === 0n) return ZERO;
    // Sticky bits below a value that already fits in PREC digits never round.
    const drop = digits(c) - PREC;
    if (drop <= 0) return new Dec(c, e);
    const p = pow10(drop);
    const neg = c < 0n;
    const mag = neg ? -c : c;
    let hi = mag / p;
    const lo = mag - hi * p;
    const half = drop < HALF_POW10.length ? HALF_POW10[drop] : p / 2n;
    if (lo > half || (lo === half && (sticky || (hi & 1n) === 1n))) hi += 1n;
    return new Dec(neg ? -hi : hi, e + drop);
  }

  add(b: Dec): Dec {
    if (this.e === b.e) return Dec.round(this.c + b.c, this.e);
    return this.e > b.e
      ? Dec.round(this.c * pow10(this.e - b.e) + b.c, b.e)
      : Dec.round(this.c + b.c * pow10(b.e - this.e), this.e);
  }

  sub(b: Dec): Dec {
    if (this.e === b.e) return Dec.round(this.c - b.c, this.e);
    return this.e > b.e
      ? Dec.round(this.c * pow10(this.e - b.e) - b.c, b.e)
      : Dec.round(this.c - b.c * pow10(b.e - this.e), this.e);
  }

  mul(b: Dec): Dec {
    return Dec.round(this.c * b.c, this.e + b.e);
  }

  div(b: Dec): Dec {
    if (b.c === 0n) throw new RangeError("Dec division by zero");
    if (this.c === 0n) return ZERO;
    const neg = this.c < 0n !== b.c < 0n;
    const num = this.c < 0n ? -this.c : this.c;
    const den = b.c < 0n ? -b.c : b.c;
    // Scale so the integer quotient carries at least PREC + 2 digits.
    const k = Math.max(PREC + 2 - (digits(num) - digits(den)), 0);
    const scaled = num * pow10(k);
    const q = scaled / den;
    const sticky = scaled !== q * den;
    return Dec.round(neg ? -q : q, this.e - b.e - k, sticky);
  }

  /** Integer value, rounded half away from zero (Decimal.quantize(1, ROUND_HALF_UP)). */
  toIntegerHalfUp(): bigint {
    if (this.e >= 0) return this.c * pow10(this.e);
    const p = pow10(-this.e);
    const neg = this.c < 0n;
    const mag = neg ? -this.c : this.c;
    let q = mag / p;
    if ((mag % p) * 2n >= p) q += 1n;
    return neg ? -q : q;
  }

  /** Integer value, truncated toward zero (Python int(Decimal)). */
  toIntegerTrunc(): bigint {
    if (this.e >= 0) return this.c * pow10(this.e);
    return this.c / pow10(-this.e);
  }

  /** Nearest double, as Python float(Decimal). */
  toNumber(): number {
    return Number(this.toString());
  }

  toString(): string {
    return `${this.c}e${this.e}`;
  }
}

const ZERO = Dec.of(0);
