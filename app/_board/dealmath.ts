// Deal math for the add field on the deck. It reads quick figures the way
// they get said on a call ("640k / 6.5%", "12.4m / 96 units") and answers in
// the same terms: a price, a rate, a price a unit. Anything else, a task for
// the queue for one, is not math and gets null.
//
// Pure: no DOM and no React, so `node app/_board/dealmath.test.mjs` runs it.
// Only type syntax Node can strip is used here (no enums, no parameter
// properties), so that test needs no build step.
//
// What it reads:
//   numbers   250000, 250,000, 6.5, .5
//   money     a leading $, or a k, m (mm) or b stuck to the number: 640k, $1.2m
//   rates     a trailing %: 6.5%
//   counts    unit(s), bed(s), key(s) or sf after a number: 96 units, 85,000 sf
//   operators + - * / x × ÷ and brackets
//
// What the answer is:
//   money ÷ rate    money (a value at a cap rate)
//   money × rate    money
//   money ÷ money   a rate when it comes out under 1, otherwise a plain number
//   money ÷ count   money a unit, a bed, a key or a foot
//   x ± rate        x moved by that rate, the way a calculator does it
//   any money in a sum or a product makes the answer money

export type MathAnswer = {
  /** the figure, set in the figure face: "$9.85M", "6.50%", "257,500" */
  figure: string;
  /** words after the figure ("a unit"), or a short note when there is no answer */
  words: string;
  /** what Enter copies; null when there is nothing to copy */
  copy: string | null;
  /** the figure and the words together */
  show: string;
};

type Kind = "num" | "money" | "rate";
type Per = "unit" | "bed" | "key" | "sf";
type Val = { v: number; kind: Kind; per?: Per };
type Op = "+" | "-" | "*" | "/";
type Tok =
  | { t: "num"; v: number; money: boolean; rate: boolean }
  | { t: "op"; v: Op }
  | { t: "(" }
  | { t: ")" }
  | { t: "unit"; v: Per };

const UNIT_WORDS = new Map<string, Per>([["unit", "unit"], ["units", "unit"], ["bed", "bed"], ["beds", "bed"], ["key", "key"], ["keys", "key"], ["sf", "sf"]]);
const PER_WORDS: Record<Per, string> = { unit: "a unit", bed: "a bed", key: "a key", sf: "a foot" };
const SCALE = new Map<string, number>([["k", 1e3], ["m", 1e6], ["mm", 1e6], ["b", 1e9]]);
// digits grouped by commas in threes, or plain digits, then an optional decimal part
const NUMBER = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|^\.\d+/;
const MINUS = "\u2212";
// a phone number or a date is not a sum, even though it reads like one
const PHONE = /^\d+(?:-\d+){2,}$/;
const DATE = /^\d{1,2}\/\d{1,2}\/\d{2,4}$/;

function tokenize(src: string): Tok[] | null {
  const s = src.toLowerCase().replace(/\u2212/g, "-");
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === " " || c === "\t") { i += 1; continue; }
    if (c === "+" || c === "-") { out.push({ t: "op", v: c }); i += 1; continue; }
    if (c === "*" || c === "\u00d7") { out.push({ t: "op", v: "*" }); i += 1; continue; }
    if (c === "/" || c === "\u00f7") { out.push({ t: "op", v: "/" }); i += 1; continue; }
    if (c === "(" || c === ")") { out.push({ t: c }); i += 1; continue; }
    if (c === "$" || (c >= "0" && c <= "9") || c === ".") {
      let j = i;
      let money = false;
      if (s[j] === "$") { money = true; j += 1; }
      const m = NUMBER.exec(s.slice(j));
      if (!m) return null;
      let v = Number(m[0].replace(/,/g, ""));
      if (!Number.isFinite(v)) return null;
      j += m[0].length;
      // a scale is only a scale when it is stuck to the number and is the whole word
      const w = /^[a-z]+/.exec(s.slice(j));
      const scale = w ? SCALE.get(w[0]) : undefined;
      if (w && scale) { v *= scale; money = true; j += w[0].length; }
      let k = j;
      while (s[k] === " ") k += 1;
      const rate = s[k] === "%";
      if (rate) j = k + 1;
      if (rate && money) return null;
      out.push({ t: "num", v: rate ? v / 100 : v, money, rate });
      i = j;
      continue;
    }
    const w = /^[a-z]+/.exec(s.slice(i));
    if (!w) return null;
    if (w[0] === "x") { out.push({ t: "op", v: "*" }); i += 1; continue; }
    const per = UNIT_WORDS.get(w[0]);
    if (!per) return null; // any other word: this is a sentence, not a sum
    out.push({ t: "unit", v: per });
    i += w[0].length;
  }
  return out;
}

function add(a: Val, b: Val, sign: 1 | -1): Val {
  if (b.kind === "rate" && a.kind !== "rate") return { v: a.v * (1 + sign * b.v), kind: a.kind };
  if (a.kind === "rate" && b.kind !== "rate") {
    return sign === 1 ? { v: b.v * (1 + a.v), kind: b.kind } : { v: a.v - b.v, kind: b.kind };
  }
  const kind: Kind = a.kind === "money" || b.kind === "money" ? "money" : a.kind;
  return { v: a.v + sign * b.v, kind };
}

function mul(a: Val, b: Val): Val {
  const v = a.v * b.v;
  if (a.kind === "money" || b.kind === "money") return { v, kind: "money" };
  if (a.kind === "rate" && b.kind === "rate") return { v, kind: "rate" };
  return { v, kind: "num" };
}

function div(a: Val, b: Val): Val {
  const v = a.v / b.v;
  const per = b.kind === "num" ? b.per : undefined;
  if (a.kind === "money") {
    if (b.kind === "money") return { v, kind: Math.abs(v) < 1 ? "rate" : "num" };
    return { v, kind: "money", per };
  }
  if (a.kind === "rate") return { v, kind: b.kind === "num" ? "rate" : "num" };
  return { v, kind: "num", per };
}

function parse(toks: Tok[]): { val: Val; ops: number; byZero: boolean } | null {
  let i = 0;
  let ops = 0;
  let byZero = false;

  const unitAfter = (): Per | undefined => {
    const u = toks[i];
    if (u && u.t === "unit") { i += 1; return u.v; }
    return undefined;
  };

  function primary(): Val | null {
    const t = toks[i];
    if (!t) return null;
    if (t.t === "num") {
      i += 1;
      const per = unitAfter();
      if (per) return t.rate ? null : { v: t.v, kind: "num", per }; // "85k sf" counts feet, not dollars
      return { v: t.v, kind: t.rate ? "rate" : t.money ? "money" : "num" };
    }
    if (t.t === "(") {
      i += 1;
      const inner = expr();
      const close = toks[i];
      if (!inner || !close || close.t !== ")") return null;
      i += 1;
      const per = unitAfter();
      if (!per) return inner;
      return inner.kind === "rate" ? null : { v: inner.v, kind: "num", per };
    }
    return null;
  }

  function unary(): Val | null {
    const t = toks[i];
    if (t && t.t === "op" && (t.v === "-" || t.v === "+")) {
      i += 1;
      const x = unary();
      if (!x) return null;
      return t.v === "-" ? { ...x, v: -x.v } : x;
    }
    return primary();
  }

  function term(): Val | null {
    let left = unary();
    while (left) {
      const t = toks[i];
      if (!t || t.t !== "op" || (t.v !== "*" && t.v !== "/")) break;
      i += 1;
      ops += 1;
      const right = unary();
      if (!right) return null;
      if (t.v === "/" && right.v === 0) byZero = true;
      left = t.v === "*" ? mul(left, right) : div(left, right);
    }
    return left;
  }

  function expr(): Val | null {
    let left = term();
    while (left) {
      const t = toks[i];
      if (!t || t.t !== "op" || (t.v !== "+" && t.v !== "-")) break;
      i += 1;
      ops += 1;
      const right = term();
      if (!right) return null;
      left = add(left, right, t.v === "+" ? 1 : -1);
    }
    return left;
  }

  const val = expr();
  if (!val || i !== toks.length) return null;
  return { val, ops, byZero };
}

// ---- Writing the answer ------------------------------------------------------

const SCALES: [number, string][] = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "k"]];

const trimZeros = (s: string) => (s.includes(".") ? s.replace(/\.?0+$/, "") : s);
const group = (n: number, decimals: number) => n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: decimals });
// a minus sign only when something other than zero is left to carry it
const signed = (negative: boolean, body: string, minus: string) => (negative && /[1-9]/.test(body) ? minus + body : body);

// x is at least 1 and under 1000: the shortest exact form with at most four
// figures (257.5, 78), or else three (9.85, 129)
function sig(x: number): string {
  const exact = Math.abs(Number(x.toPrecision(4)) - x) <= 1e-9 * x;
  return trimZeros(exact ? x.toPrecision(4) : x.toPrecision(3));
}

function shortMoney(a: number): string {
  if (a < 1000) {
    const cents = Math.round(a * 100) / 100;
    return Number.isInteger(cents) ? String(cents) : cents.toFixed(2);
  }
  if (a >= 1e15) return group(Math.round(a), 0);
  let idx = SCALES.findIndex(([size]) => a >= size);
  let text = sig(a / SCALES[idx][0]);
  // 999,990 rounds to a thousand thousands: say a million instead
  if (Number(text) >= 1000 && idx > 0) { idx -= 1; text = sig(a / SCALES[idx][0]); }
  return text + SCALES[idx][1];
}

function wholeMoney(a: number): string {
  const cents = Math.round(a * 100) / 100;
  if (a < 1000 && !Number.isInteger(cents)) return cents.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return Math.round(a).toLocaleString("en-US");
}

function answer(figure: string, words: string, copy: string | null): MathAnswer {
  return { figure, words, copy, show: [figure, words].filter(Boolean).join(" ") };
}

function write(val: Val): MathAnswer {
  const v = val.v + 0; // no negative zero
  const neg = v < 0;
  const a = Math.abs(v);
  const words = val.per ? PER_WORDS[val.per] : "";
  if (val.kind === "money") {
    return answer(signed(neg, "$" + shortMoney(a), MINUS), words, signed(neg, "$" + wholeMoney(a), "-"));
  }
  if (val.kind === "rate") {
    const pct = (a * 100).toFixed(2) + "%";
    return answer(signed(neg, pct, MINUS), words, signed(neg, pct, "-"));
  }
  return answer(signed(neg, group(a, 2), MINUS), words, signed(neg, group(a, 4), "-"));
}

/** Reads the field. Null when what is typed is not math. */
export function dealMath(input: string): MathAnswer | null {
  const src = input.trim().replace(/^=\s*/, "");
  if (!src || src.length > 160) return null;
  const tight = src.replace(/\s+/g, "");
  if (PHONE.test(tight) || DATE.test(tight)) return null;
  const toks = tokenize(src);
  if (!toks || !toks.length) return null;
  const done = parse(toks);
  if (!done || done.ops === 0) return null; // one figure alone is not a sum
  if (done.byZero) return answer("", "Can\u2019t divide by zero", null);
  if (!Number.isFinite(done.val.v)) return answer("", "Too big to show", null);
  return write(done.val);
}
